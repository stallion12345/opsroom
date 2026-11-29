import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb, seriesArb } from './arbitraries'
import { defaultConfig } from './config'
import { replaySeriesAt } from './filter'
import { signalsAt } from './index'
import { silentSignal, stockSignals } from './signals'
import type { Config, Series, Signal, State } from './types'

const keyOf = (r: { facilityId: string; commodityId: string }): string =>
  `${r.facilityId}\u0000${r.commodityId}`

const stateOf = (series: Series): State => ({
  series: new Map([[keyOf(series), series]]),
})

const norm = (xs: ReadonlyArray<Signal>): Signal[] =>
  [...xs].sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0))

// Checks every Reading_Period equal to one of the series' report periods (so the
// latest report at that reading is that report). Readings whose replayed class is
// not transientSpike are skipped; there is nothing to assert for them.
const check = (config: Config, series: Series): void => {
  for (const report of series.reports) {
    const period = report.period
    const replayed = replaySeriesAt(series, period, config)
    if (replayed.seriesClass !== 'transientSpike') continue

    const actual = signalsAt(stateOf(series), period, config).filter(
      (s) => s.facilityId === series.facilityId && s.commodityId === series.commodityId,
    )
    expect(actual.some((s) => s.kind === 'consumptionShift')).toBe(false)

    const silent = silentSignal(series, period, config)
    const explained = [
      ...stockSignals(series, period, config),
      ...(silent === null ? [] : [silent]),
    ]
    const actions = actual.filter((s) => s.tier === 'action')
    expect(norm(actions)).toEqual(norm(explained))
  }
}

// Feature: cyberstride, Property 10: transientSpike never raises an advisory-becomes-action escalation by itself
describe('Property 10: transientSpike raises no consumptionShift and no class-driven action signal', () => {
  it('holds for series built with the default config', () => {
    // **Validates: Requirements 11.6**
    fc.assert(
      fc.property(seriesArb(defaultConfig), (series) => {
        check(defaultConfig, series)
      }),
      { numRuns: 300 },
    )
  })

  it('holds for series built with arbitrary configs', () => {
    // **Validates: Requirements 11.6**
    fc.assert(
      fc.property(
        configArb.chain((config) => fc.tuple(fc.constant(config), seriesArb(config))),
        ([config, series]) => {
          check(config, series)
        },
      ),
      { numRuns: 300 },
    )
  })
})
