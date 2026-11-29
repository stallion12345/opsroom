import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb, reportStreamArb, seriesArb, validReportArb } from './arbitraries'
import { emptySeries, stepSeries } from './filter'
import { emptyState, ingest } from './index'
import type { ReportEvent, Series } from './types'

const expectBookkeepingUntouched = (before: Series, after: Series): void => {
  if (before.baseline === null) {
    expect(after.baseline).toBeNull()
  } else {
    expect(after.baseline).not.toBeNull()
    expect(Object.is(after.baseline!.mean, before.baseline.mean)).toBe(true)
    expect(Object.is(after.baseline!.variance, before.baseline.variance)).toBe(true)
  }
  expect(after.breachRun).toBe(before.breachRun)
  expect(after.nonCensoredCount).toBe(before.nonCensoredCount)
  expect(after.seriesClass).toBe(before.seriesClass)
  expect(after.lastShiftConfirmedAtReport).toBe(before.lastShiftConfirmedAtReport)
  expect(after.facilityId).toBe(before.facilityId)
  expect(after.commodityId).toBe(before.commodityId)
}

// Feature: cyberstride, Property 8: Censored reports leave the filter's bookkeeping untouched
describe('Property 8: Censored reports leave the filter bookkeeping untouched', () => {
  it('stepSeries with stockOnHand 0 only appends the report', () => {
    // **Validates: Requirements 9.1, 9.2, 9.3, 10.4**
    fc.assert(
      fc.property(
        seriesArb(),
        configArb,
        validReportArb(),
        fc.integer({ min: 1, max: 20 }),
        (series, config, base, gap) => {
          const last = series.reports[series.reports.length - 1]
          const report: ReportEvent = {
            ...base,
            facilityId: series.facilityId,
            commodityId: series.commodityId,
            period: (last?.period ?? 0) + gap,
            stockOnHand: 0,
          }

          const step = stepSeries(series, report, config)

          expectBookkeepingUntouched(series, step.series)
          expect(step.signalEvents).toEqual([])
          expect(step.series.reports.length).toBe(series.reports.length + 1)
          expect(step.series.reports.slice(0, series.reports.length)).toEqual(series.reports)
          expect(step.series.reports[series.reports.length]).toEqual(report)
        },
      ),
      { numRuns: 200 },
    )
  })

  it('ingest of a censored report leaves bookkeeping untouched across streams', () => {
    // **Validates: Requirements 9.1, 9.2, 9.3, 10.4**
    fc.assert(
      fc.property(reportStreamArb, (stream) => {
        let state = emptyState()
        for (const report of stream) {
          const key = `${report.facilityId}\u0000${report.commodityId}`
          const before = state.series.get(key)
          const next = ingest(state, report)
          const after = next.series.get(key)
          const accepted =
            after !== undefined && after.reports.length === (before?.reports.length ?? 0) + 1
          if (accepted && report.stockOnHand === 0) {
            const reference = before ?? emptySeries(report.facilityId, report.commodityId)
            expectBookkeepingUntouched(reference, after!)
            expect(after!.reports.slice(0, reference.reports.length)).toEqual(reference.reports)
          }
          state = next
        }
      }),
      { numRuns: 200 },
    )
  })
})
