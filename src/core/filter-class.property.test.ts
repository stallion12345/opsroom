import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb, reportStreamArb, seriesArb, validReportArb } from './arbitraries'
import { emptySeries, stepSeries } from './filter'
import { emptyState, ingest } from './index'
import type { Config, ReportEvent, Series } from './types'

const isBreach = (before: Series, report: ReportEvent, config: Config): boolean => {
  if (before.baseline === null || before.nonCensoredCount < config.warmupReports) return false
  const sd = Math.max(Math.sqrt(before.baseline.variance), config.minSd)
  return report.consumed > before.baseline.mean + config.kSigma * sd
}

const expectedClass = (breachRun: number, config: Config): string =>
  breachRun === 0 ? 'normal' : breachRun < config.persistK ? 'transientSpike' : 'structuralShift'

// Checks Property 9 for one accepted report folded onto `before`.
// A report that confirms a shift (non-empty signalEvents) yields structuralShift with breachRun 0.
// Otherwise breachRun is +1 on a Breach and 0 on a non-breach with stock > 0, and the class is
// normal when breachRun is 0 and transientSpike when 1 <= breachRun < persistK.
// Censored reports leave breachRun and class unchanged.
const checkAccepted = (before: Series, report: ReportEvent, config: Config): Series => {
  const step = stepSeries(before, report, config)
  const after = step.series
  if (report.stockOnHand === 0) {
    expect(after.breachRun).toBe(before.breachRun)
    expect(after.seriesClass).toBe(before.seriesClass)
    return after
  }
  const confirmsByEvents = step.signalEvents.length > 0
  const confirmsByRule = isBreach(before, report, config) && before.breachRun + 1 >= config.persistK
  expect(confirmsByEvents).toBe(confirmsByRule)
  if (confirmsByEvents) {
    expect(after.seriesClass).toBe('structuralShift')
    expect(after.breachRun).toBe(0)
    return after
  }
  const expectedRun = isBreach(before, report, config) ? before.breachRun + 1 : 0
  expect(after.breachRun).toBe(expectedRun)
  expect(after.seriesClass).toBe(expectedClass(after.breachRun, config))
  return after
}

const seriesWithConfigArb = configArb.chain((config) =>
  seriesArb(config).map((series) => ({ config, series })),
)

// Feeds non-breach reports (consumed 0, stock > 0) until past warm-up with breachRun 0.
const primed = (series: Series, config: Config): { series: Series; period: number } => {
  let s = series
  let period = (s.reports[s.reports.length - 1]?.period ?? 0) + 1
  do {
    s = stepSeries(
      s,
      { facilityId: s.facilityId, commodityId: s.commodityId, period, stockOnHand: 1, consumed: 0, received: 0 },
      config,
    ).series
    period += 1
  } while (s.baseline === null || s.nonCensoredCount < config.warmupReports)
  return { series: s, period }
}

const breachReport = (s: Series, config: Config, period: number): ReportEvent => {
  const baseline = s.baseline
  const sd = Math.max(Math.sqrt(baseline?.variance ?? 0), config.minSd)
  return {
    facilityId: s.facilityId,
    commodityId: s.commodityId,
    period,
    stockOnHand: 1,
    consumed: (baseline?.mean ?? 0) + config.kSigma * sd + 1,
    received: 0,
  }
}

describe('Property 9: breach run drives classification, and only persistK consecutive breaches confirm a shift', () => {
  // Feature: cyberstride, Property 9: Breach run drives classification, and only persistK consecutive breaches confirm a shift
  // **Validates: Requirements 10.1, 10.2, 10.3, 10.5, 10.6, 11.1, 11.2, 11.3, 11.4, 11.5**
  it('breachRun is +1 on a Breach, 0 on a non-breach with stock > 0, and the class follows breachRun', () => {
    fc.assert(
      fc.property(
        seriesWithConfigArb,
        validReportArb(),
        fc.integer({ min: 1, max: 5 }),
        ({ config, series }, base, gap) => {
          const report: ReportEvent = {
            ...base,
            facilityId: series.facilityId,
            commodityId: series.commodityId,
            period: (series.reports[series.reports.length - 1]?.period ?? 0) + gap,
          }
          checkAccepted(series, report, config)
        },
      ),
      { numRuns: 300 },
    )
  })

  // Feature: cyberstride, Property 9: Breach run drives classification, and only persistK consecutive breaches confirm a shift
  // **Validates: Requirements 10.5, 11.1, 11.2**
  it('a single isolated Breach never yields structuralShift when persistK >= 2', () => {
    fc.assert(
      fc.property(seriesWithConfigArb, ({ config, series }) => {
        fc.pre(config.persistK >= 2)
        const { series: ready, period } = primed(series, config)
        expect(ready.breachRun).toBe(0)
        const after = stepSeries(ready, breachReport(ready, config, period), config).series
        expect(after.seriesClass).not.toBe('structuralShift')
      }),
      { numRuns: 200 },
    )
  })

  // Feature: cyberstride, Property 9: Breach run drives classification, and only persistK consecutive breaches confirm a shift
  // **Validates: Requirements 10.3, 11.3, 11.4**
  it('exactly persistK consecutive Breaches always yield structuralShift', () => {
    fc.assert(
      fc.property(seriesWithConfigArb, ({ config, series }) => {
        const primedSeries = primed(series, config)
        let s = primedSeries.series
        let period = primedSeries.period
        for (let i = 0; i < config.persistK; i++) {
          s = stepSeries(s, breachReport(s, config, period), config).series
          period += 1
        }
        expect(s.seriesClass).toBe('structuralShift')
      }),
      { numRuns: 200 },
    )
  })

  // Feature: cyberstride, Property 9: Breach run drives classification, and only persistK consecutive breaches confirm a shift
  // **Validates: Requirements 10.6, 11.5**
  it('ignored reports (invalid, duplicate, out-of-order) leave breachRun unchanged; accepted ones obey the rule', () => {
    fc.assert(
      fc.property(configArb, reportStreamArb, (config, stream) => {
        let state = emptyState()
        for (const report of stream) {
          const next = ingest(state, report, config)
          if (next === state) continue // ignored: state, and so breachRun, is untouched
          const key = `${report.facilityId}\u0000${report.commodityId}`
          const before =
            state.series.get(key) ?? emptySeries(report.facilityId, report.commodityId)
          const after = next.series.get(key)
          const expected = checkAccepted(before, report, config)
          expect(after?.breachRun).toBe(expected.breachRun)
          expect(after?.seriesClass).toBe(expected.seriesClass)
          state = next
        }
      }),
      { numRuns: 200 },
    )
  })
})
