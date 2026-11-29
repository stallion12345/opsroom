import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb, stateArb } from './arbitraries'
import { defaultConfig } from './config'
import { emptyState, ingest, signalsAt } from './index'
import type { ReportEvent, SignalKind, Tier } from './types'

const ACTION_KINDS: ReadonlyArray<SignalKind> = ['stockout', 'stockoutRisk', 'silent']
const ADVISORY_KINDS: ReadonlyArray<SignalKind> = ['consumptionShift', 'dataQuality']
const ALL_KINDS: ReadonlyArray<SignalKind> = [...ACTION_KINDS, ...ADVISORY_KINDS]
const NON_NULL_POS: ReadonlyArray<SignalKind> = ['stockout', 'stockoutRisk', 'consumptionShift']
const NULL_POS: ReadonlyArray<SignalKind> = ['silent', 'dataQuality']

// Valid Reading_Periods (0..70) mixed with invalid ones (signalsAt returns []).
const readingPeriodArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 8, arbitrary: fc.integer({ min: 0, max: 70 }) },
  {
    weight: 1,
    arbitrary: fc.constantFrom(
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -1,
      -5,
      2.5,
      0.1,
      Number.MAX_SAFE_INTEGER + 2,
    ),
  },
)

describe('signalsAt shape', () => {
  // Feature: cyberstride, Property 14: Signals have a valid kind/tier/periodsOfStock shape with no duplicate keys
  // **Validates: Requirements 16.1, 16.2, 16.3, 16.4, 16.5, 16.6, 21.1**
  it('every Signal has a valid kind/tier/periodsOfStock shape and keys are unique', () => {
    fc.assert(
      fc.property(stateArb, readingPeriodArb, configArb, (state, period, config) => {
        for (const cfg of [defaultConfig, config]) {
          const signals = signalsAt(state, period, cfg)
          const seen = new Set<string>()
          for (const s of signals) {
            expect(ALL_KINDS).toContain(s.kind)
            const expectedTier: Tier = ACTION_KINDS.includes(s.kind) ? 'action' : 'advisory'
            expect(ADVISORY_KINDS.includes(s.kind) || ACTION_KINDS.includes(s.kind)).toBe(true)
            expect(s.tier).toBe(expectedTier)
            if (NON_NULL_POS.includes(s.kind)) {
              expect(typeof s.periodsOfStock).toBe('number')
              expect(Number.isFinite(s.periodsOfStock)).toBe(true)
              expect(s.periodsOfStock as number).toBeGreaterThanOrEqual(0)
            }
            if (NULL_POS.includes(s.kind)) {
              expect(s.periodsOfStock).toBeNull()
            }
            const key = JSON.stringify([s.facilityId, s.commodityId, s.kind])
            expect(seen.has(key)).toBe(false)
            seen.add(key)
          }
        }
      }),
      { numRuns: 200 },
    )
  })
})

// A deliberately stable, balanced series: near-constant consumption (noise 0..1,
// well inside kSigma * minSd = 3), stock far above leadTimePeriods * consumption,
// consecutive periods, read at its latest period.
const stableStreamArb: fc.Arbitrary<ReadonlyArray<ReportEvent>> = fc
  .record({
    facilityId: fc.constantFrom('F1', 'F2', 'F3'),
    commodityId: fc.constantFrom('C1', 'C2'),
    startPeriod: fc.integer({ min: 0, max: 10 }),
    base: fc.integer({ min: 2, max: 20 }),
    initialStock: fc.integer({ min: 1000, max: 2000 }),
    steps: fc.array(
      fc.record({
        noise: fc.integer({ min: 0, max: 1 }),
        extra: fc.integer({ min: 0, max: 20 }),
      }),
      { minLength: 1, maxLength: 40 },
    ),
  })
  .map(({ facilityId, commodityId, startPeriod, base, initialStock, steps }) => {
    const out: ReportEvent[] = []
    let stock = initialStock
    steps.forEach((s, i) => {
      const consumed = base + s.noise
      const received = consumed + s.extra
      // First report has no predecessor, so any stock is balanced. Later: exact balance.
      if (i > 0) stock = stock + received - consumed
      out.push({ facilityId, commodityId, period: startPeriod + i, stockOnHand: stock, consumed, received })
    })
    return out
  })

describe('stable series', () => {
  // Feature: cyberstride, Property 14 (user-requested): a stable series with ample stock never raises an action signal
  // **Validates: Requirements 25.3**
  it('never raises an action-tier Signal for a stable, balanced, well-stocked series', () => {
    fc.assert(
      fc.property(stableStreamArb, (stream) => {
        const state = stream.reduce((st, r) => ingest(st, r, defaultConfig), emptyState())
        const latest = stream[stream.length - 1].period
        const signals = signalsAt(state, latest, defaultConfig)
        expect(signals.filter((s) => s.tier === 'action')).toEqual([])
        expect(signals.filter((s) => s.kind === 'dataQuality')).toEqual([])
      }),
      { numRuns: 200 },
    )
  })
})
