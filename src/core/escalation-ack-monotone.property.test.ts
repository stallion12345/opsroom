import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb } from './arbitraries'
import { buildConfig } from './config'
import { escalate } from './escalation'
import type { AckEvent, Observation } from './escalation'
import type { Config, Signal } from './types'

type Triple = readonly [string, string, Signal['kind']]
type RawObs = { readonly period: number; readonly idx: ReadonlyArray<number> }

const POOL: ReadonlyArray<Triple> = [
  ['f1', 'c1', 'stockout'],
  ['f1', 'c2', 'silent'],
  ['f2', 'c1', 'consumptionShift'],
  ['f2', 'c2', 'stockoutRisk'],
]

const refKey = (t: Triple): string => JSON.stringify([t[0], t[1], t[2]])

const signalOf = (t: Triple, raised: number): Signal => ({
  facilityId: t[0],
  commodityId: t[1],
  kind: t[2],
  tier: 'action',
  periodsOfStock: null,
  raisedPeriod: raised,
})

const rawObsArb: fc.Arbitrary<RawObs> = fc.record({
  period: fc.integer({ min: 0, max: 30 }),
  idx: fc.array(fc.integer({ min: 0, max: POOL.length - 1 }), { maxLength: 4 }),
})

const historyArb: fc.Arbitrary<ReadonlyArray<RawObs>> = fc.array(rawObsArb, { maxLength: 12 })

const baseAckArb: fc.Arbitrary<AckEvent> = fc.record({
  type: fc.constant('ack' as const),
  signalKey: fc.constantFrom(...POOL.map(refKey)),
  period: fc.integer({ min: 0, max: 35 }),
})

const currentArb: fc.Arbitrary<number> = fc.integer({ min: 0, max: 30 })

const toHistory = (raw: ReadonlyArray<RawObs>): ReadonlyArray<Observation> =>
  raw.map((o) => ({
    period: o.period,
    signals: o.idx.map((i) => signalOf(POOL[i] as Triple, o.period)),
  }))

type RefEpisode = {
  readonly key: string
  readonly openedPeriod: number
  readonly endPeriod: number | null
  readonly lastPresentPeriod: number
}

// Independent reference for each key's latest Episode: drop periods above C, drop every
// shared period, sort, then walk the kept Observations.
const referenceEpisodes = (raw: ReadonlyArray<RawObs>, current: number): RefEpisode[] => {
  const valid = raw.filter((o) => o.period <= current)
  const kept = valid
    .filter((o) => valid.filter((q) => q.period === o.period).length === 1)
    .sort((a, b) => a.period - b.period)
  const latest = new Map<string, { opened: number; end: number | null; last: number }>()
  for (const o of kept) {
    const present = new Set(o.idx.map((i) => refKey(POOL[i] as Triple)))
    for (const k of present) {
      const ep = latest.get(k)
      if (ep === undefined || ep.end !== null) {
        latest.set(k, { opened: o.period, end: null, last: o.period })
      } else {
        ep.last = o.period
      }
    }
    for (const [k, ep] of latest) {
      if (ep.end === null && !present.has(k)) ep.end = o.period
    }
  }
  return [...latest].map(([key, ep]) => ({
    key,
    openedPeriod: ep.opened,
    endPeriod: ep.end,
    lastPresentPeriod: ep.last,
  }))
}

type Chosen = { readonly episode: RefEpisode; readonly a: number }

// Picks an Episode and a valid ack period: openedPeriod <= a < endPeriod (or unbounded when
// still open) and a <= C. Periods inside History gaps are allowed.
const chooseAck = (
  raw: ReadonlyArray<RawObs>,
  current: number,
  keyPick: number,
  aPick: number,
): Chosen | null => {
  const eps = referenceEpisodes(raw, current).sort((x, y) => (x.key < y.key ? -1 : 1))
  if (eps.length === 0) return null
  const episode = eps[keyPick % eps.length] as RefEpisode
  const hi = Math.min(episode.endPeriod === null ? current : episode.endPeriod - 1, current)
  return { episode, a: episode.openedPeriod + (aPick % (hi - episode.openedPeriod + 1)) }
}

const ackOf = (c: Chosen): AckEvent => ({ type: 'ack', signalKey: c.episode.key, period: c.a })

const withGraceAtLeastEscalate = (c: Config): Config => ({
  ...c,
  ackGracePeriods: Math.max(c.ackGracePeriods, c.escalateAfterPeriods),
})

describe('escalate', () => {
  // Feature: escalation, Property 7: Acknowledging never lowers an already-reached level or raises one earlier
  // **Validates: Requirements 10.7**
  it('clause 1: level with an added valid ack at C is >= the level without it read at m', () => {
    let resolvedCases = 0
    let openCases = 0
    let gapCases = 0
    let resolvedAfterLastCases = 0
    fc.assert(
      fc.property(
        historyArb,
        fc.array(baseAckArb, { maxLength: 4 }),
        currentArb,
        configArb,
        fc.nat(),
        fc.nat(),
        (raw, base, current, config, keyPick, aPick) => {
          const chosen = chooseAck(raw, current, keyPick, aPick)
          if (chosen === null) return
          const history = toHistory(raw)
          const key = chosen.episode.key
          const withAck = escalate(history, [...base, ackOf(chosen)], current, config)
          const resolved = chosen.episode.endPeriod !== null
          const m = resolved ? Math.min(chosen.a, chosen.episode.lastPresentPeriod) : chosen.a
          const withoutAtM = escalate(history, base, m, config)
          const w = withAck.find((r) => r.signalKey === key)
          const wo = withoutAtM.find((r) => r.signalKey === key)
          expect(w).toBeDefined()
          expect(wo).toBeDefined()
          // openedPeriod <= m, so the latest Episode at m is the same Episode.
          expect(wo?.openedPeriod).toBe(chosen.episode.openedPeriod)
          expect(w?.openedPeriod).toBe(chosen.episode.openedPeriod)
          expect(w?.level ?? 0).toBeGreaterThanOrEqual(wo?.level ?? 1)
          if (chosen.episode.endPeriod === null) openCases += 1
          else resolvedCases += 1
          if (resolved && chosen.a > chosen.episode.lastPresentPeriod) resolvedAfterLastCases += 1
          if (!raw.some((o) => o.period === chosen.a)) gapCases += 1
        },
      ),
      { numRuns: 300 },
    )
    expect(openCases).toBeGreaterThan(0)
    expect(resolvedCases).toBeGreaterThan(0)
    expect(gapCases).toBeGreaterThan(0)
    expect(resolvedAfterLastCases).toBeGreaterThan(0)
  })

  // Regression for the shrunk counterexample (seed -955357063) that led to the corrected clause 1.
  // **Validates: Requirements 10.7**
  it('clause 1 regression: resolved Episode with ack after its last present period reads at m = 0', () => {
    const t = POOL[0] as Triple
    const history: ReadonlyArray<Observation> = [
      { period: 0, signals: [signalOf(t, 0)] },
      { period: 2, signals: [] },
    ]
    const config = buildConfig({ escalateAfterPeriods: 0, ackGracePeriods: 0 })
    const key = refKey(t)
    const ack: AckEvent = { type: 'ack', signalKey: key, period: 1 }
    const withAck = escalate(history, [ack], 2, config).find((r) => r.signalKey === key)
    const without = escalate(history, [], 0, config).find((r) => r.signalKey === key)
    expect(withAck).toBeDefined()
    expect(without).toBeDefined()
    expect(withAck?.level ?? 0).toBeGreaterThanOrEqual(without?.level ?? 1)
    expect(withAck?.level).toBe(0)
    expect(without?.level).toBe(0)
  })

  // Feature: escalation, Property 7: Acknowledging never lowers an already-reached level or raises one earlier
  // **Validates: Requirements 10.7**
  it('clause 2: with ackGracePeriods >= escalateAfterPeriods, level 1 with the added ack implies E - openedPeriod > escalateAfterPeriods', () => {
    let restrictedCases = 0
    let levelOneCases = 0
    let baseHasValidAckCases = 0
    fc.assert(
      fc.property(
        historyArb,
        fc.array(baseAckArb, { maxLength: 4 }),
        currentArb,
        configArb.map(withGraceAtLeastEscalate),
        fc.nat(),
        fc.nat(),
        (raw, base, current, config, keyPick, aPick) => {
          const chosen = chooseAck(raw, current, keyPick, aPick)
          if (chosen === null) return
          expect(config.ackGracePeriods).toBeGreaterThanOrEqual(config.escalateAfterPeriods)
          restrictedCases += 1
          const history = toHistory(raw)
          const key = chosen.episode.key
          const withAck = escalate(history, [...base, ackOf(chosen)], current, config)
          const w = withAck.find((r) => r.signalKey === key)
          expect(w).toBeDefined()
          const ep = chosen.episode
          if (
            base.some(
              (b) =>
                b.signalKey === key &&
                b.period >= ep.openedPeriod &&
                (ep.endPeriod === null || b.period < ep.endPeriod) &&
                b.period <= current,
            )
          ) {
            baseHasValidAckCases += 1
          }
          if (w?.level === 1) {
            levelOneCases += 1
            const e = w.state === 'resolved' ? ep.lastPresentPeriod : current
            expect(e - ep.openedPeriod).toBeGreaterThan(config.escalateAfterPeriods)
          }
        },
      ),
      { numRuns: 300 },
    )
    expect(restrictedCases).toBeGreaterThan(0)
    expect(levelOneCases).toBeGreaterThan(0)
    expect(baseHasValidAckCases).toBeGreaterThan(0)
  })

  // Regression for the shrunk counterexample (seed -2078166895) that led to the corrected clause 2.
  // **Validates: Requirements 10.7**
  it('clause 2 regression: a base ack at 1 plus an added ack at 0 gives level 1 and 3 - openedPeriod > 2', () => {
    const history: ReadonlyArray<Observation> = [
      {
        period: 0,
        signals: [
          signalOf(POOL[0] as Triple, 0),
          signalOf(POOL[1] as Triple, 0),
          signalOf(POOL[2] as Triple, 0),
        ],
      },
    ]
    const config = buildConfig({ escalateAfterPeriods: 2, ackGracePeriods: 2 })
    const key = refKey(POOL[2] as Triple)
    const base: AckEvent = { type: 'ack', signalKey: key, period: 1 }
    const added: AckEvent = { type: 'ack', signalKey: key, period: 0 }
    const without = escalate(history, [base], 3, config).find((r) => r.signalKey === key)
    const withAck = escalate(history, [base, added], 3, config).find((r) => r.signalKey === key)
    expect(without?.level).toBe(0)
    expect(withAck?.level).toBe(1)
    expect(3 - (withAck?.openedPeriod ?? 3)).toBeGreaterThan(2)
  })
})
