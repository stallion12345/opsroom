import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  configArb,
  lowStockShiftSeriesArb,
  reportStreamArb,
  seriesArb,
} from './arbitraries'
import { defaultConfig } from './config'
import { emptySeries, forecastConsumption, periodsOfStock, stepSeries } from './filter'
import { emptyState, ingest, signalsAt } from './index'
import type { Config, ReportEvent, Series, Signal, State } from './types'

const stateOf = (series: Series): State => ({
  series: new Map([[`${series.facilityId}\u0000${series.commodityId}`, series]]),
})

const stockKinds = (signals: ReadonlyArray<Signal>, series: Series): Signal[] =>
  signals.filter(
    (s) =>
      (s.kind === 'stockout' || s.kind === 'stockoutRisk') &&
      s.facilityId === series.facilityId &&
      s.commodityId === series.commodityId,
  )

const fold = (series: Series, reports: ReadonlyArray<ReportEvent>, config: Config): Series =>
  reports.reduce(
    (acc, r) => stepSeries(acc, r, config).series,
    emptySeries(series.facilityId, series.commodityId),
  )

type Expected =
  | { kind: 'none' }
  | { kind: 'stockout'; raisedPeriod: number }
  | { kind: 'stockoutRisk'; raisedPeriod: number; periodsOfStock: number }

// Independent model: stock-only backward scan for stockout; filter replay for risk.
const expectedStock = (series: Series, period: number, config: Config): Expected => {
  const reports = series.reports.filter((r) => r.period <= period)
  if (reports.length === 0) return { kind: 'none' }
  const last = reports.length - 1
  if (reports[last].stockOnHand === 0) {
    let i = last
    while (i > 0 && reports[i - 1].stockOnHand === 0) i--
    return { kind: 'stockout', raisedPeriod: reports[i].period }
  }
  const pos: Array<number | null> = []
  let acc = emptySeries(series.facilityId, series.commodityId)
  for (const r of reports) {
    acc = stepSeries(acc, r, config).series
    pos.push(periodsOfStock(acc, config))
  }
  const risky = (i: number): boolean => {
    const p = pos[i]
    return reports[i].stockOnHand > 0 && p !== null && p < config.leadTimePeriods
  }
  if (!risky(last)) return { kind: 'none' }
  let i = last
  while (i > 0 && risky(i - 1)) i--
  return {
    kind: 'stockoutRisk',
    raisedPeriod: reports[i].period,
    periodsOfStock: pos[last] as number,
  }
}

const checkAgainstModel = (series: Series, period: number, config: Config): void => {
  const got = stockKinds(signalsAt(stateOf(series), period, config), series)
  const exp = expectedStock(series, period, config)
  if (exp.kind === 'none') {
    expect(got).toEqual([])
    return
  }
  expect(got).toHaveLength(1)
  expect(got[0].kind).toBe(exp.kind)
  expect(got[0].raisedPeriod).toBe(exp.raisedPeriod)
  if (exp.kind === 'stockout') {
    expect(got[0].periodsOfStock).toBe(0)
  } else {
    expect(got[0].periodsOfStock).toBe(exp.periodsOfStock)
  }
}

const lastPeriod = (s: Series): number =>
  s.reports.length === 0 ? 0 : s.reports[s.reports.length - 1].period

describe('signals-stock properties', () => {
  // Feature: cyberstride, Property 15: Stockout and stockout-risk are raised from the latest report and are mutually exclusive
  it('matches the independent model for any series and Reading_Period (Validates: Requirements 17.1-17.4, 17.6)', () => {
    fc.assert(
      fc.property(
        configArb.chain((config) =>
          fc.tuple(fc.constant(config), seriesArb(config), fc.integer({ min: 0, max: 200 })),
        ),
        ([config, series, period]) => {
          checkAgainstModel(series, period, config)
          const kinds = stockKinds(signalsAt(stateOf(series), period, config), series)
          expect(kinds.length).toBeLessThanOrEqual(1)
        },
      ),
      { numRuns: 300 },
    )
  })

  // Feature: cyberstride, Property 15: Stockout and stockout-risk are raised from the latest report and are mutually exclusive
  it('stale latest report still drives the signals (Validates: Requirements 17.5)', () => {
    fc.assert(
      fc.property(
        configArb.chain((config) =>
          fc.tuple(fc.constant(config), seriesArb(config), fc.integer({ min: 0, max: 500 })),
        ),
        ([config, series, extra]) => {
          const period = lastPeriod(series) + extra
          checkAgainstModel(series, period, config)
          // Same stock signals as at the latest report itself.
          const atLast = stockKinds(signalsAt(stateOf(series), lastPeriod(series), config), series)
          const stale = stockKinds(signalsAt(stateOf(series), period, config), series)
          expect(stale).toEqual(atLast)
        },
      ),
      { numRuns: 200 },
    )
  })

  // Feature: cyberstride, Property 15: Stockout and stockout-risk are raised from the latest report and are mutually exclusive
  it('holds for series built by ingesting arbitrary report streams (Validates: Requirements 17.1-17.6)', () => {
    fc.assert(
      fc.property(
        configArb,
        reportStreamArb,
        fc.integer({ min: 0, max: 120 }),
        (config, stream, period) => {
          const state = stream.reduce((s, r) => ingest(s, r, config), emptyState())
          for (const series of state.series.values()) {
            checkAgainstModel(series, period, config)
          }
          const all = signalsAt(state, period, config)
          for (const series of state.series.values()) {
            expect(stockKinds(all, series).length).toBeLessThanOrEqual(1)
          }
        },
      ),
      { numRuns: 200 },
    )
  })

  // Feature: cyberstride, Property 15: Stockout and stockout-risk are raised from the latest report and are mutually exclusive
  it('raisedPeriod follows the filter replay, not the current forecast, when the baseline shifts (Validates: Requirements 17.3, 17.4)', () => {
    let riskCases = 0
    let differing = 0
    fc.assert(
      fc.property(lowStockShiftSeriesArb(defaultConfig), (series) => {
        const config = defaultConfig
        const period = lastPeriod(series)
        const exp = expectedStock(series, period, config)
        const got = stockKinds(signalsAt(stateOf(series), period, config), series)
        if (exp.kind === 'none') {
          expect(got).toEqual([])
          return
        }
        expect(got).toHaveLength(1)
        expect(got[0].kind).toBe(exp.kind)
        expect(got[0].raisedPeriod).toBe(exp.raisedPeriod)
        if (exp.kind !== 'stockoutRisk') return

        // Naive scan: stock-only, using the CURRENT forecast for every report.
        const full = fold(series, series.reports, config)
        const forecast = forecastConsumption(full, config)
        const reports = series.reports
        const naiveRisky = (i: number): boolean =>
          reports[i].stockOnHand > 0 && reports[i].stockOnHand / forecast < config.leadTimePeriods
        let i = reports.length - 1
        while (i > 0 && naiveRisky(i - 1)) i--
        riskCases++
        if (reports[i].period !== exp.raisedPeriod) differing++
      }),
      { numRuns: 200 },
    )
    expect(riskCases).toBeGreaterThan(0)
    expect(differing).toBeGreaterThan(0)
  })

  // Feature: cyberstride, Property 15: Stockout and stockout-risk are raised from the latest report and are mutually exclusive
  it('more stock never makes urgency worse (Validates: Requirements 22.6)', () => {
    fc.assert(
      fc.property(
        configArb.chain((config) =>
          fc.tuple(
            fc.constant(config),
            seriesArb(config),
            fc.oneof(fc.integer({ min: 1, max: 500 }), fc.double({ min: 0.001, max: 500, noNaN: true, noDefaultInfinity: true })),
          ),
        ),
        ([config, series, delta]) => {
          fc.pre(series.reports.length > 0)
          const reports = series.reports
          const last = reports[reports.length - 1]
          const lowReports = reports
          const highReports = [
            ...reports.slice(0, -1),
            { ...last, stockOnHand: last.stockOnHand + delta },
          ]
          const low = fold(series, lowReports, config)
          const high = fold(series, highReports, config)
          const period = last.period
          const lowSig = stockKinds(signalsAt(stateOf(low), period, config), low)
          const highSig = stockKinds(signalsAt(stateOf(high), period, config), high)
          const rank = (s: ReadonlyArray<Signal>): number =>
            s.length === 0 ? 0 : s[0].kind === 'stockoutRisk' ? 1 : 2
          expect(rank(highSig)).toBeLessThanOrEqual(rank(lowSig))
          if (
            lowSig.length === 1 &&
            highSig.length === 1 &&
            lowSig[0].kind === 'stockoutRisk' &&
            highSig[0].kind === 'stockoutRisk'
          ) {
            expect(highSig[0].periodsOfStock as number).toBeGreaterThanOrEqual(
              lowSig[0].periodsOfStock as number,
            )
          }
        },
      ),
      { numRuns: 300 },
    )
  })
})
