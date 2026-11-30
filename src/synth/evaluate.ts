import { emptyState, ingest, signalsAt } from '../core/index'
import type { Config, ReportEvent, Signal, State } from '../core/types'
import { validateSynthConfig } from './config'
import type { SynthConfig } from './config'
import type { Dataset, FaultLabel } from './generate'
import { naiveFlagSweep } from './naive'

export type ToolMetrics = {
  readonly signalsTotalAction: number
  readonly signalsTotalAll: number
  readonly signalsPerPeriodAction: number
  readonly signalsPerPeriodAll: number
  readonly stockoutLabelsTotal: number
  readonly stockoutLabelsSignalledEarly: number
  readonly leadTimes: ReadonlyArray<number>
  readonly falseActionSeriesCount: number
  readonly falseActionEligibleCount: number
  readonly falseActionPerPeriod: ReadonlyArray<number>
  readonly spikeConsumptionShiftFalseAlerts: number
}

export type EvaluationResult = {
  readonly seed: number
  readonly periodCount: number
  readonly cyberstride: ToolMetrics
  readonly naive: ToolMetrics
}

const KEY_SEP = '\u0000'
const keyOf = (facilityId: string, commodityId: string): string =>
  `${facilityId}${KEY_SEP}${commodityId}`

// Per-period, per-tool observations reduced to what the metrics need.
type PeriodView = {
  readonly total: number
  readonly action: number
  readonly earlyKeys: ReadonlySet<string> // Series with an early-warning signal
  readonly falseKeys: ReadonlySet<string> // Series with an action signal / flag
  readonly shiftKeys: ReadonlySet<string> // Series with a consumptionShift Signal
}

const viewOfSignals = (signals: ReadonlyArray<Signal>): PeriodView => {
  const earlyKeys = new Set<string>()
  const falseKeys = new Set<string>()
  const shiftKeys = new Set<string>()
  let action = 0
  for (const s of signals) {
    const key = keyOf(s.facilityId, s.commodityId)
    if (s.tier === 'action') {
      action++
      falseKeys.add(key)
    }
    if (s.kind === 'stockoutRisk') earlyKeys.add(key)
    if (s.kind === 'consumptionShift') shiftKeys.add(key)
  }
  return { total: signals.length, action, earlyKeys, falseKeys, shiftKeys }
}

const groupByPeriod = (dataset: Dataset): ReportEvent[][] => {
  const groups: ReportEvent[][] = Array.from(
    { length: dataset.periodCount },
    () => [],
  )
  for (const r of dataset.reports) {
    if (r.period >= 0 && r.period < dataset.periodCount) {
      groups[r.period].push(r)
    }
  }
  return groups
}

const buildMetrics = (
  dataset: Dataset,
  views: ReadonlyArray<PeriodView>,
  eligible: ReadonlySet<string>,
  spikes: ReadonlySet<string>,
  countShift: boolean,
): ToolMetrics => {
  const { periodCount } = dataset
  let signalsTotalAction = 0
  let signalsTotalAll = 0
  for (const v of views) {
    signalsTotalAction += v.action
    signalsTotalAll += v.total
  }

  const stockouts = dataset.faultLabels.filter(
    (l: FaultLabel) =>
      l.kind === 'delayedResupply' && l.stockoutPeriod !== undefined,
  )
  const leadTimes: number[] = []
  for (const label of stockouts) {
    const stockoutPeriod = label.stockoutPeriod as number
    const key = keyOf(label.facilityId, label.commodityId)
    for (let p = 0; p < Math.min(stockoutPeriod, views.length); p++) {
      if (views[p].earlyKeys.has(key)) {
        leadTimes.push(stockoutPeriod - p)
        break
      }
    }
  }

  const falseSeries = new Set<string>()
  const falseActionPerPeriod: number[] = []
  for (const v of views) {
    let count = 0
    for (const key of v.falseKeys) {
      if (!eligible.has(key)) continue
      count++
      falseSeries.add(key)
    }
    falseActionPerPeriod.push(count)
  }

  let spikeShift = 0
  if (countShift) {
    for (const key of spikes) {
      if (views.some((v) => v.shiftKeys.has(key))) spikeShift++
    }
  }

  return {
    signalsTotalAction,
    signalsTotalAll,
    signalsPerPeriodAction: periodCount === 0 ? 0 : signalsTotalAction / periodCount,
    signalsPerPeriodAll: periodCount === 0 ? 0 : signalsTotalAll / periodCount,
    stockoutLabelsTotal: stockouts.length,
    stockoutLabelsSignalledEarly: leadTimes.length,
    leadTimes,
    falseActionSeriesCount: falseSeries.size,
    falseActionEligibleCount: eligible.size,
    falseActionPerPeriod,
    spikeConsumptionShiftFalseAlerts: spikeShift,
  }
}

export const evaluateSeed = (
  dataset: Dataset,
  coreConfig: Config,
  synthConfig: SynthConfig,
): EvaluationResult => {
  validateSynthConfig(synthConfig)

  const byPeriod = groupByPeriod(dataset)

  // Cyberstride: ingest period by period so only reports up to p are visible.
  let state: State = emptyState()
  const cyberViews: PeriodView[] = []
  for (let p = 0; p < dataset.periodCount; p++) {
    for (const report of byPeriod[p]) {
      const next = ingest(state, report, coreConfig)
      if (next === state) {
        throw new Error(
          `Generator produced an invalid Report (rejected by ingest): ${JSON.stringify(report)}`,
        )
      }
      state = next
    }
    cyberViews.push(viewOfSignals(signalsAt(state, p, coreConfig)))
  }

  // Naive tool: every flag counts as an action signal; lowStock is the early warning.
  const sweep = naiveFlagSweep(dataset, synthConfig)
  const naiveViews: PeriodView[] = []
  for (let p = 0; p < dataset.periodCount; p++) {
    const flags = sweep[p] ?? []
    const earlyKeys = new Set<string>()
    const falseKeys = new Set<string>()
    for (const f of flags) {
      const key = keyOf(f.facilityId, f.commodityId)
      falseKeys.add(key)
      if (f.lowStock) earlyKeys.add(key)
    }
    naiveViews.push({
      total: flags.length,
      action: flags.length,
      earlyKeys,
      falseKeys,
      shiftKeys: new Set<string>(),
    })
  }

  // Clean_Series (no label) and Spike_Series (oneOffSpike label).
  const faulted = new Set<string>()
  const spikes = new Set<string>()
  for (const l of dataset.faultLabels) {
    const key = keyOf(l.facilityId, l.commodityId)
    if (l.kind === 'oneOffSpike') spikes.add(key)
    else faulted.add(key)
  }
  const eligible = new Set<string>()
  for (const f of dataset.facilities) {
    for (const c of dataset.commodities) {
      const key = keyOf(f.id, c.id)
      if (!faulted.has(key)) eligible.add(key)
    }
  }

  return {
    seed: dataset.seed,
    periodCount: dataset.periodCount,
    cyberstride: buildMetrics(dataset, cyberViews, eligible, spikes, true),
    naive: buildMetrics(dataset, naiveViews, eligible, spikes, false),
  }
}

export type ToolAggregate = {
  readonly seedCount: number
  readonly stockoutLabelsTotal: number
  readonly stockoutLabelsSignalledEarly: number
  readonly falseActionSeriesCount: number
  readonly falseActionEligibleCount: number
  readonly recall: number | null
  readonly meanLeadTime: number | null
  readonly falseActionRate: number | null
  readonly signalsPerPeriodAction: number
  readonly signalsPerPeriodAll: number
  readonly falseActionPerPeriodMean: ReadonlyArray<number>
  readonly spikeConsumptionShiftFalseAlerts: number
}

export type AggregateResult = {
  readonly cyberstride: ToolAggregate
  readonly naive: ToolAggregate
}

const sum = (values: ReadonlyArray<number>): number => {
  let total = 0
  for (const v of values) total += v
  return total
}

const aggregateTool = (
  metrics: ReadonlyArray<ToolMetrics>,
  periodCounts: ReadonlyArray<number>,
): ToolAggregate => {
  const seedCount = metrics.length
  const labels = sum(metrics.map((m) => m.stockoutLabelsTotal))
  const early = sum(metrics.map((m) => m.stockoutLabelsSignalledEarly))
  const leadTimes = metrics.flatMap((m) => m.leadTimes)
  const falseSeries = sum(metrics.map((m) => m.falseActionSeriesCount))
  const eligible = sum(metrics.map((m) => m.falseActionEligibleCount))

  const longest = periodCounts.reduce((a, b) => Math.max(a, b), 0)
  const perPeriod: number[] = []
  for (let p = 0; p < longest; p++) {
    if (eligible === 0 || seedCount === 0) {
      perPeriod.push(0)
      continue
    }
    perPeriod.push(sum(metrics.map((m) => m.falseActionPerPeriod[p] ?? 0)) / seedCount)
  }

  const meanOf = (pick: (m: ToolMetrics) => number): number =>
    seedCount === 0 ? 0 : sum(metrics.map(pick)) / seedCount

  return {
    seedCount,
    stockoutLabelsTotal: labels,
    stockoutLabelsSignalledEarly: early,
    falseActionSeriesCount: falseSeries,
    falseActionEligibleCount: eligible,
    recall: labels === 0 ? null : early / labels,
    meanLeadTime: leadTimes.length === 0 ? null : sum(leadTimes) / leadTimes.length,
    falseActionRate: eligible === 0 ? null : falseSeries / eligible,
    signalsPerPeriodAction: meanOf((m) => m.signalsPerPeriodAction),
    signalsPerPeriodAll: meanOf((m) => m.signalsPerPeriodAll),
    falseActionPerPeriodMean: perPeriod,
    spikeConsumptionShiftFalseAlerts: sum(
      metrics.map((m) => m.spikeConsumptionShiftFalseAlerts),
    ),
  }
}

export const aggregate = (
  results: ReadonlyArray<EvaluationResult>,
): AggregateResult => {
  const periodCounts = results.map((r) => r.periodCount)
  return {
    cyberstride: aggregateTool(
      results.map((r) => r.cyberstride),
      periodCounts,
    ),
    naive: aggregateTool(
      results.map((r) => r.naive),
      periodCounts,
    ),
  }
}
