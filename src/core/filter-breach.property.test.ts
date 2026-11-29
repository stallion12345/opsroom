import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb, seriesArb, validReportArb } from './arbitraries'
import { stepSeries } from './filter'
import type { Series } from './types'

const nextReportFor = (series: Series, base: ReturnType<typeof validReportArb> extends fc.Arbitrary<infer T> ? T : never, gap: number) => ({
  ...base,
  facilityId: series.facilityId,
  commodityId: series.commodityId,
  period: (series.reports[series.reports.length - 1]?.period ?? 0) + gap,
})

describe('Property 7: breach classification against the prior baseline', () => {
  // Feature: cyberstride, Property 7: Breach is `consumed` above the floored band, tested against the prior baseline
  // **Validates: Requirements 5.1, 5.2, 5.3, 5.4, 7.1, 7.2, 7.4, 7.5, 7.6**
  it('a report is a Breach iff consumed > prior mean + kSigma * max(sd, minSd); censored reports leave breachRun unchanged', () => {
    fc.assert(
      fc.property(
        seriesArb(),
        configArb,
        validReportArb(),
        fc.integer({ min: 1, max: 5 }),
        (series, config, base, gap) => {
          const report = nextReportFor(series, base, gap)
          const step = stepSeries(series, report, config)
          const observedBreach =
            step.series.breachRun === series.breachRun + 1 || step.signalEvents.length > 0

          if (report.stockOnHand === 0) {
            expect(step.series.breachRun).toBe(series.breachRun)
            expect(step.signalEvents).toHaveLength(0)
            expect(step.series.baseline).toEqual(series.baseline)
            return
          }

          const pastWarmup =
            series.baseline !== null && series.nonCensoredCount >= config.warmupReports
          if (!pastWarmup || series.baseline === null) {
            expect(observedBreach).toBe(false)
            return
          }

          const sd = Math.max(Math.sqrt(series.baseline.variance), config.minSd)
          const expected = report.consumed > series.baseline.mean + config.kSigma * sd
          expect(observedBreach).toBe(expected)
        },
      ),
      { numRuns: 200 },
    )
  })

  // Feature: cyberstride, Property 7: Breach is `consumed` above the floored band, tested against the prior baseline
  // **Validates: Requirements 7.4, 7.5, 7.6**
  it('zero-variance baseline below mean + kSigma * minSd is never a Breach and the stored baseline is not floored', () => {
    fc.assert(
      fc.property(
        seriesArb(),
        configArb,
        validReportArb(),
        fc.integer({ min: 1, max: 5 }),
        fc.double({ min: 0, max: 500, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }),
        (series0, config, base, gap, mean, fraction) => {
          const threshold = mean + config.kSigma * config.minSd
          const consumed = threshold * fraction
          fc.pre(threshold > 0 && consumed < threshold && base.stockOnHand > 0)

          const series: Series = {
            ...series0,
            baseline: { mean, variance: 0 },
            nonCensoredCount: Math.max(series0.nonCensoredCount, config.warmupReports),
          }
          const snapshot = structuredClone(series.baseline)
          const report = nextReportFor(series, { ...base, consumed }, gap)
          const step = stepSeries(series, report, config)

          expect(step.signalEvents).toHaveLength(0)
          expect(step.series.breachRun).toBe(0)
          // Input baseline untouched, and no minSd floor written into the result.
          expect(series.baseline).toEqual(snapshot)
          const resultBaseline = step.series.baseline
          expect(resultBaseline).not.toBeNull()
          if (series.breachRun === 0 && resultBaseline !== null) {
            const delta = consumed - mean
            expect(resultBaseline.variance).toBeCloseTo((1 - config.alpha) * (config.alpha * delta * delta), 6)
          } else {
            expect(resultBaseline).toEqual(snapshot)
          }
        },
      ),
      { numRuns: 200 },
    )
  })
})
