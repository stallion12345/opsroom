import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb, seriesArb, validReportArb } from './arbitraries'
import { stepSeries } from './filter'
import type { ReportEvent, Series } from './types'

const nextReport = (series: Series, base: ReportEvent, gap: number): ReportEvent => {
  const last = series.reports[series.reports.length - 1]
  return {
    ...base,
    facilityId: series.facilityId,
    commodityId: series.commodityId,
    period: (last === undefined ? 0 : last.period) + gap,
  }
}

describe('filter depends only on consumed', () => {
  // Feature: cyberstride, Property 5: Baseline and breach test depend only on consumed
  // **Validates: Requirements 4.4, 8.1, 8.2, 8.3**
  it('Property 5: reports differing only in received yield identical filter state', () => {
    fc.assert(
      fc.property(
        seriesArb(),
        configArb,
        validReportArb(),
        validReportArb(),
        fc.integer({ min: 1, max: 5 }),
        (series, config, base, other, gap) => {
          const a = nextReport(series, base, gap)
          const b: ReportEvent = { ...a, received: other.received }

          const stepA = stepSeries(series, a, config)
          const stepB = stepSeries(series, b, config)

          expect(stepB.series.breachRun).toBe(stepA.series.breachRun)
          expect(stepB.series.seriesClass).toBe(stepA.series.seriesClass)
          expect(stepB.series.baseline).toEqual(stepA.series.baseline)
          expect(stepB.signalEvents).toEqual(stepA.signalEvents)
        },
      ),
      { numRuns: 200 },
    )
  })

  // Feature: cyberstride, Property 5: Baseline and breach test depend only on consumed
  // **Validates: Requirements 4.4, 8.1, 8.2, 8.3**
  it('Property 5: a past-warm-up report with received > 0 and consumed within the threshold is a non-breach', () => {
    fc.assert(
      fc.property(
        seriesArb(),
        configArb,
        validReportArb(),
        fc.integer({ min: 1, max: 5 }),
        (series, config, base, gap) => {
          fc.pre(base.stockOnHand > 0 && base.received > 0)
          fc.pre(series.baseline !== null && series.nonCensoredCount >= config.warmupReports)
          const baseline = series.baseline
          if (baseline === null) return

          const threshold =
            baseline.mean + config.kSigma * Math.max(Math.sqrt(baseline.variance), config.minSd)
          const report = nextReport(series, { ...base, consumed: Math.min(base.consumed, threshold) }, gap)

          const step = stepSeries(series, report, config)
          expect(step.series.breachRun).toBe(0)
          expect(step.series.seriesClass).toBe('normal')
          expect(step.signalEvents).toEqual([])
        },
      ),
      { numRuns: 200 },
    )
  })
})
