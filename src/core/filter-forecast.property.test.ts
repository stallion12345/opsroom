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
  } else if (series.breachRun === 0) {
    expect(result).toBe(Math.max(series.baseline.mean, config.minConsumption))
  } else {
    // Independent computation of the current-run mean from the last breachRun non-censored reports.
    const nonCensored = series.reports.filter((r) => r.stockOnHand !== 0)
    const run = nonCensored.slice(nonCensored.length - series.breachRun)
    let total = 0
    for (const r of run) total += r.consumed
    const runMean = total / series.breachRun
    expect(result).toBe(Math.max(series.baseline.mean, runMean, config.minConsumption))
  }

  // Pure: the Series is untouched.
  expect(series).toEqual(snapshot)
}

describe('Forecast consumption', () => {
  // Feature: cyberstride, Property 12: Forecast consumption is the floored maximum of baseline and run mean
  // **Validates: Requirements 14.1, 14.2, 14.3, 14.4**
  it('Property 12 (seriesArb): forecast is the floored max of baseline and run mean', () => {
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

  // Feature: cyberstride, Property 12: Forecast consumption is the floored maximum of baseline and run mean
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
})
