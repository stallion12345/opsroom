import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb, reportStreamArb, seriesArb } from './arbitraries'
import { forecastConsumption } from './filter'
import { emptyState, ingest } from './index'
import type { Config, Series } from './types'

const checkForecast = (series: Series, config: Config): void => {
  const snapshot = structuredClone(series)
  const result = forecastConsumption(series, config)

  expect(Number.isFinite(result)).toBe(true)
  expect(result).toBeGreaterThanOrEqual(config.minConsumption)

  if (series.baseline === null) {
    expect(result).toBe(config.minConsumption)
  } else {
    // The forecast is the floored baseline mean for every breachRun.
    expect(result).toBe(Math.max(series.baseline.mean, config.minConsumption))
  }

  // Pure: the Series is untouched.
  expect(series).toEqual(snapshot)
}

describe('Forecast consumption', () => {
  // Feature: cyberstride, Property 12: Forecast consumption is the floored baseline mean
  // **Validates: Requirements 14.1, 14.2, 14.3, 14.4**
  it('Property 12 (seriesArb): forecast is the floored baseline mean', () => {
    fc.assert(
      fc.property(
        configArb.chain((config) => seriesArb(config).map((series) => ({ config, series }))),
        ({ config, series }) => {
          checkForecast(series, config)
        },
      ),
      { numRuns: 200 },
    )
  })

  // Feature: cyberstride, Property 12: Forecast consumption is the floored baseline mean
  // **Validates: Requirements 14.1, 14.2, 14.3, 14.4**
  it('Property 12 (ingest): forecast holds for every Series built by ingest', () => {
    fc.assert(
      fc.property(reportStreamArb, configArb, (stream, config) => {
        let state = emptyState()
        for (const report of stream) {
          state = ingest(state, report, config)
        }
        for (const series of state.series.values()) {
          checkForecast(series, config)
        }
      }),
      { numRuns: 200 },
    )
  })

  // Feature: cyberstride, Property 12: Forecast consumption is the floored baseline mean
  // **Validates: Requirements 14.1, 14.2, 14.3, 14.4**
  it('Property 12 (open run): changing consumed inside the open breach run leaves the forecast unchanged', () => {
    let openRunCases = 0
    fc.assert(
      fc.property(
        configArb.chain((config) => seriesArb(config).map((series) => ({ config, series }))),
        fc.array(fc.integer({ min: 1, max: 1000 }), { minLength: 5, maxLength: 5 }),
        ({ config, series }, bumps) => {
          fc.pre(series.breachRun >= 1)
          openRunCases += 1

          // Indices (into reports) of the last breachRun non-censored reports.
          const nonCensoredIdx: number[] = []
          series.reports.forEach((r, i) => {
            if (r.stockOnHand !== 0) nonCensoredIdx.push(i)
          })
          const runIdx = new Set(nonCensoredIdx.slice(nonCensoredIdx.length - series.breachRun))
          expect(runIdx.size).toBe(series.breachRun)

          let k = 0
          const mutated: Series = {
            ...series,
            reports: series.reports.map((r, i) =>
              runIdx.has(i) ? { ...r, consumed: r.consumed + bumps[k++ % bumps.length] } : { ...r },
            ),
          }
          expect(mutated.baseline).toEqual(series.baseline)
          expect(mutated.breachRun).toBe(series.breachRun)

          expect(forecastConsumption(mutated, config)).toBe(forecastConsumption(series, config))
        },
      ),
      { numRuns: 100 },
    )
    // Non-vacuity: cases with an open breach run occurred.
    expect(openRunCases).toBeGreaterThan(0)
  })
})
