import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb } from './arbitraries'
import { escalate } from './escalation'
import type { Observation } from './escalation'
import type { Signal } from './types'

// configArb already yields escalateAfterPeriods and ackGracePeriods as integers in 0..10,
// which escalate accepts, so no filtering is needed.

type Triple = readonly [string, string, Signal['kind']]

const POOL: ReadonlyArray<Triple> = [
  ['f1', 'c1', 'stockout'],
  ['f1', 'c2', 'silent'],
  ['f2', 'c1', 'consumptionShift'],
  ['f2', 'c2', 'stockoutRisk'],
]

const refKey = (t: Triple): string => JSON.stringify([t[0], t[1], t[2]])

const signalOf = (t: Triple, tier: Signal['tier'], raised: number): Signal => ({
  facilityId: t[0],
  commodityId: t[1],
  kind: t[2],
  tier,
  periodsOfStock: null,
  raisedPeriod: raised,
})

const periodArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 12, arbitrary: fc.integer({ min: 0, max: 30 }) },
  { weight: 1, arbitrary: fc.constantFrom(-1, 1.5, Number.NaN) },
)

// Indices into POOL; repeats inside one Observation are allowed.
const observationArb: fc.Arbitrary<{ readonly period: number; readonly idx: ReadonlyArray<number> }> =
  fc.record({
    period: periodArb,
    idx: fc.array(fc.integer({ min: 0, max: POOL.length - 1 }), { maxLength: 6 }),
  })

const ackArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.record({
    type: fc.constant('ack'),
    signalKey: fc.constantFrom(...POOL.map(refKey)),
    period: fc.integer({ min: 0, max: 35 }),
  }),
  fc.constantFrom<unknown>(null, 3, 'x', {}, { type: 'nack', signalKey: 'k', period: 1 }),
)

// Independent reference: key -> greatest Opened_Period of that key's Episodes.
const referenceLatestOpened = (
  raw: ReadonlyArray<{ readonly period: number; readonly idx: ReadonlyArray<number> }>,
  currentPeriod: number,
): Map<string, number> => {
  // R1.7: drop invalid periods, then periods above currentPeriod.
  const valid = raw.filter(
    (o) => Number.isInteger(o.period) && o.period >= 0 && o.period <= currentPeriod,
  )
  // R1.8: drop every period that is shared by more than one remaining Observation.
  const kept = valid
    .filter((o) => valid.filter((q) => q.period === o.period).length === 1)
    .sort((a, b) => a.period - b.period)
  const opened = new Map<string, number>()
  let prev = new Set<string>()
  for (const o of kept) {
    const now = new Set(o.idx.map((i) => refKey(POOL[i] as Triple)))
    for (const k of now) {
      if (!prev.has(k)) opened.set(k, o.period)
    }
    prev = now
  }
  return opened
}

describe('escalate', () => {
  // Feature: escalation, Property 2: Exactly one result per key, describing only the latest episode
  // **Validates: Requirements 1.5**
  it('returns one result per evaluated key, with openedPeriod of its latest episode', () => {
    fc.assert(
      fc.property(
        fc.array(observationArb, { maxLength: 15 }),
        fc.array(ackArb, { maxLength: 6 }),
        fc.integer({ min: 0, max: 35 }),
        configArb,
        (raw, acks, currentPeriod, config) => {
          const history: ReadonlyArray<Observation> = raw.map((o) => ({
            period: o.period,
            signals: o.idx.map((i) => signalOf(POOL[i] as Triple, 'action', o.period)),
          }))
          const expected = referenceLatestOpened(raw, currentPeriod)
          const out = escalate(history, acks, currentPeriod, config)

          expect(out.length).toBe(expected.size)
          expect(new Set(out.map((r) => r.signalKey)).size).toBe(out.length)
          for (const r of out) {
            expect(expected.get(r.signalKey)).toBe(r.openedPeriod)
          }
        },
      ),
      { numRuns: 300 },
    )
  })
})
