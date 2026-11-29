import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb, reportStreamArb, seriesArb } from './arbitraries'
import { forecastConsumption, periodsOfStock, replaySeriesAt, stepSeries } from './filter'
import { emptyState, ingest } from './index'
import type { Config, ReportEvent, Series } from './types'

const checkPeriods = (series: Series, period: number, config: Config): void => {
  const replayed = replaySeriesAt(series, period, config)
  const pos = periodsOfStock(replayed, config)
  if (replayed.reports.length === 0) {
    expect(pos).toBeNull()
    return
  }
  expect(pos).not.toBeNull()
  const latest = replayed.reports[replayed.reports.length - 1]!
  if (latest.stockOnHand === 0) {
    expect(Object.is(pos, 0) || pos === 0).toBe(true)
    expect(pos).toBe(0)
  } else {
    expect(pos).toBe(latest.stockOnHand / forecastConsumption(replayed, config))
  }
  expect(Number.isFinite(pos!)).toBe(true)
  expect(pos!).toBeGreaterThanOrEqual(0)
}

// Feature: cyberstride, Property 13: Periods of stock is stock divided by forecast, never negative, monotone in stock
describe('Property 13: Periods of stock', () => {
  it('equals latest stock / forecast, is finite and >= 0, null iff no report (seriesArb)', () => {
    // **Validates: Requirements 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 22.6**
    fc.assert(
      fc.property(
        configArb.chain((config) =>
          fc.tuple(seriesArb(config), fc.constant(config), fc.integer({ min: -2, max: 140 })),
        ),
        ([series, config, period]) => {
          checkPeriods(series, period, config)
        },
      ),
      { numRuns: 200 },
    )
  })

  it('holds for Series produced by ingest over reportStreamArb', () => {
    // **Validates: Requirements 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 22.6**
    fc.assert(
      fc.property(
        reportStreamArb,
        configArb,
        fc.integer({ min: -2, max: 70 }),
        (stream, config, period) => {
          let state = emptyState()
          for (const report of stream) state = ingest(state, report, config)
          for (const series of state.series.values()) checkPeriods(series, period, config)
        },
      ),
      { numRuns: 200 },
    )
  })

  it('is monotone in latest stock (same history, stock s1 <= s2; s1 = 0 is included, giving 0)', () => {
    // **Validates: Requirements 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 22.6**
    fc.assert(
      fc.property(
        configArb.chain((config) =>
          fc.tuple(
            seriesArb(config),
            fc.constant(config),
            fc.integer({ min: 1, max: 5 }),
            fc.double({ min: 0, max: 500, noNaN: true, noDefaultInfinity: true }),
            fc.double({ min: 0, max: 500, noNaN: true, noDefaultInfinity: true }),
            fc.double({ min: 0, max: 500, noNaN: true, noDefaultInfinity: true }),
            fc.double({ min: 0, max: 50, noNaN: true, noDefaultInfinity: true }),
            fc.boolean(),
          ),
        ),
        ([prefix, config, gap, a, b, consumed, received, zeroLow]) => {
          const last = prefix.reports[prefix.reports.length - 1]
          const mk = (stockOnHand: number): ReportEvent => ({
            facilityId: prefix.facilityId,
            commodityId: prefix.commodityId,
            period: (last?.period ?? 0) + gap,
            stockOnHand,
            consumed,
            received,
          })
          const s1 = zeroLow ? 0 : Math.min(a, b)
          const s2 = Math.max(a, b)
          const lower = stepSeries(prefix, mk(s1), config).series
          const higher = stepSeries(prefix, mk(s2), config).series
          const pl = periodsOfStock(lower, config)!
          const ph = periodsOfStock(higher, config)!
          expect(ph).toBeGreaterThanOrEqual(pl)
        },
      ),
      { numRuns: 200 },
    )
  })
})
