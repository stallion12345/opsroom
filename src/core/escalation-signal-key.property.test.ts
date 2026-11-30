import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { signalKey } from './escalation'
import type { Signal, SignalKind, Tier } from './types'

const KINDS: ReadonlyArray<SignalKind> = [
  'stockout',
  'stockoutRisk',
  'silent',
  'consumptionShift',
  'dataQuality',
]

// Small alphabet of delimiter-like characters makes collisions likely.
const idArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 1, arbitrary: fc.constant('') },
  {
    weight: 8,
    arbitrary: fc
      .array(fc.constantFrom(',', '"', '[', ']', '\\', ':', '|', ' ', '\t', '\n', 'a'), {
        maxLength: 4,
      })
      .map((chars) => chars.join('')),
  },
)

const kindArb: fc.Arbitrary<SignalKind> = fc.constantFrom(...KINDS)
const tierArb: fc.Arbitrary<Tier> = fc.constantFrom<Tier>('action', 'advisory')

const signalArb: fc.Arbitrary<Signal> = fc.record({
  facilityId: idArb,
  commodityId: idArb,
  kind: kindArb,
  tier: tierArb,
  periodsOfStock: fc.option(fc.integer({ min: 0, max: 50 }), { nil: null }),
  raisedPeriod: fc.integer({ min: 0, max: 70 }),
})

// Second signal reuses each identity field of the first with probability ~1/2,
// so equal and near-equal pairs are both common.
const pairArb: fc.Arbitrary<readonly [Signal, Signal]> = fc
  .tuple(signalArb, signalArb, fc.boolean(), fc.boolean(), fc.boolean())
  .map(([a, b, keepF, keepC, keepK]): readonly [Signal, Signal] => [
    a,
    {
      ...b,
      facilityId: keepF ? a.facilityId : b.facilityId,
      commodityId: keepC ? a.commodityId : b.commodityId,
      kind: keepK ? a.kind : b.kind,
    },
  ])

describe('signalKey', () => {
  // Feature: escalation, Property 1: Signal_Key is an injective function of facilityId, commodityId, and kind
  // **Validates: Requirements 2.1, 2.2, 2.3**
  it('keys are equal iff facilityId, commodityId and kind are each strictly equal', () => {
    fc.assert(
      fc.property(pairArb, ([a, b]) => {
        const sameIdentity =
          a.facilityId === b.facilityId && a.commodityId === b.commodityId && a.kind === b.kind
        expect(signalKey(a) === signalKey(b)).toBe(sameIdentity)
      }),
      { numRuns: 500 },
    )
  })

  // Feature: escalation, Property 1: Signal_Key is an injective function of facilityId, commodityId, and kind
  // **Validates: Requirements 2.1**
  it('key equals JSON.stringify([facilityId, commodityId, kind])', () => {
    fc.assert(
      fc.property(signalArb, (s) => {
        expect(signalKey(s)).toBe(JSON.stringify([s.facilityId, s.commodityId, s.kind]))
      }),
      { numRuns: 200 },
    )
  })

  // Feature: escalation, Property 1: Signal_Key is an injective function of facilityId, commodityId, and kind
  // **Validates: Requirements 2.2, 2.3**
  it('tier, periodsOfStock and raisedPeriod do not affect the key', () => {
    fc.assert(
      fc.property(signalArb, signalArb, (a, b) => {
        const moved: Signal = {
          ...a,
          tier: b.tier,
          periodsOfStock: b.periodsOfStock,
          raisedPeriod: b.raisedPeriod,
        }
        expect(signalKey(moved)).toBe(signalKey(a))
      }),
      { numRuns: 100 },
    )
  })
})
