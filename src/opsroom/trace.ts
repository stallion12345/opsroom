import { defaultConfig } from '../core/config'
import { controlBand, emptySeries, stepSeries } from '../core/filter'
import type { Series, SeriesClass } from '../core/types'

export type TracePoint = {
  readonly period: number
  readonly consumed: number
  readonly stockOnHand: number
  readonly censored: boolean
  readonly band: { readonly lower: number; readonly upper: number } | null
  readonly classAfter: SeriesClass
}

export type Trace = {
  readonly points: ReadonlyArray<TracePoint>
  readonly series: Series
}

/**
 * One pass over the reports of `source` with period <= `period`.
 * The band is the one in force before each report. Pure: never mutates its inputs.
 */
export const seriesTrace = (
  source: Series | undefined,
  facilityId: string,
  commodityId: string,
  period: number,
): Trace => {
  let current = emptySeries(facilityId, commodityId)
  if (source === undefined) {
    return { points: [], series: current }
  }
  const points: TracePoint[] = []
  for (const report of source.reports) {
    if (report.period > period) {
      continue
    }
    const band =
      current.baseline !== null && current.nonCensoredCount >= defaultConfig.warmupReports
        ? controlBand(current.baseline, defaultConfig)
        : null
    const next = stepSeries(current, report, defaultConfig).series
    points.push({
      period: report.period,
      consumed: report.consumed,
      stockOnHand: report.stockOnHand,
      censored: report.stockOnHand === 0,
      band,
      classAfter: next.seriesClass,
    })
    current = next
  }
  return { points, series: current }
}
