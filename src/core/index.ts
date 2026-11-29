import { defaultConfig } from './config'
import type { Config, ReportEvent, Series, State } from './types'
import { validateReport } from './validate'

export const emptyState = (): State => ({ series: new Map() })

const seriesKey = (facilityId: string, commodityId: string): string =>
  `${facilityId}\u0000${commodityId}`

export const ingest = (
  state: State,
  report: ReportEvent,
  config: Config = defaultConfig,
): State => {
  // Not used until the filter is wired in (task 3).
  void config
  try {
    if (!validateReport(report).ok) return state

    const key = seriesKey(report.facilityId, report.commodityId)
    const existing = state.series.get(key)
    if (existing !== undefined) {
      const last = existing.reports[existing.reports.length - 1]
      if (last !== undefined && report.period <= last.period) return state
    }

    const base: Series = existing ?? {
      facilityId: report.facilityId,
      commodityId: report.commodityId,
      reports: [],
      baseline: null,
      nonCensoredCount: 0,
      breachRun: 0,
      seriesClass: 'normal',
      lastShiftConfirmedAtReport: null,
    }

    const stored: ReportEvent = {
      facilityId: report.facilityId,
      commodityId: report.commodityId,
      period: report.period,
      stockOnHand: report.stockOnHand,
      consumed: report.consumed,
      received: report.received,
    }

    const next: Series = { ...base, reports: [...base.reports, stored] }
    const map = new Map(state.series)
    map.set(key, next)
    return { series: map }
  } catch {
    return state
  }
}
