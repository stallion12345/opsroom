// Feature: opsroom-detail, Property 8: Summary counts
// **Validates: Requirements 9.1, 9.2, 9.3, 9.4**
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { stateArb } from '../core/arbitraries'
import { defaultConfig } from '../core/config'
import { replaySeriesAt } from '../core/filter'
import type { Signal, SignalKind, State, Tier } from '../core/types'
import { summaryCounts, summaryText } from './detail'

const KINDS: ReadonlyArray<SignalKind> = [
  'stockout',
  'stockoutRisk',
  'silent',
  'consumptionShift',
  'dataQuality',
]
const TIERS: ReadonlyArray<Tier> = ['action', 'advisory']

type SignalSpec = {
  readonly useState: boolean
  readonly pick: number
  readonly otherFacility: string
  readonly otherCommodity: string
  readonly kind: SignalKind
  readonly tier: Tier
}

const specArb: fc.Arbitrary<SignalSpec> = fc.record({
  useState: fc.boolean(),
  pick: fc.nat({ max: 1000 }),
  otherFacility: fc.constantFrom('F1', 'F2', 'F3', 'F9'),
  otherCommodity: fc.constantFrom('C1', 'C2', 'C9'),
  kind: fc.constantFrom(...KINDS),
  tier: fc.constantFrom(...TIERS),
})

const caseArb = fc.record({
  state: stateArb,
  specs: fc.array(specArb, { minLength: 0, maxLength: 8 }),
  period: fc.integer({ min: 0, max: 70 }),
})

const buildSignals = (state: State, specs: ReadonlyArray<SignalSpec>): ReadonlyArray<Signal> => {
  const all = [...state.series.values()]
  return specs.map((s) => {
    const target = all.length > 0 ? all[s.pick % all.length] : undefined
    const fromState = s.useState && target !== undefined
    return {
      facilityId: fromState ? target.facilityId : s.otherFacility,
      commodityId: fromState ? target.commodityId : s.otherCommodity,
      kind: s.kind,
      tier: s.tier,
      periodsOfStock: null,
      raisedPeriod: 0,
    }
  })
}

describe('Property 8: Summary counts', () => {
  it('matches an independent reference count and respects bounds and text rules', () => {
    fc.assert(
      fc.property(caseArb, ({ state, specs, period }) => {
        const signals = buildSignals(state, specs)
        const counts = summaryCounts(state, signals, period)

        const withSignal = new Set(signals.map((s) => `${s.facilityId}\u0000${s.commodityId}`))
        let withReports = 0
        let normal = 0
        let watched = 0
        for (const series of state.series.values()) {
          if (!series.reports.some((r) => r.period <= period)) continue
          withReports += 1
          const cls = replaySeriesAt(series, period, defaultConfig).seriesClass
          if (cls === 'normal' && !withSignal.has(`${series.facilityId}\u0000${series.commodityId}`)) {
            normal += 1
          } else if (cls === 'transientSpike') {
            watched += 1
          }
        }

        expect(counts.normal).toBe(normal)
        expect(counts.watched).toBe(watched)
        expect(counts.action).toBe(signals.filter((s) => s.tier === 'action').length)
        expect(counts.advisory).toBe(signals.filter((s) => s.tier === 'advisory').length)

        expect(counts.normal).toBeLessThanOrEqual(withReports)
        expect(counts.watched).toBeLessThanOrEqual(withReports)
        expect(counts.normal + counts.watched).toBeLessThanOrEqual(withReports)

        const text = summaryText(counts)
        const spikeWord = counts.watched === 1 ? 'spike' : 'spikes'
        const actionWord = counts.action === 1 ? 'signal' : 'signals'
        const advisoryWord = counts.advisory === 1 ? 'signal' : 'signals'
        expect(text).toMatch(new RegExp(`^${counts.normal} series normal, `))
        expect(text).toMatch(new RegExp(`, ${counts.watched} ${spikeWord} watched, `))
        expect(text).toMatch(new RegExp(`, ${counts.action} action ${actionWord}, `))
        expect(text).toMatch(new RegExp(`, ${counts.advisory} advisory ${advisoryWord}$`))
      }),
      { numRuns: 100 },
    )
  })
})
