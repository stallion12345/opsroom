import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb, reportStreamArb, seriesArb, validReportArb } from './arbitraries'
import { emptySeries, stepSeries } from './filter'
import { emptyState, ingest } from './index'
import type { Baseline, Config, ReportEvent, Series } from './types'

// Floating point comparison for the EWMA formula uses `toBeCloseTo` (6 digits).
// "Unchanged" comparisons are bit-identical via `Object.is` on mean and variance.

const sameBaseline = (a: Baseline | null, b: Baseline | null): boolean =>
  a === null || b === null
    ? a === b
    : Object.is(a.mean, b.mean) && Object.is(a.variance, b.variance)

const expectUnchanged = (pre: Series, post: Series): void => {
  expect(sameBaseline(pre.baseline, post.baseline)).toBe(true)
}

/**
 * Checks the Baseline transition for one accepted (in-order, valid) report.
 * A report that confirms a structural shift (Property 11) resets the Baseline
 * to the run mean, so only that confirming report is excluded from the EWMA check.
 */
const expectBaselineTransition = (
  pre: Series,
  post: Series,
  report: ReportEvent,
  config: Config,
): void => {
  if (report.stockOnHand === 0) {
    // Censored: Baseline bit-identical.
    expectUnchanged(pre, post)
    return
  }
  const shiftConfirmed = post.lastShiftConfirmedAtReport === post.reports.length - 1
  if (shiftConfirmed) {
    // Excluded from the EWMA check; Property 11 owns the reset. Only the shape is checked.
    expect(post.baseline).not.toBeNull()
    expect(post.baseline?.variance).toBe(0)
    return
  }
  if (pre.breachRun >= 1) {
    // Breach run in progress (extended, or ended by a non-breach): Baseline frozen.
    expectUnchanged(pre, post)
    return
  }
  if (pre.baseline === null) {
    // First non-censored report.
    expect(post.baseline?.mean).toBe(report.consumed)
    expect(post.baseline?.variance).toBe(0)
    return
  }
  if (post.breachRun >= 1) {
    // Report started a breach run (not warm-up): Baseline frozen.
    expectUnchanged(pre, post)
    return
  }
  // Warm-up report, or past-warm-up non-breach with pre-report breachRun 0: EWMA.
  const delta = report.consumed - pre.baseline.mean
  const mean = pre.baseline.mean + config.alpha * delta
  const variance = (1 - config.alpha) * (pre.baseline.variance + config.alpha * delta * delta)
  expect(post.baseline?.mean).toBeCloseTo(mean, 6)
  expect(post.baseline?.variance).toBeCloseTo(variance, 6)
}

// A series (built with a config) plus a next in-order valid report for it.
const seriesStepArb: fc.Arbitrary<{ config: Config; series: Series; report: ReportEvent }> =
  configArb.chain((config) =>
    seriesArb(config).chain((series) =>
      fc
        .tuple(
          validReportArb({ facilityId: series.facilityId, commodityId: series.commodityId }),
          fc.integer({ min: 1, max: 5 }),
        )
        .map(([base, gap]) => {
          const last = series.reports[series.reports.length - 1]
          const report: ReportEvent = { ...base, period: (last?.period ?? 0) + gap }
          return { config, series, report }
        }),
    ),
  )

describe('Baseline update rule', () => {
  // Feature: cyberstride, Property 4: Baseline changes only on a non-censored, non-breach-run report
  // **Validates: Requirements 4.1, 4.2, 4.3, 7.3, 9.1, 12.1, 12.2, 12.3**
  it('Property 4 (stepSeries): Baseline changes only per the EWMA rule', () => {
    fc.assert(
      fc.property(seriesStepArb, ({ config, series, report }) => {
        const post = stepSeries(series, report, config).series
        expectBaselineTransition(series, post, report, config)
      }),
      { numRuns: 200 },
    )
  })

  // Feature: cyberstride, Property 4: Baseline changes only on a non-censored, non-breach-run report
  // **Validates: Requirements 4.1, 4.2, 4.3, 7.3, 9.1, 12.1, 12.2, 12.3**
  it('Property 4 (ingest): ignored reports leave the Baseline unchanged, accepted ones follow the rule', () => {
    fc.assert(
      fc.property(reportStreamArb, configArb, (stream, config) => {
        let state = emptyState()
        for (const report of stream) {
          const next = ingest(state, report, config)
          const facilityId = (report as { facilityId?: unknown }).facilityId
          const commodityId = (report as { commodityId?: unknown }).commodityId
          const key = `${String(facilityId)}\u0000${String(commodityId)}`
          const pre = state.series.get(key)
          const post = next.series.get(key)

          if (pre !== undefined) {
            expect(post).toBeDefined()
          }
          if (post !== undefined) {
            const preSeries = pre ?? emptySeries(post.facilityId, post.commodityId)
            if (post.reports.length === preSeries.reports.length) {
              // Ignored (invalid, duplicate, same-period, out-of-order): nothing changes.
              expectUnchanged(preSeries, post)
              expect(post.breachRun).toBe(preSeries.breachRun)
              expect(post.nonCensoredCount).toBe(preSeries.nonCensoredCount)
            } else {
              expect(post.reports.length).toBe(preSeries.reports.length + 1)
              expectBaselineTransition(preSeries, post, report, config)
            }
          }
          state = next
        }
      }),
      { numRuns: 200 },
    )
  })
})
