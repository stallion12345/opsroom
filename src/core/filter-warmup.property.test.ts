import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb, reportStreamArb, seriesArb, validReportArb } from './arbitraries'
import { emptySeries, stepSeries } from './filter'
import { emptyState, ingest, signalsAt } from './index'
import { dataQualitySignal, silentSignal, stockSignals } from './signals'
import type { ReportEvent, Series, Signal, State } from './types'

const keyOf = (r: { facilityId: string; commodityId: string }): string =>
  `${r.facilityId}\u0000${r.commodityId}`

const stateOf = (series: Series): State => ({
  series: new Map([[keyOf(series), series]]),
})

// A Series still in warm-up (nonCensoredCount < warmupReports), derived from a
// seriesArb Series by cutting its report list at a warm-up-safe prefix.
const warmupCase = fc
  .tuple(configArb, fc.nat({ max: 1000 }))
  .chain(([config, cut]) =>
    fc.tuple(
      fc.constant(config),
      seriesArb(config),
      fc.constant(cut),
      fc.integer({ min: 1, max: 5 }),
      validReportArb(),
    ),
  )
  .map(([config, full, cut, gap, base]) => {
    let series = emptySeries(full.facilityId, full.commodityId)
    const prefixes: Series[] = [series]
    for (const r of full.reports) {
      const next = stepSeries(series, r, config).series
      if (next.nonCensoredCount >= config.warmupReports) break
      series = next
      prefixes.push(series)
    }
    const chosen = prefixes[cut % prefixes.length]!
    const last = chosen.reports[chosen.reports.length - 1]
    const report: ReportEvent = {
      ...base,
      facilityId: chosen.facilityId,
      commodityId: chosen.commodityId,
      period: (last?.period ?? 0) + gap,
    }
    return { config, series: chosen, report }
  })

const forSeries = (signals: ReadonlyArray<Signal>, s: Series): Signal[] =>
  signals.filter((x) => x.facilityId === s.facilityId && x.commodityId === s.commodityId)

// Feature: cyberstride, Property 6: Warm-up suppresses breach and consumptionShift, not other signals
describe('Property 6: Warm-up suppresses breach and consumptionShift, not other signals', () => {
  it('a warm-up report never breaches, confirms a shift or raises consumptionShift', () => {
    // **Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 19.4**
    fc.assert(
      fc.property(warmupCase, ({ config, series, report }) => {
        fc.pre(series.nonCensoredCount < config.warmupReports)
        const step = stepSeries(series, report, config)
        expect(step.series.breachRun).toBe(0)
        expect(step.signalEvents).toEqual([])
        expect(step.series.lastShiftConfirmedAtReport).toBe(series.lastShiftConfirmedAtReport)

        // Censored reports leave the warm-up counter unchanged; others advance it by one.
        expect(step.series.nonCensoredCount).toBe(
          series.nonCensoredCount + (report.stockOnHand === 0 ? 0 : 1),
        )

        const after = ingest(stateOf(series), report, config)
        const updated = after.series.get(keyOf(series))!
        expect(updated.reports.length).toBe(series.reports.length + 1)
        expect(updated.breachRun).toBe(0)
        const signals = forSeries(signalsAt(after, report.period, config), updated)
        expect(signals.some((s) => s.kind === 'consumptionShift')).toBe(false)
      }),
      { numRuns: 300 },
    )
  })

  it('stock, silent and dataQuality signals are still evaluated during warm-up', () => {
    // **Validates: Requirements 6.1, 6.5, 19.4**
    fc.assert(
      fc.property(warmupCase, fc.nat({ max: 10 }), ({ config, series, report }, extra) => {
        fc.pre(series.nonCensoredCount < config.warmupReports)
        const after = ingest(stateOf(series), report, config)
        const updated = after.series.get(keyOf(series))!

        const actual = forSeries(signalsAt(after, report.period, config), updated).filter(
          (s) => s.kind === 'stockout' || s.kind === 'stockoutRisk' || s.kind === 'dataQuality',
        )
        const dq = dataQualitySignal(updated, report.period, config)
        const expected = [
          ...stockSignals(updated, report.period, config),
          ...(dq === null ? [] : [dq]),
        ]
        const norm = (xs: ReadonlyArray<Signal>): Signal[] =>
          [...xs].sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0))
        expect(norm(actual)).toEqual(norm(expected))

        // Silent is evaluated at a later Reading_Period.
        const later = report.period + config.silencePeriods + extra
        const silent = silentSignal(updated, later, config)
        expect(silent).not.toBeNull()
        const laterSignals = forSeries(signalsAt(after, later, config), updated)
        expect(laterSignals.filter((s) => s.kind === 'silent')).toEqual([silent])
        expect(laterSignals.some((s) => s.kind === 'consumptionShift')).toBe(false)
      }),
      { numRuns: 300 },
    )
  })

  it('invalid, duplicate and out-of-order reports never advance warm-up', () => {
    // **Validates: Requirements 6.2, 6.3, 6.4, 19.4**
    fc.assert(
      fc.property(reportStreamArb, configArb, (stream, config) => {
        let state = emptyState()
        for (const report of stream) {
          const key = (() => {
            try {
              return keyOf(report)
            } catch {
              return ''
            }
          })()
          const before = state.series.get(key)
          const next = ingest(state, report, config)
          const after = next.series.get(key)
          const beforeCount = before?.nonCensoredCount ?? 0

          if (next === state) {
            // Rejected: nothing moves.
            expect(after).toBe(before)
          } else {
            expect(after).toBeDefined()
            const delta = after!.nonCensoredCount - beforeCount
            expect(delta).toBe(report.stockOnHand === 0 ? 0 : 1)
            if (beforeCount < config.warmupReports) {
              expect(after!.breachRun).toBe(0)
              expect(after!.lastShiftConfirmedAtReport).toBe(
                before?.lastShiftConfirmedAtReport ?? null,
              )
            }
          }
          state = next
        }

        for (const s of state.series.values()) {
          // Counter equals the number of accepted non-censored reports only.
          expect(s.nonCensoredCount).toBe(s.reports.filter((r) => r.stockOnHand !== 0).length)
          if (s.nonCensoredCount < config.warmupReports) {
            expect(s.breachRun).toBe(0)
            expect(s.lastShiftConfirmedAtReport).toBeNull()
            const lastPeriod = s.reports[s.reports.length - 1]!.period
            expect(
              forSeries(signalsAt(state, lastPeriod, config), s).some(
                (x) => x.kind === 'consumptionShift',
              ),
            ).toBe(false)
          }
        }
      }),
      { numRuns: 200 },
    )
  })
})
