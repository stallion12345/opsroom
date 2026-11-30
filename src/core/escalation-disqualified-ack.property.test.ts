import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb } from './arbitraries'
import { escalate } from './escalation'
import type { Observation } from './escalation'
import type { Config, Signal } from './types'

type Triple = readonly [string, string, Signal['kind']]
type RawObs = { readonly period: number; readonly idx: ReadonlyArray<number> }
type RefEpisode = { readonly opened: number; end: number | null }
type Target = { readonly key: string; readonly ep: RefEpisode; readonly earlier: ReadonlyArray<RefEpisode> }

const POOL: ReadonlyArray<Triple> = [
  ['f1', 'c1', 'stockout'],
  ['f1', 'c2', 'silent'],
  ['f2', 'c1', 'consumptionShift'],
  ['f2', 'c2', 'stockoutRisk'],
]

const POOL_KEYS: ReadonlyArray<string> = POOL.map((t) => JSON.stringify([t[0], t[1], t[2]]))
const JUNK_KEYS: ReadonlyArray<string> = ['', 'zz', '[]', '["f1","c1"]']
const MAX_PERIOD = 30
const RUNS = 200

const toObservation = (o: RawObs): Observation => ({
  period: o.period,
  signals: o.idx.map((i) => {
    const t = POOL[i] as Triple
    return {
      facilityId: t[0],
      commodityId: t[1],
      kind: t[2],
      tier: 'action',
      periodsOfStock: null,
      raisedPeriod: o.period,
    }
  }),
})

// Independent reference: clean the history, sort it, then walk it to list every Episode per key.
const refEpisodes = (raw: ReadonlyArray<RawObs>, current: number): Map<string, RefEpisode[]> => {
  const valid = raw.filter((o) => Number.isInteger(o.period) && o.period >= 0 && o.period <= current)
  const counts = new Map<number, number>()
  for (const o of valid) counts.set(o.period, (counts.get(o.period) ?? 0) + 1)
  const kept = valid.filter((o) => counts.get(o.period) === 1).sort((a, b) => a.period - b.period)

  const episodes = new Map<string, RefEpisode[]>()
  let prev = new Set<string>()
  for (const o of kept) {
    const here = new Set<string>(o.idx.map((i) => POOL_KEYS[i] as string))
    for (const key of here) {
      if (!prev.has(key)) {
        const list = episodes.get(key) ?? []
        list.push({ opened: o.period, end: null })
        episodes.set(key, list)
      }
    }
    for (const key of prev) {
      if (!here.has(key)) {
        const list = episodes.get(key) as RefEpisode[]
        ;(list[list.length - 1] as RefEpisode).end = o.period
      }
    }
    prev = here
  }
  return episodes
}

const latestTargets = (episodes: Map<string, RefEpisode[]>): Target[] =>
  [...episodes.entries()].map(([key, list]) => ({
    key,
    ep: list[list.length - 1] as RefEpisode,
    earlier: list.slice(0, -1),
  }))

const idxArb: fc.Arbitrary<ReadonlyArray<number>> = fc.array(
  fc.integer({ min: 0, max: POOL.length - 1 }),
  { maxLength: 4 },
)

// Valid periods plus a few invalid ones, so the reference cleaning is exercised too.
const historyArb: fc.Arbitrary<RawObs[]> = fc.array(
  fc.record({
    period: fc.oneof(
      { arbitrary: fc.integer({ min: 0, max: MAX_PERIOD }), weight: 9 },
      { arbitrary: fc.constantFrom(-1, 1.5, Number.NaN), weight: 1 },
    ),
    idx: idxArb,
  }),
  { maxLength: 16 },
)

// Mixed base acks: well-formed (some qualifying) and malformed.
const baseAckArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.record({
    type: fc.constant('ack'),
    signalKey: fc.constantFrom(...POOL_KEYS),
    period: fc.integer({ min: 0, max: MAX_PERIOD + 5 }),
  }),
  fc.constantFrom<unknown>(null, 3, 'x', {}, { type: 'nack', signalKey: 'k', period: 1 }),
)
const baseAcksArb: fc.Arbitrary<unknown[]> = fc.array(baseAckArb, { maxLength: 6 })

const currentArb = fc.integer({ min: 0, max: MAX_PERIOD + 5 })
const pickArb = fc.nat({ max: 1000 })

const ack = (signalKey: string, period: number): unknown => ({ type: 'ack', signalKey, period })

const assertUnchanged = (
  raw: ReadonlyArray<RawObs>,
  base: ReadonlyArray<unknown>,
  extra: unknown,
  pos: number,
  current: number,
  config: Config,
): void => {
  const history = raw.map(toObservation)
  const withExtra = [...base]
  withExtra.splice(pos % (withExtra.length + 1), 0, extra)
  expect(escalate(history, withExtra, current, config)).toEqual(
    escalate(history, base, current, config),
  )
}

describe('escalate', () => {
  // Feature: escalation, Property 5: Disqualified acks never change the result
  // **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 10.6**
  it('ignores an ack whose signalKey matches no Episode', () => {
    let built = 0
    fc.assert(
      fc.property(
        historyArb, baseAcksArb, currentArb, configArb, pickArb, pickArb, currentArb,
        (raw, base, current, config, pickKey, pos, period) => {
          const episodes = refEpisodes(raw, current)
          const candidates = [...POOL_KEYS, ...JUNK_KEYS].filter((k) => !episodes.has(k))
          const key = candidates[pickKey % candidates.length] as string
          built += 1
          assertUnchanged(raw, base, ack(key, period), pos, current, config)
        },
      ),
      { numRuns: RUNS },
    )
    expect(built).toBeGreaterThan(0)
  })

  it('ignores an ack before the latest Episode opened', () => {
    let built = 0
    let inEarlier = 0
    fc.assert(
      fc.property(
        historyArb, baseAcksArb, currentArb, configArb, pickArb, pickArb, pickArb,
        (raw, base, current, config, pickTarget, pickPeriod, pos) => {
          const targets = latestTargets(refEpisodes(raw, current)).filter((t) => t.ep.opened >= 1)
          if (targets.length === 0) return
          const t = targets[pickTarget % targets.length] as Target
          const period = pickPeriod % t.ep.opened
          built += 1
          if (t.earlier.some((e) => e.opened <= period && (e.end === null || period < e.end))) {
            inEarlier += 1
          }
          assertUnchanged(raw, base, ack(t.key, period), pos, current, config)
        },
      ),
      { numRuns: RUNS },
    )
    expect(built).toBeGreaterThan(0)
    expect(inEarlier).toBeGreaterThan(0)
  })

  it('ignores an ack inside an earlier Episode or the gap before the latest Episode', () => {
    let inEarlier = 0
    let inGap = 0
    const shapeArb = fc.record({
      run1: fc.integer({ min: 1, max: 5 }),
      gap: fc.integer({ min: 1, max: 4 }),
      run2: fc.integer({ min: 1, max: 5 }),
      tail: fc.array(fc.boolean(), { maxLength: 6 }),
      extra: fc.integer({ min: 0, max: 15 }),
    })
    fc.assert(
      fc.property(
        shapeArb, baseAcksArb, configArb, pickArb, pickArb, fc.boolean(),
        (shape, base, config, pickPeriod, pos, useGap) => {
          const presence = [
            ...Array.from({ length: shape.run1 }, () => true),
            ...Array.from({ length: shape.gap }, () => false),
            ...Array.from({ length: shape.run2 }, () => true),
            ...shape.tail,
          ]
          const raw: RawObs[] = presence.map((p, period) => ({ period, idx: p ? [0] : [] }))
          const current = shape.run1 + shape.gap + shape.extra
          const key = POOL_KEYS[0] as string
          const list = refEpisodes(raw, current).get(key) as RefEpisode[]
          const latest = list[list.length - 1] as RefEpisode
          const period = useGap
            ? shape.run1 + (pickPeriod % shape.gap)
            : pickPeriod % shape.run1
          expect(period).toBeLessThan(latest.opened)
          expect(period).toBeLessThanOrEqual(current)
          if (useGap) inGap += 1
          else if (list.length > 1) inEarlier += 1
          assertUnchanged(raw, base, ack(key, period), pos, current, config)
        },
      ),
      { numRuns: RUNS },
    )
    expect(inEarlier).toBeGreaterThan(0)
    expect(inGap).toBeGreaterThan(0)
  })

  it('ignores an ack at or after the end of its Episode', () => {
    let built = 0
    fc.assert(
      fc.property(
        historyArb, baseAcksArb, currentArb, configArb, pickArb, fc.nat({ max: 5 }), pickArb,
        (raw, base, current, config, pickTarget, delta, pos) => {
          const targets = latestTargets(refEpisodes(raw, current)).filter((t) => t.ep.end !== null)
          if (targets.length === 0) return
          const t = targets[pickTarget % targets.length] as Target
          built += 1
          assertUnchanged(raw, base, ack(t.key, (t.ep.end as number) + delta), pos, current, config)
        },
      ),
      { numRuns: RUNS },
    )
    expect(built).toBeGreaterThan(0)
  })

  it('ignores an ack after the Current_Period', () => {
    let built = 0
    fc.assert(
      fc.property(
        historyArb, baseAcksArb, currentArb, configArb, pickArb, fc.nat({ max: 5 }), pickArb,
        (raw, base, current, config, pickKey, delta, pos) => {
          const targets = latestTargets(refEpisodes(raw, current))
          const key =
            targets.length > 0
              ? (targets[pickKey % targets.length] as Target).key
              : (POOL_KEYS[pickKey % POOL_KEYS.length] as string)
          built += 1
          assertUnchanged(raw, base, ack(key, current + 1 + delta), pos, current, config)
        },
      ),
      { numRuns: RUNS },
    )
    expect(built).toBeGreaterThan(0)
  })

  it('ignores a malformed ack', () => {
    let nonObject = 0
    let defective = 0
    const nonObjectArb = fc.constantFrom<unknown>(null, undefined, 3, 'ack', true, [])
    const defectArb = fc.constantFrom('type', 'keyNumber', 'keyNull', 'negative', 'fraction', 'nan', 'periodString')
    fc.assert(
      fc.property(
        historyArb, baseAcksArb, currentArb, configArb, pickArb, pickArb, nonObjectArb, defectArb,
        (raw, base, current, config, pickTarget, pos, bad, defect) => {
          assertUnchanged(raw, base, bad, pos, current, config)
          nonObject += 1

          const targets = latestTargets(refEpisodes(raw, current))
          if (targets.length === 0) return
          const t = targets[pickTarget % targets.length] as Target
          // Start from an otherwise qualifying ack at the Episode's Opened_Period.
          const o = t.ep.opened
          const malformed: Record<string, unknown> = {
            type: { type: 'nack', signalKey: t.key, period: o },
            keyNumber: { type: 'ack', signalKey: 7, period: o },
            keyNull: { type: 'ack', signalKey: null, period: o },
            negative: { type: 'ack', signalKey: t.key, period: -1 },
            fraction: { type: 'ack', signalKey: t.key, period: o + 0.5 },
            nan: { type: 'ack', signalKey: t.key, period: Number.NaN },
            periodString: { type: 'ack', signalKey: t.key, period: String(o) },
          }
          defective += 1
          assertUnchanged(raw, base, malformed[defect], pos, current, config)
        },
      ),
      { numRuns: RUNS },
    )
    expect(nonObject).toBeGreaterThan(0)
    expect(defective).toBeGreaterThan(0)
  })
})
