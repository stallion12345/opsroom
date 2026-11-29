import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { stateArb } from './arbitraries'
import { signalsAt } from './index'
import { orderByUrgency } from './signals'
import type { Signal, SignalKind } from './types'

const RANK: Record<SignalKind, number> = {
  stockout: 0,
  stockoutRisk: 1,
  silent: 2,
  consumptionShift: 3,
  dataQuality: 4,
}
const KINDS: ReadonlyArray<SignalKind> = [
  'stockout',
  'stockoutRisk',
  'silent',
  'consumptionShift',
  'dataQuality',
]

// Independent comparator (code-unit order via < and >).
const cmp = (a: Signal, b: Signal): number => {
  if (RANK[a.kind] !== RANK[b.kind]) return RANK[a.kind] < RANK[b.kind] ? -1 : 1
  if (a.periodsOfStock !== b.periodsOfStock) {
    if (a.periodsOfStock === null) return 1
    if (b.periodsOfStock === null) return -1
    return a.periodsOfStock < b.periodsOfStock ? -1 : 1
  }
  if (a.facilityId !== b.facilityId) return a.facilityId < b.facilityId ? -1 : 1
  if (a.commodityId !== b.commodityId) return a.commodityId < b.commodityId ? -1 : 1
  return 0
}

const keyOf = (s: Signal): string => JSON.stringify([s.facilityId, s.commodityId, s.kind])

const idArb = fc.oneof(
  fc.string({ maxLength: 4 }),
  fc.constantFrom('a', 'B', 'ä', 'Z', 'z', 'é', 'É', 'ß', 'İ', 'ı', '日', '😀', 'a1', 'A1', ''),
  fc.stringMatching(/^[aAbBzZäÄéÉ日😀]{0,3}$/u),
)

const signalArb = (kind: SignalKind): fc.Arbitrary<Signal> =>
  fc.record({
    facilityId: idArb,
    commodityId: idArb,
    kind: fc.constant(kind),
    tier: fc.constant(
      kind === 'consumptionShift' || kind === 'dataQuality' ? ('advisory' as const) : ('action' as const),
    ),
    periodsOfStock:
      kind === 'stockout'
        ? fc.constant(0)
        : kind === 'silent' || kind === 'dataQuality'
          ? fc.constant(null)
          : kind === 'stockoutRisk'
            ? fc.integer({ min: 0, max: 5 })
            : fc.option(fc.integer({ min: 0, max: 5 }), { nil: null }),
    raisedPeriod: fc.integer({ min: 0, max: 100 }),
  })

const anySignalArb: fc.Arbitrary<Signal> = fc.constantFrom(...KINDS).chain(signalArb)

const uniqueSignalsArb: fc.Arbitrary<ReadonlyArray<Signal>> = fc
  .array(anySignalArb, { maxLength: 30 })
  .map((arr) => {
    const seen = new Set<string>()
    return arr.filter((s) => {
      const k = keyOf(s)
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
  })

const withShuffleArb = uniqueSignalsArb.chain((arr) =>
  fc.tuple(
    fc.constant(arr),
    fc.shuffledSubarray([...arr], { minLength: arr.length, maxLength: arr.length }),
  ),
)

describe('Property 19: signals are totally ordered', () => {
  // Feature: cyberstride, Property 19: Signals are totally ordered, deterministically, independent of input order
  // **Validates: Requirements 22.1, 22.2, 22.3, 22.4, 22.5**
  it('orderByUrgency is a deterministic total order independent of input order', () => {
    fc.assert(
      fc.property(withShuffleArb, ([input, shuffled]) => {
        const snapshot = JSON.stringify(input)
        const out = orderByUrgency(input)

        expect(JSON.stringify(input)).toBe(snapshot)
        expect(out).not.toBe(input)
        expect(out.length).toBe(input.length)
        expect([...out].map(keyOf).sort()).toEqual([...input].map(keyOf).sort())
        for (const s of input) expect(out).toContain(s)

        for (let i = 1; i < out.length; i++) {
          expect(cmp(out[i - 1], out[i])).toBeLessThan(0)
        }

        expect(orderByUrgency(shuffled)).toEqual(out)
      }),
      { numRuns: 200 },
    )
  })

  // Feature: cyberstride, Property 19: Signals are totally ordered, deterministically, independent of input order
  // **Validates: Requirements 22.1, 22.2, 22.3, 22.4, 22.5**
  it('signalsAt output is sorted and has no duplicate keys', () => {
    fc.assert(
      fc.property(stateArb, fc.integer({ min: 0, max: 70 }), (state, period) => {
        const out = signalsAt(state, period)
        for (let i = 1; i < out.length; i++) {
          expect(cmp(out[i - 1], out[i])).toBeLessThan(0)
        }
        expect(new Set(out.map(keyOf)).size).toBe(out.length)
      }),
      { numRuns: 100 },
    )
  })
})
