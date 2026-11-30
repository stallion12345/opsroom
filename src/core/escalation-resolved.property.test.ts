import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb } from './arbitraries'
import { escalate } from './escalation'
import type { Observation } from './escalation'
import type { Signal } from './types'

// configArb already yields escalateAfterPeriods and ackGracePeriods as integers in 0..10,
// which escalate accepts, so no filtering is needed.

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

const periodArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 12, arbitrary: fc.integer({ min: 0, max: 30 }) },
  { weight: 1, arbitrary: fc.constantFrom(-1, 1.5, Number.NaN) },
)

const idxArb: fc.Arbitrary<ReadonlyArray<number>> = fc.array(
  fc.integer({ min: 0, max: POOL.length - 1 }),
  { maxLength: 6 },
)

const bodyArb: fc.Arbitrary<RawObs> = fc.record({ period: periodArb, idx: idxArb })

// The final observation is a valid period holding at most two pool entries, so keys that
// appeared earlier are often missing from the latest kept Observation.
const tailArb: fc.Arbitrary<RawObs> = fc.record({
  period: fc.integer({ min: 0, max: 30 }),
  idx: fc.array(fc.integer({ min: 0, max: POOL.length - 1 }), { maxLength: 2 }),
})

const ackArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.record({
    type: fc.constant('ack'),
    signalKey: fc.constantFrom(...POOL.map(refKey)),
    period: fc.integer({ min: 0, max: 35 }),
  }),
  fc.constantFrom<unknown>(null, 3, 'x', {}, { type: 'nack', signalKey: 'k', period: 1 }),
)

const keysOf = (o: RawObs): Set<string> => new Set(o.idx.map((i) => refKey(POOL[i] as Triple)))

// Independent reference for the kept Observations (R1.7, R1.8): drop invalid periods, drop
// periods above currentPeriod, drop every period occurring more than once, sort.
const referenceKept = (raw: ReadonlyArray<RawObs>, currentPeriod: number): RawObs[] => {
  const valid = raw.filter(
    (o) => Number.isInteger(o.period) && o.period >= 0 && o.period <= currentPeriod,
  )
  return valid
    .filter((o) => valid.filter((q) => q.period === o.period).length === 1)
    .sort((a, b) => a.period - b.period)
}

describe('escalate', () => {
  // Feature: escalation, Property 8: A key absent from the latest kept Observation is resolved and not overdue
  // **Validates: Requirements 3.3, 7.3, 10.8**
  it('resolves keys missing from the latest kept observation and never overdue; present keys are not resolved', () => {
    let absentCases = 0
    fc.assert(
      fc.property(
        fc.array(bodyArb, { maxLength: 12 }),
        tailArb,
        fc.array(ackArb, { maxLength: 6 }),
        fc.integer({ min: 0, max: 35 }),
        configArb,
        (body, tail, acks, currentPeriod, config) => {
          const raw: ReadonlyArray<RawObs> = [...body, tail]
          const history: ReadonlyArray<Observation> = raw.map((o) => ({
            period: o.period,
            signals: o.idx.map((i) => signalOf(POOL[i] as Triple, o.period)),
          }))
          const kept = referenceKept(raw, currentPeriod)
          const out = escalate(history, acks, currentPeriod, config)
          if (kept.length === 0) {
            expect(out).toEqual([])
            return
          }
          const latestKeys = keysOf(kept[kept.length - 1] as RawObs)
          const earlierKeys = new Set<string>()
          for (const o of kept.slice(0, -1)) for (const k of keysOf(o)) earlierKeys.add(k)
          const byKey = new Map(out.map((r) => [r.signalKey, r]))

          for (const k of earlierKeys) {
            if (latestKeys.has(k)) continue
            absentCases += 1
            const r = byKey.get(k)
            expect(r).toBeDefined()
            expect(r?.state).toBe('resolved')
            expect(r?.overdue).toBe(false)
          }
          for (const k of latestKeys) {
            const r = byKey.get(k)
            expect(r).toBeDefined()
            expect(r?.state).not.toBe('resolved')
          }
        },
      ),
      { numRuns: 300 },
    )
    expect(absentCases).toBeGreaterThan(0)
  })
})
