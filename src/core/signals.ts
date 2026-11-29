import { emptySeries, periodsOfStock, replaySeriesAt, stepSeries } from './filter'
import type { Config, Series, Signal } from './types'

/**
 * Stock-based signals (stockout, stockoutRisk) for a series as of a Reading_Period.
 * Considers only reports with period <= readingPeriod. Returns [] or one Signal.
 * Pure: never mutates its inputs.
 */
export const stockSignals = (
  series: Series,
  readingPeriod: number,
  config: Config,
): ReadonlyArray<Signal> => {
  const reports = series.reports.filter((r) => r.period <= readingPeriod)
  const latest = reports[reports.length - 1]
  if (latest === undefined) {
    return []
  }

  if (latest.stockOnHand === 0) {
    let start = reports.length - 1
    while (start > 0 && reports[start - 1].stockOnHand === 0) {
      start -= 1
    }
    return [
      {
        facilityId: series.facilityId,
        commodityId: series.commodityId,
        kind: 'stockout',
        tier: 'action',
        periodsOfStock: 0,
        raisedPeriod: reports[start].period,
      },
    ]
  }

  // Replay the filter to get Periods_Of_Stock as of each report.
  let acc = emptySeries(series.facilityId, series.commodityId)
  const pos: Array<number | null> = []
  for (const r of reports) {
    acc = stepSeries(acc, r, config).series
    pos.push(periodsOfStock(acc, config))
  }

  const latestPos = pos[pos.length - 1]
  if (latestPos === null || latestPos >= config.leadTimePeriods) {
    return []
  }

  const atRisk = (i: number): boolean => {
    const p = pos[i]
    return reports[i].stockOnHand > 0 && p !== null && p < config.leadTimePeriods
  }
  let start = reports.length - 1
  while (start > 0 && atRisk(start - 1)) {
    start -= 1
  }
  return [
    {
      facilityId: series.facilityId,
      commodityId: series.commodityId,
      kind: 'stockoutRisk',
      tier: 'action',
      periodsOfStock: latestPos,
      raisedPeriod: reports[start].period,
    },
  ]
}

/**
 * Silent-facility signal for a series as of a Reading_Period.
 * Considers only reports with period <= readingPeriod. Returns null when there are
 * no such reports or the gap since the latest report is below silencePeriods.
 * raisedPeriod is fixed at latest.period + silencePeriods. Pure.
 */
export const silentSignal = (
  series: Series,
  readingPeriod: number,
  config: Config,
): Signal | null => {
  const reports = series.reports.filter((r) => r.period <= readingPeriod)
  const latest = reports[reports.length - 1]
  if (latest === undefined) {
    return null
  }
  if (readingPeriod - latest.period < config.silencePeriods) {
    return null
  }
  return {
    facilityId: series.facilityId,
    commodityId: series.commodityId,
    kind: 'silent',
    tier: 'action',
    periodsOfStock: null,
    raisedPeriod: latest.period + config.silencePeriods,
  }
}

/**
 * Consumption-shift advisory for a series as of a Reading_Period.
 * Active exactly when the latest replayed report is the one that confirmed a structural
 * shift: it stays active until the Series' next accepted report, however many periods away.
 * A transientSpike never raises it (no shift is confirmed below persistK), and warm-up never
 * confirms a shift, so no special case is needed. Pure.
 */
export const consumptionShiftSignal = (
  series: Series,
  readingPeriod: number,
  config: Config,
): Signal | null => {
  const replayed = replaySeriesAt(series, readingPeriod, config)
  const latest = replayed.reports[replayed.reports.length - 1]
  if (latest === undefined) {
    return null
  }
  if (replayed.lastShiftConfirmedAtReport !== replayed.reports.length - 1) {
    return null
  }
  return {
    facilityId: series.facilityId,
    commodityId: series.commodityId,
    kind: 'consumptionShift',
    tier: 'advisory',
    periodsOfStock: periodsOfStock(replayed, config),
    raisedPeriod: latest.period,
  }
}

/**
 * Data-quality advisory: stock balance check between the latest report and the stored
 * report immediately before it. Skipped (null) when there is no previous report, the
 * periods are not consecutive, or any needed figure is not a finite number.
 * Raised only when the discrepancy strictly exceeds balanceTolerance. Pure.
 */
export const dataQualitySignal = (
  series: Series,
  readingPeriod: number,
  config: Config,
): Signal | null => {
  const reports = series.reports.filter((r) => r.period <= readingPeriod)
  const latest = reports[reports.length - 1]
  const prev = reports[reports.length - 2]
  if (latest === undefined || prev === undefined) {
    return null
  }
  if (prev.period !== latest.period - 1) {
    return null
  }
  if (
    !Number.isFinite(latest.stockOnHand) ||
    !Number.isFinite(latest.received) ||
    !Number.isFinite(latest.consumed) ||
    !Number.isFinite(prev.stockOnHand)
  ) {
    return null
  }
  const diff = Math.abs(
    latest.stockOnHand - (prev.stockOnHand + latest.received - latest.consumed),
  )
  if (!(diff > config.balanceTolerance)) {
    return null
  }
  return {
    facilityId: series.facilityId,
    commodityId: series.commodityId,
    kind: 'dataQuality',
    tier: 'advisory',
    periodsOfStock: null,
    raisedPeriod: latest.period,
  }
}

const KIND_RANK: Readonly<Record<Signal['kind'], number>> = {
  stockout: 1,
  stockoutRisk: 2,
  silent: 3,
  consumptionShift: 4,
  dataQuality: 5,
}

const compareStrings = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

const compareSignals = (a: Signal, b: Signal): number => {
  const kindDiff = KIND_RANK[a.kind] - KIND_RANK[b.kind]
  if (kindDiff !== 0) {
    return kindDiff
  }
  if (a.periodsOfStock !== b.periodsOfStock) {
    if (a.periodsOfStock === null) {
      return 1
    }
    if (b.periodsOfStock === null) {
      return -1
    }
    return a.periodsOfStock < b.periodsOfStock ? -1 : 1
  }
  const facility = compareStrings(a.facilityId, b.facilityId)
  if (facility !== 0) {
    return facility
  }
  return compareStrings(a.commodityId, b.commodityId)
}

/**
 * Orders signals by urgency: kind rank, then periodsOfStock ascending (null last),
 * then facilityId, then commodityId (UTF-16 code-unit order). Returns a new array;
 * the input is never mutated.
 */
export const orderByUrgency = (signals: ReadonlyArray<Signal>): ReadonlyArray<Signal> =>
  [...signals].sort(compareSignals)
