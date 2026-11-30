import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb } from './arbitraries'
import { escalate } from './escalation'
import type { Observation } from './escalation'
import type { Signal } from './types'

type Triple = readonly [string, string, Signal['kind']]

// Ids differ only in case, use non-ASCII and astral characters, or are prefixes of one
// another, so that UTF-16 code-unit order differs from locale order.
const POOL: ReadonlyArray<Triple> = [
  ['a', 'c', 'stockout'],
  ['A', 'c', 'stockout'],
  ['ab', 'c', 'silent'],
  ['é', 'c', 'stockout'],
  ['\u{1F600}', 'c', 'consumptionShift'],
  ['\uFF5E', 'c', 'stockoutRisk'],
  ['a', 'C', 'stockout'],
  ['a', 'cé', 'silent'],
]

const keyOf = (t: Triple): string => JSON.stringify([t[0], t[1], t[2]])

const signalOf = (t: Triple, raised: number): Signal => ({
  facilityId: t[0],
  commodityId: t[1],
  kind: t[2],
  tier: 'action',
  periodsOfStock: null,
  raisedPeriod: raised,
})

const observationArb: fc.Arbitrary<{ readonly period: number; readonly idx: ReadonlyArray<number> }> =
  fc.record({
    period: fc.integer({ min: 0, max: 25 }),
    idx: fc.array(fc.integer({ min: 0, max: POOL.length - 1 }), { minLength: 1, maxLength: 8 }),
  })

const ackArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.record({
    type: fc.constant('ack'),
    signalKey: fc.constantFrom(...POOL.map(keyOf)),
    period: fc.integer({ min: 0, max: 30 }),
  }),
  fc.constantFrom<unknown>(null, 3, 'x', {}),
)

describe('escalate', () => {
  // Feature: escalation, Property 11: Output is sorted ascending by Signal_Key
  // **Validates: Requirements 8.5**
  it('returns results ordered strictly ascending by signalKey in UTF-16 code-unit order', () => {
    let multiResultRuns = 0
    fc.assert(
      fc.property(
        fc.array(observationArb, { maxLength: 15 }),
        fc.array(ackArb, { maxLength: 8 }),
        fc.integer({ min: 0, max: 30 }),
        configArb,
        (raw, acks, currentPeriod, config) => {
          const history: ReadonlyArray<Observation> = raw.map((o) => ({
            period: o.period,
            signals: o.idx.map((i) => signalOf(POOL[i] as Triple, o.period)),
          }))
          const out = escalate(history, acks, currentPeriod, config)
          if (out.length >= 2) multiResultRuns += 1
          for (let i = 1; i < out.length; i += 1) {
            const prev = (out[i - 1] as (typeof out)[number]).signalKey
            const cur = (out[i] as (typeof out)[number]).signalKey
            expect(prev < cur).toBe(true)
          }
        },
      ),
      { numRuns: 300 },
    )
    expect(multiResultRuns).toBeGreaterThan(0)
  })
})
