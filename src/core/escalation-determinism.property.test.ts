import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb } from './arbitraries'
import { escalate } from './escalation'
import type { Observation } from './escalation'
import type { Signal } from './types'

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

// Includes invalid periods; duplicates arise naturally from the small integer range.
const periodArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 12, arbitrary: fc.integer({ min: 0, max: 30 }) },
  { weight: 1, arbitrary: fc.constantFrom(-1, 1.5, Number.NaN) },
)

const observationArb: fc.Arbitrary<Observation> = fc
  .record({
    period: periodArb,
    idx: fc.array(fc.integer({ min: 0, max: POOL.length - 1 }), { maxLength: 6 }),
  })
  .map((o) => ({
    period: o.period,
    signals: o.idx.map((i) => signalOf(POOL[i] as Triple, 'action', o.period)),
  }))

const ackArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.record({
    type: fc.constant('ack'),
    signalKey: fc.constantFrom(...POOL.map(refKey)),
    period: fc.integer({ min: 0, max: 40 }),
  }),
  fc.constantFrom<unknown>(null, 3, 'x', {}, { type: 'nack', signalKey: 'k', period: 1 }),
)

const isRef = (x: unknown): x is object => typeof x === 'object' && x !== null

const collect = (root: unknown, into: Set<object>): void => {
  if (!isRef(root) || into.has(root)) return
  into.add(root)
  for (const v of Object.values(root)) collect(v, into)
}

const deepFreeze = <T>(root: T): T => {
  if (isRef(root) && !Object.isFrozen(root)) {
    Object.freeze(root)
    for (const v of Object.values(root)) deepFreeze(v)
  }
  return root
}

describe('escalate', () => {
  // Feature: escalation, Property 4: Determinism and non-mutation
  // **Validates: Requirements 9.1, 9.2, 9.3, 10.5**
  it('is deterministic, does not mutate inputs, and shares no references with them', () => {
    fc.assert(
      fc.property(
        fc.array(observationArb, { maxLength: 15 }),
        fc.array(ackArb, { maxLength: 6 }),
        fc.integer({ min: 0, max: 40 }),
        configArb,
        fc.integer({ min: 0, max: 40 }),
        (history, acks, currentPeriod, config, otherPeriod) => {
          const snapshot = structuredClone({ history, acks, config })

          // Same arguments, with an unrelated call in between (R9.1).
          const first = escalate(history, acks, currentPeriod, config)
          escalate([], [], otherPeriod)
          const second = escalate(history, acks, currentPeriod, config)
          expect(second).toStrictEqual(first)

          // Deeply equal arguments on a clone (R9.1).
          const cloned = structuredClone({ history, acks, config })
          expect(escalate(cloned.history, cloned.acks, currentPeriod, cloned.config)).toStrictEqual(
            first,
          )

          // Non-mutation (R9.2).
          // toEqual: configArb yields null-prototype objects, structuredClone does not.
          expect({ history, acks, config }).toEqual(snapshot)

          // No shared references between output and inputs (R9.3).
          const inputRefs = new Set<object>()
          collect(history, inputRefs)
          collect(acks, inputRefs)
          collect(config, inputRefs)
          const outputRefs = new Set<object>()
          collect(first, outputRefs)
          expect(inputRefs.has(first)).toBe(false)
          for (const ref of outputRefs) expect(inputRefs.has(ref)).toBe(false)

          // Deep-frozen inputs: any mutation would throw in strict mode (R9.2).
          const frozen = deepFreeze(structuredClone({ history, acks, config }))
          let frozenOut: ReturnType<typeof escalate> = []
          expect(() => {
            frozenOut = escalate(frozen.history, frozen.acks, currentPeriod, frozen.config)
          }).not.toThrow()
          expect(frozenOut).toStrictEqual(first)
          expect(frozen).toEqual(snapshot)
        },
      ),
      { numRuns: 200 },
    )
  })
})
