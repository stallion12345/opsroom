import { buildConfig } from '../core/config'
import type { Config } from '../core/types'
import { validateSynthConfig } from './config'
import type { SynthConfig } from './config'
import { aggregate, evaluateSeed } from './evaluate'
import type { EvaluationResult, ToolAggregate } from './evaluate'
import { generate } from './generate'
import type { Candidate, NaiveCandidate } from './tune'

export const HONESTY_STATEMENT =
  'Synthetic data. Not clinical advice. Real reporting is usually slower than one report per period.'

const MIN_HELD_OUT_SEED = 101
const MAX_HELD_OUT_SEED = 120

export type Report = {
  readonly seeds: ReadonlyArray<number>
  readonly tuned: Candidate
  readonly coreConfig: Config
  readonly naiveThresholds: {
    readonly naiveStockLevel: number
    readonly naiveConsumptionLimit: number
  }
  readonly cyberstride: ToolAggregate
  readonly naive: ToolAggregate
  readonly statement: string
}

// How the Cyberstride candidate was chosen. `limitedSelection` is passed by the
// evaluate script. When it is omitted, formatReport and reportToJson emit
// exactly what they emitted before this type existed.
export type SelectionInfo = {
  readonly meetsMaxFalseActionRate: boolean
  // 'maxRecallWithinLimit' is the normal rule. 'lowestFalseActionRate' is the
  // fallback used when no candidate meets the limit.
  readonly selectionRule: 'maxRecallWithinLimit' | 'lowestFalseActionRate'
  readonly maxFalseActionRate: number
  // Tuning-seed false action rate of the selected candidate.
  readonly tuningFalseActionRate: number | null
}

export const report = (
  tuned: Candidate | null | undefined,
  tunedNaive: NaiveCandidate | null | undefined,
  heldOutSeeds: ReadonlyArray<number>,
  synthConfig: SynthConfig,
): Report => {
  validateSynthConfig(synthConfig)
  if (
    tuned === null ||
    tuned === undefined ||
    tunedNaive === null ||
    tunedNaive === undefined
  ) {
    throw new Error('tuned values are required')
  }
  for (const seed of heldOutSeeds) {
    if (
      !Number.isInteger(seed) ||
      seed < MIN_HELD_OUT_SEED ||
      seed > MAX_HELD_OUT_SEED
    ) {
      throw new Error(
        `Seed ${String(seed)} is not a Held_Out_Seed: must be an integer from ${MIN_HELD_OUT_SEED} to ${MAX_HELD_OUT_SEED}`,
      )
    }
  }
  if (heldOutSeeds.length === 0) {
    throw new Error('heldOutSeeds must contain at least one Seed')
  }

  const coreConfig = buildConfig(tuned.core)
  const evalConfig: SynthConfig = {
    ...synthConfig,
    naiveStockLevel: tunedNaive.naiveStockLevel,
    naiveConsumptionLimit: tunedNaive.naiveConsumptionLimit,
  }
  const results: EvaluationResult[] = heldOutSeeds.map((seed) =>
    evaluateSeed(generate(seed, synthConfig), coreConfig, evalConfig),
  )
  const agg = aggregate(results)

  return {
    seeds: [...heldOutSeeds],
    tuned: { ...tuned, core: { ...tuned.core } },
    coreConfig,
    naiveThresholds: {
      naiveStockLevel: tunedNaive.naiveStockLevel,
      naiveConsumptionLimit: tunedNaive.naiveConsumptionLimit,
    },
    cyberstride: agg.cyberstride,
    naive: agg.naive,
    statement: HONESTY_STATEMENT,
  }
}

// Number format follows the design's Open Question 3 recommendation, pending
// user confirmation: toFixed(4) for every non-count number, plain integers for
// counts, `n/a` for null, and -0 normalised to 0.
const NULL_TOKEN = 'n/a'

const fixed = (value: number | null): string => {
  if (value === null) return NULL_TOKEN
  const text = value.toFixed(4)
  return /^-0\.0*$/.test(text) ? text.slice(1) : text
}

const count = (value: number): string => String(value === 0 ? 0 : value)

// Fixed key order for the full core config.
const CONFIG_KEYS: ReadonlyArray<keyof Config> = [
  'alpha',
  'kSigma',
  'persistK',
  'warmupReports',
  'minSd',
  'minConsumption',
  'leadTimePeriods',
  'silencePeriods',
  'balanceTolerance',
  'escalateAfterPeriods',
  'ackGracePeriods',
]

const overrideEntries = (
  core: Partial<Config>,
): Array<[keyof Config, number]> => {
  const out: Array<[keyof Config, number]> = []
  for (const key of CONFIG_KEYS) {
    const v = core[key]
    if (v !== undefined) out.push([key, v])
  }
  return out
}

// Mean, max and the 0-based period index of the first maximum.
const perPeriodSummary = (
  values: ReadonlyArray<number>,
): { mean: number; max: number; maxPeriod: number } | null => {
  if (values.length === 0) return null
  let total = 0
  let max = values[0]
  let maxPeriod = 0
  values.forEach((v, i) => {
    total += v
    if (v > max) {
      max = v
      maxPeriod = i
    }
  })
  return { mean: total / values.length, max, maxPeriod }
}

const perPeriodCell = (values: ReadonlyArray<number>): string => {
  const s = perPeriodSummary(values)
  if (s === null) return NULL_TOKEN
  return `mean ${fixed(s.mean)}, max ${fixed(s.max)} at period ${s.maxPeriod}`
}

const ratioCell = (num: number, den: number): string =>
  `${count(num)} / ${count(den)}`

const list = (values: ReadonlyArray<number>): string => values.join(', ')

export const formatReport = (
  report: Report,
  tuningSeeds: ReadonlyArray<number>,
  selection?: SelectionInfo,
): string => {
  const lines: string[] = []
  lines.push('# Evaluation results')
  lines.push('')
  lines.push(report.statement)
  lines.push('')
  lines.push('## Seeds')
  lines.push('')
  lines.push(`- Tuning seeds: ${list(tuningSeeds)}`)
  lines.push(`- Held-out seeds: ${list(report.seeds)}`)
  lines.push('')
  lines.push('## Chosen configuration')
  lines.push('')
  if (selection !== undefined) {
    if (selection.meetsMaxFalseActionRate) {
      lines.push(
        `Selected candidate meets maxFalseActionRate ${String(selection.maxFalseActionRate)} on the tuning seeds (selection rule: ${selection.selectionRule}; tuning false action rate ${fixed(selection.tuningFalseActionRate)}).`,
      )
    } else {
      lines.push(
        `**Selected candidate does NOT meet maxFalseActionRate ${String(selection.maxFalseActionRate)}** (lowest tuning false action rate ${fixed(selection.tuningFalseActionRate)}; selection rule: ${selection.selectionRule}). It was chosen on tuning seeds only and then evaluated on the held-out seeds.`,
      )
    }
    lines.push('')
  }
  lines.push('### Cyberstride overrides')
  lines.push('')
  const overrides = overrideEntries(report.tuned.core)
  if (overrides.length === 0) {
    lines.push('- (none)')
  } else {
    for (const [key, v] of overrides) lines.push(`- ${key}: ${String(v)}`)
  }
  lines.push('')
  lines.push('### Cyberstride core config')
  lines.push('')
  for (const key of CONFIG_KEYS) {
    lines.push(`- ${key}: ${String(report.coreConfig[key])}`)
  }
  lines.push('')
  lines.push('### Naive thresholds')
  lines.push('')
  lines.push(`- naiveStockLevel: ${String(report.naiveThresholds.naiveStockLevel)}`)
  lines.push(
    `- naiveConsumptionLimit: ${String(report.naiveThresholds.naiveConsumptionLimit)}`,
  )
  lines.push('')
  lines.push('## Metrics')
  lines.push('')
  lines.push('| Metric | Naive dashboard | Cyberstride |')
  lines.push('| --- | --- | --- |')
  const n = report.naive
  const c = report.cyberstride
  const row = (label: string, a: string, b: string): void => {
    lines.push(`| ${label} | ${a} | ${b} |`)
  }
  row(
    'Signals per period (action)',
    fixed(n.signalsPerPeriodAction),
    fixed(c.signalsPerPeriodAction),
  )
  row(
    'Signals per period (all)',
    fixed(n.signalsPerPeriodAll),
    fixed(c.signalsPerPeriodAll),
  )
  row('Recall', fixed(n.recall), fixed(c.recall))
  row(
    'Stockouts signalled early / total',
    ratioCell(n.stockoutLabelsSignalledEarly, n.stockoutLabelsTotal),
    ratioCell(c.stockoutLabelsSignalledEarly, c.stockoutLabelsTotal),
  )
  row('Mean lead time (periods)', fixed(n.meanLeadTime), fixed(c.meanLeadTime))
  row('False action rate', fixed(n.falseActionRate), fixed(c.falseActionRate))
  row(
    'False action series / eligible',
    ratioCell(n.falseActionSeriesCount, n.falseActionEligibleCount),
    ratioCell(c.falseActionSeriesCount, c.falseActionEligibleCount),
  )
  row(
    'Per-period false action mean (mean, max, period of max)',
    perPeriodCell(n.falseActionPerPeriodMean),
    perPeriodCell(c.falseActionPerPeriodMean),
  )
  row(
    'Spike consumptionShift false alerts',
    count(n.spikeConsumptionShiftFalseAlerts),
    count(c.spikeConsumptionShiftFalseAlerts),
  )
  lines.push('')
  return lines.join('\n')
}

// Numbers are emitted as computed. JSON.stringify writes -0 as 0 and NaN or
// Infinity as null, so no extra normalisation is needed.
export const reportToJson = (
  report: Report,
  tuningSeeds: ReadonlyArray<number>,
  selection?: SelectionInfo,
): string => {
  const overrides: Record<string, number> = {}
  for (const [key, v] of overrideEntries(report.tuned.core)) overrides[key] = v
  const configOut: Record<string, number> = {}
  for (const key of CONFIG_KEYS) configOut[key] = report.coreConfig[key]
  const tool = (a: ToolAggregate) => ({
    seedCount: a.seedCount,
    stockoutLabelsTotal: a.stockoutLabelsTotal,
    stockoutLabelsSignalledEarly: a.stockoutLabelsSignalledEarly,
    falseActionSeriesCount: a.falseActionSeriesCount,
    falseActionEligibleCount: a.falseActionEligibleCount,
    recall: a.recall,
    meanLeadTime: a.meanLeadTime,
    falseActionRate: a.falseActionRate,
    signalsPerPeriodAction: a.signalsPerPeriodAction,
    signalsPerPeriodAll: a.signalsPerPeriodAll,
    falseActionPerPeriodMean: [...a.falseActionPerPeriodMean],
    spikeConsumptionShiftFalseAlerts: a.spikeConsumptionShiftFalseAlerts,
  })
  const out = {
    statement: report.statement,
    tuningSeeds: [...tuningSeeds],
    heldOutSeeds: [...report.seeds],
    ...(selection === undefined
      ? {}
      : {
          meetsMaxFalseActionRate: selection.meetsMaxFalseActionRate,
          selectionRule: selection.selectionRule,
          maxFalseActionRate: selection.maxFalseActionRate,
          tuningFalseActionRate: selection.tuningFalseActionRate,
        }),
    chosen: {
      cyberstrideOverrides: overrides,
      cyberstrideConfig: configOut,
      naiveThresholds: {
        naiveStockLevel: report.naiveThresholds.naiveStockLevel,
        naiveConsumptionLimit: report.naiveThresholds.naiveConsumptionLimit,
      },
    },
    metrics: {
      naive: tool(report.naive),
      cyberstride: tool(report.cyberstride),
    },
  }
  return JSON.stringify(out, null, 2) + '\n'
}
