export type ToolMetrics = {
  readonly recall: number | null
  readonly falseActionRate: number | null
  readonly meanLeadTime: number | null
  readonly signalsPerPeriodAction: number | null
  readonly signalsPerPeriodAll: number | null
  readonly stockoutLabelsTotal: number
  readonly stockoutLabelsSignalledEarly: number
  readonly spikeConsumptionShiftFalseAlerts: number
}

export type EvaluationView = {
  readonly statement: string
  readonly heldOutSeeds: ReadonlyArray<number>
  readonly naive: ToolMetrics
  readonly opsroom: ToolMetrics
}

export type EvaluationRow = {
  readonly label: string
  readonly naive: string
  readonly opsroom: string
}

export const MISSING_EVALUATION_TEXT =
  'No stored evaluation results yet. Run npm run evaluate.'

const NULL_TOKEN = 'n/a'

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

// Reads only an own property, so inherited keys such as __proto__ are ignored.
const field = (obj: Record<string, unknown>, key: string): unknown =>
  Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined

const isCount = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0

const isRatio = (v: unknown): v is number | null =>
  v === null || (typeof v === 'number' && Number.isFinite(v))

const parseTool = (raw: unknown): ToolMetrics | null => {
  if (!isRecord(raw)) return null
  const recall = field(raw, 'recall')
  const falseActionRate = field(raw, 'falseActionRate')
  const meanLeadTime = field(raw, 'meanLeadTime')
  const signalsPerPeriodAction = field(raw, 'signalsPerPeriodAction')
  const signalsPerPeriodAll = field(raw, 'signalsPerPeriodAll')
  const total = field(raw, 'stockoutLabelsTotal')
  const early = field(raw, 'stockoutLabelsSignalledEarly')
  const falseAlerts = field(raw, 'spikeConsumptionShiftFalseAlerts')
  if (
    !isRatio(recall) ||
    !isRatio(falseActionRate) ||
    !isRatio(meanLeadTime) ||
    !isRatio(signalsPerPeriodAction) ||
    !isRatio(signalsPerPeriodAll) ||
    !isCount(total) ||
    !isCount(early) ||
    !isCount(falseAlerts) ||
    early > total
  ) {
    return null
  }
  return {
    recall,
    falseActionRate,
    meanLeadTime,
    signalsPerPeriodAction,
    signalsPerPeriodAll,
    stockoutLabelsTotal: total,
    stockoutLabelsSignalledEarly: early,
    spikeConsumptionShiftFalseAlerts: falseAlerts,
  }
}

// Seeds are only displayed, so any non-empty list of integers is accepted.
// The 101 to 120 range is enforced by the synth harness, not here.
export const parseEvaluation = (raw: unknown): EvaluationView | null => {
  if (!isRecord(raw)) return null
  const statement = field(raw, 'statement')
  const seeds = field(raw, 'heldOutSeeds')
  const metrics = field(raw, 'metrics')
  if (typeof statement !== 'string') return null
  if (!Array.isArray(seeds) || seeds.length === 0) return null
  const heldOutSeeds: number[] = []
  for (const s of seeds as ReadonlyArray<unknown>) {
    if (typeof s !== 'number' || !Number.isInteger(s)) return null
    heldOutSeeds.push(s)
  }
  if (!isRecord(metrics)) return null
  const naive = parseTool(field(metrics, 'naive'))
  const opsroom = parseTool(field(metrics, 'cyberstride'))
  if (naive === null || opsroom === null) return null
  return { statement, heldOutSeeds, naive, opsroom }
}

const fixed = (value: number | null): string => {
  if (value === null) return NULL_TOKEN
  const text = value.toFixed(4)
  return /^-0\.0*$/.test(text) ? text.slice(1) : text
}

const count = (value: number): string => String(value === 0 ? 0 : value)

export const evaluationRows = (
  view: EvaluationView,
): ReadonlyArray<EvaluationRow> => {
  const n = view.naive
  const o = view.opsroom
  return [
    { label: 'Recall', naive: fixed(n.recall), opsroom: fixed(o.recall) },
    {
      label: 'False action rate',
      naive: fixed(n.falseActionRate),
      opsroom: fixed(o.falseActionRate),
    },
    {
      label: 'Mean lead time (periods)',
      naive: fixed(n.meanLeadTime),
      opsroom: fixed(o.meanLeadTime),
    },
    {
      label: 'Signals per period (action)',
      naive: fixed(n.signalsPerPeriodAction),
      opsroom: fixed(o.signalsPerPeriodAction),
    },
    {
      label: 'Signals per period (all)',
      naive: fixed(n.signalsPerPeriodAll),
      opsroom: fixed(o.signalsPerPeriodAll),
    },
    {
      label: 'Stockouts signalled early / total',
      naive: `${count(n.stockoutLabelsSignalledEarly)} / ${count(n.stockoutLabelsTotal)}`,
      opsroom: `${count(o.stockoutLabelsSignalledEarly)} / ${count(o.stockoutLabelsTotal)}`,
    },
    {
      label: 'Spike consumptionShift false alerts',
      naive: count(n.spikeConsumptionShiftFalseAlerts),
      opsroom: count(o.spikeConsumptionShiftFalseAlerts),
    },
  ]
}

export const seedsText = (seeds: ReadonlyArray<number>): string => {
  if (seeds.length === 0) return 'Held-out seeds: none'
  const consecutive = seeds.every((s, i) => i === 0 || s === seeds[i - 1] + 1)
  if (consecutive && seeds.length > 1) {
    return `Held-out seeds: ${seeds[0]} to ${seeds[seeds.length - 1]}`
  }
  return `Held-out seeds: ${seeds.join(', ')}`
}

export const MISSING_SEEDS_TEXT = seedsText(
  Array.from({ length: 20 }, (_, i) => 101 + i),
)

export const SYNTHETIC_LABEL = 'Synthetic data. Not clinical advice.'

export type EvaluationPanelData = {
  readonly rows: ReadonlyArray<EvaluationRow>
  readonly seedsText: string
  readonly statement: string
  readonly missingText: string | null
}

export const evaluationPanelProps = (
  view: EvaluationView | null,
): EvaluationPanelData =>
  view === null
    ? {
        rows: [],
        seedsText: MISSING_SEEDS_TEXT,
        statement: SYNTHETIC_LABEL,
        missingText: MISSING_EVALUATION_TEXT,
      }
    : {
        rows: evaluationRows(view),
        seedsText: seedsText(view.heldOutSeeds),
        statement: view.statement,
        missingText: null,
      }
