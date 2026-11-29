import { defaultConfig } from './config'
import { emptySeries, stepSeries } from './filter'
import type { Config, ReportEvent, State } from './types'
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
