import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb } from './arbitraries'
import { escalate } from './escalation'
import type { Observation } from './escalation'
import type { Signal } from './types'

type Triple = readonly [string, string, Signal['kind']]
type RawObs = {
  readonly period: number
  readonly sigs: ReadonlyArray<{ readonly idx: number; readonly tier: Signal['tier'] }>
}

const POOL: ReadonlyArray<Triple> = [
  ['f1', 'c1', 'stockout'],
  ['f1', 'c2', 'silent'],
  ['f2', 'c1', 'consumptionShift'],
  ['f2', 'c2', 'stockoutRisk'],
]

const refKey = (t: Triple): string => JSON.stringify([t[0], t[1], t[2]])

const toObservation = (o: RawObs): Observation => ({
  period: o.period,
  signals: o.sigs.map((s) => {
    const t = POOL[s.idx] as Triple
    return {
      facilityId: t[0],
      commodityId: t[1],
      kind: t[2],
      tier: s.tier,
      periodsOfStock: null,
      raisedPeriod: o.period,
    }
  }),
})

// Reorders an array by sorting indices on random keys. Keys beyond the array length are unused.
const permute = <T>(items: ReadonlyArray<T>, keys: ReadonlyArray<number>): T[] =>
  items
    .map((item, i) => ({ item, i, k: keys[i] ?? 0 }))
    .sort((a, b) => a.k - b.k || a.i - b.i)
    .map((e) => e.item)

const keysArb: fc.Arbitrary<number[]> = fc.array(fc.nat(1000), { minLength: 24, maxLength: 24 })

const sigArb = fc.record({
  idx: fc.integer({ min: 0, max: POOL.length - 1 }),
  tier: fc.constantFrom<Signal['tier']>('action', 'advisory'),
})

// Periods 0..10 with up to 12 observations make shared periods common. Some periods are invalid.
const rawObsArb: fc.Arbitrary<RawObs> = fc.record({
  period: fc.oneof(
    { weight: 12, arbitrary: fc.integer({ min: 0, max: 10 }) },
    { weight: 1, arbitrary: fc.constantFrom(-1, 1.5, Number.NaN, 99) },
  ),
  sigs: fc.array(sigArb, { maxLength: 6 }),
})

const historyArb: fc.Arbitrary<RawObs[]> = fc.array(rawObsArb, { maxLength: 12 })

const ackArb: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 6, arbitrary: fc.record({
    type: fc.constant('ack'),
    signalKey: fc.constantFrom(...POOL.map(refKey)),
    period: fc.integer({ min: 0, max: 12 }),
  }) },
  { weight: 1, arbitrary: fc.constantFrom<unknown>(null, 3, 'x', {}) },
)

describe('escalate', () => {
  // Feature: escalation, Property 6: Permutation invariance
  // **Validates: Requirements 1.1, 9.4, 10.10**
  it('is unchanged by any permutation of the History, the Ack list and each Observation signals', () => {
    fc.assert(
      fc.property(
        historyArb,
        fc.array(ackArb, { maxLength: 10 }),
        fc.integer({ min: 0, max: 12 }),
        configArb,
        keysArb,
        keysArb,
        fc.array(keysArb, { minLength: 12, maxLength: 12 }),
        (raw, acks, currentPeriod, config, histKeys, ackKeys, sigKeys) => {
          const original = raw.map(toObservation)
          const shuffledHistory = permute(raw, histKeys).map((o, i) =>
            toObservation({ ...o, sigs: permute(o.sigs, sigKeys[i] as number[]) }),
          )
          const shuffledAcks = permute(acks, ackKeys)

          expect(escalate(shuffledHistory, shuffledAcks, currentPeriod, config)).toEqual(
            escalate(original, acks, currentPeriod, config),
          )
        },
      ),
      { numRuns: 300 },
    )
  })
})
