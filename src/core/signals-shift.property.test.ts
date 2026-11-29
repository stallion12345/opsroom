import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { lowStockShiftSeriesArb, configArb, reportStreamArb, seriesArb } from './arbitraries'
import { emptySeries, stepSeries } from './filter'
import { emptyState, ingest, signalsAt } from './index'
import type { Config, Series, State } from './types'

const TAIL = 4

const stateOf = (series: Series): State => ({
  series: new Map([[`${series.facilityId}\u0000${series.commodityId}`, series]]),
})

// Independently fold stepSeries over the accepted reports, recording confirmations.
const confirmationPeriods = (series: Series, config: Config): number[] => {
  let acc = emptySeries(series.facilityId, series.commodityId)
  const out: number[] = []
  for (const r of series.reports) {
    const step = stepSeries(acc, r, config)
    acc = step.series
    if (step.signalEvents.length > 0) out.push(r.period)
  }
  return out
}

// Checks the property for one series; returns the number of confirmations.
const checkSeries = (series: Series, config: Config): number => {
  const state = stateOf(series)
  const confirmed = confirmationPeriods(series, config)
  const periods = series.reports.map((r) => r.period)
  const last = periods.length > 0 ? periods[periods.length - 1] : 0
  const covered = new Set<number>()
  for (const c of confirmed) {
    const idx = periods.indexOf(c)
    const n = idx + 1 < periods.length ? periods[idx + 1] : c + TAIL + 1
    for (let p = c; p < n; p++) {
      if (p > last + TAIL) break
      covered.add(p)
      const shifts = signalsAt(state, p, config).filter((s) => s.kind === 'consumptionShift')
      expect(shifts).toHaveLength(1)
      expect(shifts[0].raisedPeriod).toBe(c)
      expect(shifts[0].facilityId).toBe(series.facilityId)
      expect(shifts[0].commodityId).toBe(series.commodityId)
    }
  }
  for (let p = 0; p <= last + TAIL; p++) {
    if (covered.has(p)) continue
    const shifts = signalsAt(state, p, config).filter((s) => s.kind === 'consumptionShift')
    expect(shifts).toHaveLength(0)
  }
  return confirmed.length
}

describe('Property 17: consumption shift', () => {
  it('is raised once per confirmed structural shift and stays active until the next report (series)', () => {
    // Feature: cyberstride, Property 17: Consumption shift is raised once per confirmed structural shift and stays active until the next report
    // **Validates: Requirements 19.1, 19.2, 19.3, 19.5**
    let confirmations = 0
    fc.assert(
      fc.property(
        configArb.chain((config) =>
          fc.tuple(
            fc.constant(config),
            fc.oneof(seriesArb(config), lowStockShiftSeriesArb(config)),
          ),
        ),
        ([config, series]) => {
          confirmations += checkSeries(series, config)
        },
      ),
      { numRuns: 200 },
    )
    expect(confirmations).toBeGreaterThan(0)
  })

  it('ignores invalid, duplicate and out-of-order reports (report streams)', () => {
    // Feature: cyberstride, Property 17: Consumption shift is raised once per confirmed structural shift and stays active until the next report
    // **Validates: Requirements 19.1, 19.2, 19.3, 19.5**
    fc.assert(
      fc.property(configArb, reportStreamArb, (config, stream) => {
        const state = stream.reduce((s, r) => ingest(s, r, config), emptyState())
        for (const series of state.series.values()) {
          checkSeries(series, config)
        }
        // Ignored reports must not change anything: re-ingesting the stream is a no-op.
        const again = stream.reduce((s, r) => ingest(s, r, config), state)
        const last = Math.max(0, ...[...state.series.values()].flatMap((s) => s.reports.map((r) => r.period)))
        for (let p = 0; p <= last + TAIL; p++) {
          expect(signalsAt(again, p, config)).toEqual(signalsAt(state, p, config))
        }
      }),
      { numRuns: 200 },
    )
  })

  it('exercises confirmed shifts with default-like low stock series across streams (non-vacuity)', () => {
    // Feature: cyberstride, Property 17: Consumption shift is raised once per confirmed structural shift and stays active until the next report
    // **Validates: Requirements 19.1, 19.5**
    let confirmations = 0
    fc.assert(
      fc.property(
        configArb.chain((config) =>
          fc.tuple(fc.constant(config), lowStockShiftSeriesArb(config)),
        ),
        ([config, series]) => {
          confirmations += checkSeries(series, config)
        },
      ),
      { numRuns: 100 },
    )
    expect(confirmations).toBeGreaterThan(0)
  })
})
