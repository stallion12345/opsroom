import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb, reportStreamArb, seriesArb, stateArb } from './arbitraries'
import { emptyState, ingest, signalsAt } from './index'
import type { Config, Series, Signal, State } from './types'

const NUM_RUNS = 100
const EXTRA = 3

const seriesKey = (s: Series): string => `${s.facilityId}\u0000${s.commodityId}`

const stateOfSeries = (series: Series): State => ({
  series: new Map([[seriesKey(series), series]]),
})

const forSeries = (signals: ReadonlyArray<Signal>, s: Series): ReadonlyArray<Signal> =>
  signals.filter((x) => x.facilityId === s.facilityId && x.commodityId === s.commodityId)

const silentOf = (signals: ReadonlyArray<Signal>, s: Series): ReadonlyArray<Signal> =>
  forSeries(signals, s).filter((x) => x.kind === 'silent')

const lastPeriod = (s: Series): number =>
  s.reports.length === 0 ? 0 : s.reports[s.reports.length - 1].period

// Pointwise check (R18.1-R18.6, R21.2) plus per-stretch stability and stretch structure
// (R21.2-R21.4) for every Series in the state.
const checkState = (state: State, config: Config): void => {
  for (const series of state.series.values()) {
    const periods = series.reports.map((r) => r.period)
    const sil = config.silencePeriods
    const end = lastPeriod(series) + sil + EXTRA

    const firstSignalForRaised = new Map<number, Signal>()
    const sweep: Array<{ rp: number; silent: Signal | null }> = []

    for (let rp = 0; rp <= end; rp++) {
      const all = signalsAt(state, rp, config)
      const mine = forSeries(all, series)
      const silent = silentOf(all, series)
      const latest = periods.filter((p) => p <= rp).pop()

      if (latest === undefined) {
        // No report at or before the Reading_Period: no Signals of any kind.
        expect(mine).toEqual([])
        sweep.push({ rp, silent: null })
        continue
      }

      if (rp - latest >= sil) {
        expect(silent).toHaveLength(1)
        const sig = silent[0]
        expect(sig.raisedPeriod).toBe(latest + sil)
        expect(sig.tier).toBe('action')
        expect(sig.periodsOfStock).toBeNull()
        // Same Signal at every Reading_Period of the stretch.
        const first = firstSignalForRaised.get(sig.raisedPeriod)
        if (first === undefined) firstSignalForRaised.set(sig.raisedPeriod, sig)
        else expect(sig).toEqual(first)
        sweep.push({ rp, silent: sig })
      } else {
        expect(silent).toHaveLength(0)
        sweep.push({ rp, silent: null })
      }
    }

    // Stretch structure: one distinct raisedPeriod per gap long enough to go silent.
    const expectedRaised: number[] = []
    for (let i = 0; i < periods.length; i++) {
      const p = periods[i]
      const next = i + 1 < periods.length ? periods[i + 1] : Number.POSITIVE_INFINITY
      // Silent is observable at some Reading_Period before the next report.
      if (next - 1 - p >= sil) expectedRaised.push(p + sil)
    }
    const seen: number[] = []
    for (const { silent } of sweep) {
      if (silent !== null && !seen.includes(silent.raisedPeriod)) seen.push(silent.raisedPeriod)
    }
    expect(seen).toEqual(expectedRaised)

    // Each stretch is contiguous and ends exactly when the next report arrives.
    for (let i = 0; i < periods.length; i++) {
      const p = periods[i]
      const next = i + 1 < periods.length ? periods[i + 1] : Number.POSITIVE_INFINITY
      const raised = p + sil
      const rps = sweep.filter((x) => x.silent !== null && x.silent.raisedPeriod === raised)
        .map((x) => x.rp)
      if (rps.length === 0) {
        expect(next - 1 - p).toBeLessThan(sil)
        continue
      }
      expect(rps[0]).toBe(raised)
      const stop = Math.min(next - 1, end)
      expect(rps).toEqual(Array.from({ length: stop - raised + 1 }, (_, k) => raised + k))
      // A new report ends the stretch (R21.3).
      if (next <= end) {
        const at = sweep[next].silent
        expect(at === null || at.raisedPeriod !== raised).toBe(true)
      }
    }
  }
}

describe('signals: silent facility', () => {
  // Feature: cyberstride, Property 16: Silence is raised exactly once per stretch with a stable raisedPeriod
  // **Validates: Requirements 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 21.2, 21.3, 21.4**
  it('Property 16: silent is raised once per stretch with a stable raisedPeriod (ingested states)', () => {
    fc.assert(
      fc.property(stateArb, configArb, (state, config) => {
        checkState(state, config)
      }),
      { numRuns: NUM_RUNS },
    )
  })

  // Feature: cyberstride, Property 16: Silence is raised exactly once per stretch with a stable raisedPeriod
  // **Validates: Requirements 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 21.2, 21.3, 21.4**
  it('Property 16: silent is raised once per stretch with a stable raisedPeriod (generated series)', () => {
    fc.assert(
      fc.property(seriesArb(), configArb, (series, config) => {
        checkState(stateOfSeries(series), config)
      }),
      { numRuns: NUM_RUNS },
    )
  })

  // Feature: cyberstride, Property 16: Silence is raised exactly once per stretch with a stable raisedPeriod
  // **Validates: Requirements 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 21.2, 21.3, 21.4**
  it('Property 16: holds for states built by ingesting raw report streams under the same config', () => {
    fc.assert(
      fc.property(reportStreamArb, configArb, (stream, config) => {
        const state = stream.reduce((s, r) => ingest(s, r, config), emptyState())
        checkState(state, config)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})
