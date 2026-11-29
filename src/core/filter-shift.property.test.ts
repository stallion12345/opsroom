import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb, lowStockShiftSeriesArb, seriesArb, validReportArb } from './arbitraries'
import { defaultConfig } from './config'
import { emptySeries, stepSeries } from './filter'
import type { Config, ReportEvent, Series } from './types'

// Replays `reports` from an empty series and checks every confirmed shift.
// Returns the number of shifts confirmed.
const checkShifts = (config: Config, source: Series, extras: ReadonlyArray<ReportEvent>): number => {
  let series = emptySeries(source.facilityId, source.commodityId)
  let lastPeriod = 0
  let shifts = 0

  const feed = (report: ReportEvent): void => {
    const step = stepSeries(series, report, config)
    series = step.series
    lastPeriod = report.period
    if (step.signalEvents.length === 0) return
    shifts += 1

    // Independent computation of the breach-run mean: the last persistK
    // non-censored reports (censored reports are skipped, not counted).
    const run = series.reports.filter((r) => r.stockOnHand !== 0).slice(-config.persistK)
    expect(run).toHaveLength(config.persistK)
    const expectedMean = run.reduce((sum, r) => sum + r.consumed, 0) / run.length

    expect(series.baseline).not.toBeNull()
    expect(series.baseline?.mean).toBeCloseTo(expectedMean, 6)
    expect(series.baseline?.variance).toBe(0)
    expect(series.breachRun).toBe(0)

    // The next accepted report at the new mean must not confirm another shift.
    const next = stepSeries(
      series,
      {
        facilityId: source.facilityId,
        commodityId: source.commodityId,
        period: lastPeriod + 1,
        stockOnHand: 1,
        consumed: series.baseline?.mean ?? 0,
        received: 0,
      },
      config,
    )
    expect(next.signalEvents).toHaveLength(0)
  }

  for (const r of source.reports) feed(r)
  extras.forEach((r, i) =>
    feed({
      ...r,
      facilityId: source.facilityId,
      commodityId: source.commodityId,
      period: lastPeriod + 1 + (i % 2),
    }),
  )
  return shifts
}

describe('Property 11: structural shift resets the baseline to the run mean', () => {
  // Feature: cyberstride, Property 11: Structural shift resets the baseline to the run's mean
  // **Validates: Requirements 13.1, 13.2, 13.3, 13.4**
  it('after any confirmed shift, baseline mean is the run mean, variance 0, breachRun 0; next report at the mean does not re-confirm', () => {
    let confirmations = 0
    fc.assert(
      fc.property(
        configArb.chain((config) =>
          fc.tuple(
            fc.constant(config),
            seriesArb(config),
            fc.array(validReportArb(), { minLength: 0, maxLength: 10 }),
          ),
        ),
        ([config, series, extras]) => {
          confirmations += checkShifts(config, series, extras)
        },
      ),
      { numRuns: 200 },
    )
    expect(confirmations).toBeGreaterThan(0)
  })

  // Feature: cyberstride, Property 11: Structural shift resets the baseline to the run's mean
  // **Validates: Requirements 13.1, 13.2, 13.3, 13.4**
  it('a guaranteed shift (low-stock shift series, default config) satisfies the same invariants', () => {
    let confirmations = 0
    fc.assert(
      fc.property(lowStockShiftSeriesArb(defaultConfig), (series) => {
        confirmations += checkShifts(defaultConfig, series, [])
      }),
      { numRuns: 100 },
    )
    expect(confirmations).toBeGreaterThanOrEqual(100)
  })
})
