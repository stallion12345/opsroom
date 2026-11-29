import { defaultConfig } from './config'
import { emptySeries, stepSeries } from './filter'
import {
  consumptionShiftSignal,
  dataQualitySignal,
  orderByUrgency,
  silentSignal,
  stockSignals,
} from './signals'
import type { Config, ReportEvent, Signal, State } from './types'
import { validateReport } from './validate'

export const emptyState = (): State => ({ series: new Map() })

const seriesKey = (facilityId: string, commodityId: string): string =>
  `${facilityId}\u0000${commodityId}`

export const ingest = (
  state: State,
  report: ReportEvent,
  config: Config = defaultConfig,
): State => {
  try {
    if (!validateReport(report).ok) return state

    const key = seriesKey(report.facilityId, report.commodityId)
    const existing = state.series.get(key)
    if (existing !== undefined) {
      const last = existing.reports[existing.reports.length - 1]
      if (last !== undefined && report.period <= last.period) return state
    }

    const next = stepSeries(
      existing ?? emptySeries(report.facilityId, report.commodityId),
      report,
      config,
    ).series
    const map = new Map(state.series)
    map.set(key, next)
    return { series: map }
  } catch {
    return state
  }
}

export const signalsAt = (
  state: State,
  period: number,
  config: Config = defaultConfig,
): ReadonlyArray<Signal> => {
  try {
    if (
      typeof period !== 'number' ||
      !Number.isInteger(period) ||
      period < 0 ||
      period > Number.MAX_SAFE_INTEGER
    ) {
      return []
    }

    const all: Signal[] = []
    for (const series of state.series.values()) {
      if (!series.reports.some((r) => r.period <= period)) continue
      all.push(...stockSignals(series, period, config))
      for (const s of [
        silentSignal(series, period, config),
        consumptionShiftSignal(series, period, config),
        dataQualitySignal(series, period, config),
      ]) {
        if (s !== null) all.push(s)
      }
    }
    return orderByUrgency(all)
  } catch {
    return []
  }
}
