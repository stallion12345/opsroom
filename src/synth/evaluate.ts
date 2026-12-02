import { emptyState, ingest, signalsAt } from '../core/index'
import type {
  Config,
  ReportEvent,
  Signal,
  SignalKind,
  State,
} from '../core/types'
import { validateSynthConfig } from './config'
import type { SynthConfig } from './config'
import type { Dataset, FaultLabel } from './generate'
import { naiveFlagSweep } from './naive'

export type SplitCount = {
  readonly clean: number // on Clean_Series
  readonly spike: number // on Spike_Series
}

export type KindBreakdown = {
  readonly kind: string // a Signal_Kind (Cyberstride) or a Naive_Flag_Type (naive)
  readonly signals: SplitCount // Action_Signals (Cyberstride) or flags (naive) over all periods
  readonly series: SplitCount // distinct Series with at least one of them
}

export type MissedClassCount = {
  readonly missedClass: string
  readonly count: number
  // Present only on the Cyberstride class "other action kinds before stockoutPeriod".
  readonly kinds?: ReadonlyArray<{ readonly kind: SignalKind; readonly count: number }>
}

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
  readonly falseActionSignalsTotal: number
  readonly falseActionByKind: ReadonlyArray<KindBreakdown>
  readonly missedStockouts: ReadonlyArray<MissedClassCount>
}

export type EvaluationResult = {
  readonly seed: number
  readonly periodCount: number
  readonly cyberstride: ToolMetrics
  readonly naive: ToolMetrics
}

export type NaiveEvaluationResult = {
  readonly seed: number
  readonly periodCount: number
  readonly naive: ToolMetrics
}

type Tool = 'cyberstride' | 'naive'

// Fixed orders. Entries with a zero count are always present.
const CYBER_KINDS: ReadonlyArray<string> = [
  'stockout',
  'stockoutRisk',
  'silent',
  'consumptionShift',
  'dataQuality',
]
const NAIVE_KINDS: ReadonlyArray<string> = ['lowStock', 'highConsumption']
const KINDS_BY_TOOL: Readonly<Record<Tool, ReadonlyArray<string>>> = {
  cyberstride: CYBER_KINDS,
  naive: NAIVE_KINDS,
}

const CYBER_RISK_AFTER = 'stockoutRisk only at or after stockoutPeriod'
const CYBER_OTHER_ACTION = 'other action kinds before stockoutPeriod'
const CYBER_ADVISORY = 'advisory only'
const NOTHING = 'nothing'
const NAIVE_LOW_AFTER = 'lowStock only at or after'
const NAIVE_HIGH_ONLY = 'highConsumption only'

const CYBER_CLASSES: ReadonlyArray<string> = [
  CYBER_RISK_AFTER,
  CYBER_OTHER_ACTION,
  CYBER_ADVISORY,
  NOTHING,
]
const NAIVE_CLASSES: ReadonlyArray<string> = [
  NAIVE_LOW_AFTER,
  NAIVE_HIGH_ONLY,
  NOTHING,
]
const CLASSES_BY_TOOL: Readonly<Record<Tool, ReadonlyArray<string>>> = {
  cyberstride: CYBER_CLASSES,
  naive: NAIVE_CLASSES,
}

// Signal_Kinds that can appear in "other action kinds before stockoutPeriod".
const OTHER_ACTION_KINDS: ReadonlyArray<SignalKind> = [
  'stockout',
  'silent',
  'consumptionShift',
  'dataQuality',
]

const KEY_SEP = '\u0000'
const keyOf = (facilityId: string, commodityId: string): string =>
  `${facilityId}${KEY_SEP}${commodityId}`

// What one tool returned for one Series in one period.
type SeriesObs = {
  readonly actionCount: number // Action_Signals (Cyberstride) or 1 flag (naive)
  readonly actionKinds: ReadonlyMap<string, number> // per kind or flag type
  readonly advisory: boolean // any advisory Signal
  readonly kinds: ReadonlySet<string> // every kind returned, any tier
}

type ObsBuilder = {
  actionCount: number
  actionKinds: Map<string, number>
  advisory: boolean
  kinds: Set<string>
}

// Per-period, per-tool observations reduced to what the metrics need.
type PeriodView = {
  readonly total: number
  readonly action: number
  readonly earlyKeys: ReadonlySet<string> // Series with an early-warning signal
  readonly falseKeys: ReadonlySet<string> // Series with an action signal / flag
  readonly shiftKeys: ReadonlySet<string> // Series with a consumptionShift Signal
  readonly series: ReadonlyMap<string, SeriesObs>
}

const newBuilder = (): ObsBuilder => ({
  actionCount: 0,
  actionKinds: new Map<string, number>(),
  advisory: false,
  kinds: new Set<string>(),
})

const viewOfSignals = (signals: ReadonlyArray<Signal>): PeriodView => {
  const earlyKeys = new Set<string>()
  const falseKeys = new Set<string>()
  const shiftKeys = new Set<string>()
  const series = new Map<string, ObsBuilder>()
  let action = 0
  for (const s of signals) {
    const key = keyOf(s.facilityId, s.commodityId)
    let obs = series.get(key)
    if (obs === undefined) {
      obs = newBuilder()
      series.set(key, obs)
    }
    obs.kinds.add(s.kind)
    if (s.tier === 'action') {
      action++
      falseKeys.add(key)
      obs.actionCount++
      obs.actionKinds.set(s.kind, (obs.actionKinds.get(s.kind) ?? 0) + 1)
    } else {
      obs.advisory = true
    }
    if (s.kind === 'stockoutRisk') earlyKeys.add(key)
    if (s.kind === 'consumptionShift') shiftKeys.add(key)
  }
  return {
    total: signals.length,
    action,
    earlyKeys,
    falseKeys,
    shiftKeys,
    series,
  }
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

type SeriesSets = {
  readonly eligible: ReadonlySet<string>
  readonly spikes: ReadonlySet<string>
}

// Clean_Series (no label) and Spike_Series (oneOffSpike label).
const seriesSetsOf = (dataset: Dataset): SeriesSets => {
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
  return { eligible, spikes }
}

type Breakdown = {
  readonly signalsTotal: number
  readonly byKind: ReadonlyArray<KindBreakdown>
}

// Counts false action Signals (flags) per kind on eligible Series, split by
// Clean_Series and Spike_Series, plus distinct Series per kind with the same split.
const buildBreakdown = (
  tool: Tool,
  views: ReadonlyArray<PeriodView>,
  eligible: ReadonlySet<string>,
  spikes: ReadonlySet<string>,
): Breakdown => {
  const order = KINDS_BY_TOOL[tool]
  const signalsClean = new Map<string, number>()
  const signalsSpike = new Map<string, number>()
  const seriesClean = new Map<string, Set<string>>()
  const seriesSpike = new Map<string, Set<string>>()
  for (const kind of order) {
    signalsClean.set(kind, 0)
    signalsSpike.set(kind, 0)
    seriesClean.set(kind, new Set<string>())
    seriesSpike.set(kind, new Set<string>())
  }
  let signalsTotal = 0
  for (const v of views) {
    for (const [key, obs] of v.series) {
      if (!eligible.has(key)) continue
      signalsTotal += obs.actionCount
      const isSpike = spikes.has(key)
      const signals = isSpike ? signalsSpike : signalsClean
      const distinct = isSpike ? seriesSpike : seriesClean
      for (const [kind, count] of obs.actionKinds) {
        signals.set(kind, (signals.get(kind) ?? 0) + count)
        distinct.get(kind)?.add(key)
      }
    }
  }
  const byKind: KindBreakdown[] = order.map((kind) => ({
    kind,
    signals: {
      clean: signalsClean.get(kind) ?? 0,
      spike: signalsSpike.get(kind) ?? 0,
    },
    series: {
      clean: seriesClean.get(kind)?.size ?? 0,
      spike: seriesSpike.get(kind)?.size ?? 0,
    },
  }))
  return { signalsTotal, byKind }
}

// R19.7 precedence. `early` is false for every label passed here.
const classifyCyber = (
  views: ReadonlyArray<PeriodView>,
  key: string,
  stockoutPeriod: number,
): { readonly missedClass: string; readonly otherKinds: ReadonlySet<string> } => {
  const otherKinds = new Set<string>()
  let anySignalBefore = false
  for (let p = 0; p < Math.min(stockoutPeriod, views.length); p++) {
    const obs = views[p].series.get(key)
    if (obs === undefined) continue
    anySignalBefore = true
    for (const kind of obs.actionKinds.keys()) {
      if (kind !== 'stockoutRisk') otherKinds.add(kind)
    }
  }
  if (otherKinds.size > 0) return { missedClass: CYBER_OTHER_ACTION, otherKinds }
  // No other action kind before: any Signal before is advisory (or stockoutRisk,
  // which would have been an early signal and is not a missed label).
  if (anySignalBefore) return { missedClass: CYBER_ADVISORY, otherKinds }
  for (let p = Math.max(0, Math.ceil(stockoutPeriod)); p < views.length; p++) {
    if (views[p].series.get(key)?.kinds.has('stockoutRisk') === true) {
      return { missedClass: CYBER_RISK_AFTER, otherKinds }
    }
  }
  return { missedClass: NOTHING, otherKinds }
}

// R19.8 precedence.
const classifyNaive = (
  views: ReadonlyArray<PeriodView>,
  key: string,
  stockoutPeriod: number,
): string => {
  let anyFlagBefore = false
  for (let p = 0; p < Math.min(stockoutPeriod, views.length); p++) {
    const obs = views[p].series.get(key)
    if (obs === undefined) continue
    anyFlagBefore = true
    if (obs.kinds.has('highConsumption')) return NAIVE_HIGH_ONLY
  }
  if (anyFlagBefore) return NOTHING
  for (let p = Math.max(0, Math.ceil(stockoutPeriod)); p < views.length; p++) {
    if (views[p].series.get(key)?.kinds.has('lowStock') === true) {
      return NAIVE_LOW_AFTER
    }
  }
  return NOTHING
}

const buildMetrics = (
  tool: Tool,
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
  const missedCounts = new Map<string, number>()
  for (const cls of CLASSES_BY_TOOL[tool]) missedCounts.set(cls, 0)
  const otherKindCounts = new Map<string, number>()
  for (const kind of OTHER_ACTION_KINDS) otherKindCounts.set(kind, 0)
  for (const label of stockouts) {
    const stockoutPeriod = label.stockoutPeriod as number
    const key = keyOf(label.facilityId, label.commodityId)
    let early = false
    for (let p = 0; p < Math.min(stockoutPeriod, views.length); p++) {
      if (views[p].earlyKeys.has(key)) {
        leadTimes.push(stockoutPeriod - p)
        early = true
        break
      }
    }
    if (early) continue
    let missedClass: string
    if (tool === 'cyberstride') {
      const result = classifyCyber(views, key, stockoutPeriod)
      missedClass = result.missedClass
      if (missedClass === CYBER_OTHER_ACTION) {
        for (const kind of result.otherKinds) {
          otherKindCounts.set(kind, (otherKindCounts.get(kind) ?? 0) + 1)
        }
      }
    } else {
      missedClass = classifyNaive(views, key, stockoutPeriod)
    }
    missedCounts.set(missedClass, (missedCounts.get(missedClass) ?? 0) + 1)
  }
  const missedStockouts: MissedClassCount[] = CLASSES_BY_TOOL[tool].map(
    (missedClass) => {
      const count = missedCounts.get(missedClass) ?? 0
      if (tool === 'cyberstride' && missedClass === CYBER_OTHER_ACTION) {
        return {
          missedClass,
          count,
          kinds: OTHER_ACTION_KINDS.map((kind) => ({
            kind,
            count: otherKindCounts.get(kind) ?? 0,
          })),
        }
      }
      return { missedClass, count }
    },
  )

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

  const breakdown = buildBreakdown(tool, views, eligible, spikes)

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
    falseActionSignalsTotal: breakdown.signalsTotal,
    falseActionByKind: breakdown.byKind,
    missedStockouts,
  }
}

// Naive tool: every flag counts as an action signal; lowStock is the early warning.
// Shared by evaluateSeed and evaluateNaiveSeed so the two cannot drift.
const buildNaiveMetrics = (
  dataset: Dataset,
  synthConfig: SynthConfig,
  sets: SeriesSets,
): ToolMetrics => {
  const sweep = naiveFlagSweep(dataset, synthConfig)
  const naiveViews: PeriodView[] = []
  for (let p = 0; p < dataset.periodCount; p++) {
    const flags = sweep[p] ?? []
    const earlyKeys = new Set<string>()
    const falseKeys = new Set<string>()
    const series = new Map<string, SeriesObs>()
    for (const f of flags) {
      const key = keyOf(f.facilityId, f.commodityId)
      falseKeys.add(key)
      if (f.lowStock) earlyKeys.add(key)
      const actionKinds = new Map<string, number>()
      const kinds = new Set<string>()
      if (f.lowStock) {
        actionKinds.set('lowStock', 1)
        kinds.add('lowStock')
      }
      if (f.highConsumption) {
        actionKinds.set('highConsumption', 1)
        kinds.add('highConsumption')
      }
      series.set(key, { actionCount: 1, actionKinds, advisory: false, kinds })
    }
    naiveViews.push({
      total: flags.length,
      action: flags.length,
      earlyKeys,
      falseKeys,
      shiftKeys: new Set<string>(),
      series,
    })
  }
  return buildMetrics('naive', dataset, naiveViews, sets.eligible, sets.spikes, false)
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

  const sets = seriesSetsOf(dataset)

  return {
    seed: dataset.seed,
    periodCount: dataset.periodCount,
    cyberstride: buildMetrics(
      'cyberstride',
      dataset,
      cyberViews,
      sets.eligible,
      sets.spikes,
      true,
    ),
    naive: buildNaiveMetrics(dataset, synthConfig, sets),
  }
}

// Naive-only path (R20.7): no ingest, no signalsAt.
export const evaluateNaiveSeed = (
  dataset: Dataset,
  synthConfig: SynthConfig,
): NaiveEvaluationResult => {
  validateSynthConfig(synthConfig)
  return {
    seed: dataset.seed,
    periodCount: dataset.periodCount,
    naive: buildNaiveMetrics(dataset, synthConfig, seriesSetsOf(dataset)),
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
  readonly falseActionSignalsTotal: number
  readonly falseActionByKind: ReadonlyArray<KindBreakdown>
  readonly missedStockouts: ReadonlyArray<MissedClassCount>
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

const sumByKind = (
  tool: Tool,
  metrics: ReadonlyArray<ToolMetrics>,
): KindBreakdown[] =>
  KINDS_BY_TOOL[tool].map((kind) => {
    const entries = metrics.flatMap((m) =>
      m.falseActionByKind.filter((b) => b.kind === kind),
    )
    return {
      kind,
      signals: {
        clean: sum(entries.map((b) => b.signals.clean)),
        spike: sum(entries.map((b) => b.signals.spike)),
      },
      series: {
        clean: sum(entries.map((b) => b.series.clean)),
        spike: sum(entries.map((b) => b.series.spike)),
      },
    }
  })

const sumMissed = (
  tool: Tool,
  metrics: ReadonlyArray<ToolMetrics>,
): MissedClassCount[] =>
  CLASSES_BY_TOOL[tool].map((missedClass) => {
    const entries = metrics.flatMap((m) =>
      m.missedStockouts.filter((c) => c.missedClass === missedClass),
    )
    const count = sum(entries.map((c) => c.count))
    if (tool === 'cyberstride' && missedClass === CYBER_OTHER_ACTION) {
      return {
        missedClass,
        count,
        kinds: OTHER_ACTION_KINDS.map((kind) => ({
          kind,
          count: sum(
            entries.flatMap((c) =>
              (c.kinds ?? []).filter((k) => k.kind === kind).map((k) => k.count),
            ),
          ),
        })),
      }
    }
    return { missedClass, count }
  })

const aggregateTool = (
  tool: Tool,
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
    falseActionSignalsTotal: sum(metrics.map((m) => m.falseActionSignalsTotal)),
    falseActionByKind: sumByKind(tool, metrics),
    missedStockouts: sumMissed(tool, metrics),
  }
}

export const aggregate = (
  results: ReadonlyArray<EvaluationResult>,
): AggregateResult => {
  const periodCounts = results.map((r) => r.periodCount)
  return {
    cyberstride: aggregateTool(
      'cyberstride',
      results.map((r) => r.cyberstride),
      periodCounts,
    ),
    naive: aggregateTool(
      'naive',
      results.map((r) => r.naive),
      periodCounts,
    ),
  }
}

export const aggregateNaive = (
  results: ReadonlyArray<NaiveEvaluationResult>,
): ToolAggregate =>
  aggregateTool(
    'naive',
    results.map((r) => r.naive),
    results.map((r) => r.periodCount),
  )
