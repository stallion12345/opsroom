import type { Baseline, Config, ReportEvent, Series } from './types'

export type ShiftEvent = {
  readonly period: number
}

export type SeriesStep = {
  readonly series: Series
  readonly signalEvents: ReadonlyArray<ShiftEvent>
}

export const emptySeries = (facilityId: string, commodityId: string): Series => ({
  facilityId,
  commodityId,
  reports: [],
  baseline: null,
  nonCensoredCount: 0,
  breachRun: 0,
  seriesClass: 'normal',
  lastShiftConfirmedAtReport: null,
})

const ewma = (baseline: Baseline | null, consumed: number, alpha: number): Baseline => {
  if (baseline === null) {
    return { mean: consumed, variance: 0 }
  }
  const delta = consumed - baseline.mean
  return {
    mean: baseline.mean + alpha * delta,
    variance: (1 - alpha) * (baseline.variance + alpha * delta * delta),
  }
}

/**
 * Control band around a baseline. `upper` is the breach threshold used by the filter.
 * `lower` is display only and is clamped at 0 because consumption cannot be negative.
 */
export const controlBand = (
  baseline: Baseline,
  config: Config,
): { readonly lower: number; readonly upper: number } => {
  const effectiveSd = Math.max(Math.sqrt(baseline.variance), config.minSd)
  return {
    lower: Math.max(0, baseline.mean - config.kSigma * effectiveSd),
    upper: baseline.mean + config.kSigma * effectiveSd,
  }
}

/**
 * Folds one already-validated, in-order report into a Series.
 * Pure: never mutates its inputs.
 */
export const stepSeries = (series: Series, report: ReportEvent, config: Config): SeriesStep => {
  const stored: ReportEvent = {
    facilityId: report.facilityId,
    commodityId: report.commodityId,
    period: report.period,
    stockOnHand: report.stockOnHand,
    consumed: report.consumed,
    received: report.received,
  }
  const reports = [...series.reports, stored]

  // Censored: filter bookkeeping untouched.
  if (report.stockOnHand === 0) {
    return { series: { ...series, reports }, signalEvents: [] }
  }

  const nonCensoredCount = series.nonCensoredCount + 1
  const { baseline, breachRun } = series

  // Warm-up, or no baseline yet: never a breach.
  if (series.nonCensoredCount < config.warmupReports || baseline === null) {
    return {
      series: {
        ...series,
        reports,
        baseline: ewma(baseline, report.consumed, config.alpha),
        nonCensoredCount,
        breachRun: 0,
        seriesClass: 'normal',
      },
      signalEvents: [],
    }
  }

  const isBreach = report.consumed > controlBand(baseline, config).upper

  if (!isBreach) {
    return {
      series: {
        ...series,
        reports,
        // Baseline stays frozen on the non-breach that ends a run.
        baseline: breachRun === 0 ? ewma(baseline, report.consumed, config.alpha) : baseline,
        nonCensoredCount,
        breachRun: 0,
        seriesClass: 'normal',
      },
      signalEvents: [],
    }
  }

  const newRun = breachRun + 1
  if (newRun < config.persistK) {
    return {
      series: {
        ...series,
        reports,
        nonCensoredCount,
        breachRun: newRun,
        seriesClass: 'transientSpike',
      },
      signalEvents: [],
    }
  }

  // Structural shift confirmed: run is the last newRun non-censored reports.
  const runReports = reports.filter((r) => r.stockOnHand !== 0).slice(-newRun)
  const runMean = runReports.reduce((sum, r) => sum + r.consumed, 0) / runReports.length
  return {
    series: {
      ...series,
      reports,
      baseline: { mean: runMean, variance: 0 },
      nonCensoredCount,
      breachRun: 0,
      seriesClass: 'structuralShift',
      lastShiftConfirmedAtReport: reports.length - 1,
    },
    signalEvents: [{ period: report.period }],
  }
}

/**
 * Rebuilds a Series from its stored reports with period <= `period`.
 * Pure: never mutates the input.
 */
export const replaySeriesAt = (series: Series, period: number, config: Config): Series =>
  series.reports
    .filter((r) => r.period <= period)
    .reduce(
      (acc, r) => stepSeries(acc, r, config).series,
      emptySeries(series.facilityId, series.commodityId),
    )

/** Forecast consumption per period; never below config.minConsumption. */
export const forecastConsumption = (series: Series, config: Config): number => {
  const { baseline, breachRun } = series
  if (baseline === null) {
    return config.minConsumption
  }
  if (breachRun < 1) {
    return Math.max(baseline.mean, config.minConsumption)
  }
  const runReports = series.reports.filter((r) => r.stockOnHand !== 0).slice(-breachRun)
  const runMean =
    runReports.length === 0
      ? 0
      : runReports.reduce((sum, r) => sum + r.consumed, 0) / runReports.length
  return Math.max(baseline.mean, runMean, config.minConsumption)
}

/** Latest stock divided by forecast consumption; null when there are no reports. */
export const periodsOfStock = (series: Series, config: Config): number | null => {
  const latest = series.reports[series.reports.length - 1]
  if (latest === undefined) {
    return null
  }
  if (latest.stockOnHand === 0) {
    return 0
  }
  return latest.stockOnHand / forecastConsumption(series, config)
}
