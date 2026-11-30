import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb } from './arbitraries'
import { escalate } from './escalation'
import type { Observation } from './escalation'
import type { Signal } from './types'

type Triple = readonly [string, string, Signal['kind']]
type RawObs = { readonly period: number; readonly idx: ReadonlyArray<number> }

const POOL: ReadonlyArray<Triple> = [
  ['f1', 'c1', 'stockout'],
  ['f1', 'c2', 'silent'],
  ['f2', 'c1', 'consumptionShift'],
  ['f2', 'c2', 'stockoutRisk'],
]

const refKey = (t: Triple): string => JSON.stringify([t[0], t[1], t[2]])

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

const idxArb: fc.Arbitrary<ReadonlyArray<number>> = fc.array(
  fc.integer({ min: 0, max: POOL.length - 1 }),
  { maxLength: 6 },
)

// Unique valid periods, so P occurs exactly once in the base History.
const validArb: fc.Arbitrary<RawObs[]> = fc.uniqueArray(
  fc.record({ period: fc.integer({ min: 0, max: 30 }), idx: idxArb }),
  { minLength: 1, maxLength: 12, selector: (o) => o.period },
)

// Invalid-period neighbours that the cleaning step must drop before the duplicate check.
const invalidArb: fc.Arbitrary<RawObs[]> = fc.array(
  fc.record({ period: fc.constantFrom(-1, 1.5, Number.NaN), idx: idxArb }),
  { maxLength: 4 },
)

const ackArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.record({
    type: fc.constant('ack'),
    signalKey: fc.constantFrom(...POOL.map(refKey)),
    period: fc.integer({ min: 0, max: 35 }),
  }),
  fc.constantFrom<unknown>(null, 3, 'x', {}, { type: 'nack', signalKey: 'k', period: 1 }),
)

describe('escalate', () => {
  // Feature: escalation, Property 10: Duplicate periods are removed, not merely re-ordered
  // **Validates: Requirements 1.8, 10.13**
  it('a second Observation at period P gives the same output as removing every Observation at P', () => {
    fc.assert(
      fc.property(
        validArb,
        invalidArb,
        fc.nat(),
        fc.nat(),
        idxArb,
        fc.array(ackArb, { maxLength: 6 }),
        fc.integer({ min: 0, max: 35 }),
        configArb,
        (valid, invalid, pickP, pos, extraIdx, acks, currentPeriod, config) => {
          const p = (valid[pickP % valid.length] as RawObs).period
          // The duplicate is spliced at a random position among valid and invalid entries.
          const base: RawObs[] = [...valid, ...invalid]
          const withDupRaw: RawObs[] = [...base]
          withDupRaw.splice(pos % (base.length + 1), 0, { period: p, idx: extraIdx })

          const withDup = withDupRaw.map(toObservation)
          const withoutP = base.filter((o) => o.period !== p).map(toObservation)

          expect(escalate(withDup, acks, currentPeriod, config)).toEqual(
            escalate(withoutP, acks, currentPeriod, config),
          )
        },
      ),
      { numRuns: 300 },
    )
  })
})
