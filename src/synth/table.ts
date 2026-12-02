import type { KindBreakdown, MissedClassCount, ToolAggregate } from './evaluate'
import type { TuningResult } from './tune'

// Pure: no I/O, no Node API, no clock, no randomness (R21.6, R21.7).
// Rows are pipe-separated cells ` | ` with a header row. Numbers follow Open
// Question 13: toFixed(4) for non-count numbers, plain integers for counts,
// `n/a` for null, and -0 written as 0.

const METRIC_HEADERS: ReadonlyArray<string> = [
  'false action rate',
  'false action series / eligible',
  'recall',
  'early / total',
  'signals per period (action)',
  'signals per period (all)',
  'false action by kind',
  'missed stockouts',
]

const count = (n: number): string => String(n === 0 ? 0 : n)

const fixed = (n: number | null): string => {
  if (n === null) return 'n/a'
  const text = n.toFixed(4)
  return Number(text) === 0 ? (0).toFixed(4) : text
}

const byKindCell = (breakdown: ReadonlyArray<KindBreakdown>): string => {
  const parts = breakdown
    .filter(
      (b) =>
        b.signals.clean !== 0 ||
        b.signals.spike !== 0 ||
        b.series.clean !== 0 ||
        b.series.spike !== 0,
    )
    .map(
      (b) =>
        `${b.kind} signals ${count(b.signals.clean)}/${count(b.signals.spike)} series ${count(b.series.clean)}/${count(b.series.spike)}`,
    )
  return parts.length === 0 ? '-' : parts.join('; ')
}

const missedClassCell = (m: MissedClassCount): string => {
  const base = `${m.missedClass}=${count(m.count)}`
  const nonZero = (m.kinds ?? []).filter((k) => k.count !== 0)
  if (nonZero.length === 0) return base
  return `${base} (${nonZero.map((k) => `${k.kind} ${count(k.count)}`).join(', ')})`
}

const missedCell = (missed: ReadonlyArray<MissedClassCount>): string =>
  missed.map(missedClassCell).join('; ')

const metricCells = (a: ToolAggregate): string[] => [
  fixed(a.falseActionRate),
  `${count(a.falseActionSeriesCount)} / ${count(a.falseActionEligibleCount)}`,
  fixed(a.recall),
  `${count(a.stockoutLabelsSignalledEarly)} / ${count(a.stockoutLabelsTotal)}`,
  fixed(a.signalsPerPeriodAction),
  fixed(a.signalsPerPeriodAll),
  byKindCell(a.falseActionByKind),
  missedCell(a.missedStockouts),
]

const row = (cells: ReadonlyArray<string>): string => cells.join(' | ')

const coreValue = (value: number | undefined): string =>
  value === undefined ? 'default' : fixed(value).replace(/\.?0+$/, '') || '0'

export const formatTuningTable = (
  tuning: TuningResult,
  maxFalseActionRate: number,
): string => {
  const lines: string[] = []

  lines.push('Cyberstride candidates')
  lines.push(row(['index', 'alpha', 'kSigma', 'persistK', ...METRIC_HEADERS]))
  tuning.perCandidate.forEach((entry, i) => {
    const core = entry.candidate.core
    lines.push(
      row([
        count(i),
        coreValue(core.alpha),
        coreValue(core.kSigma),
        coreValue(core.persistK),
        ...metricCells(entry.cyberstride),
      ]),
    )
  })

  lines.push('')
  lines.push('Naive candidates')
  lines.push(
    row([
      'index',
      'naiveStockLevel',
      'naiveConsumptionLimit',
      ...METRIC_HEADERS,
    ]),
  )
  tuning.perNaiveCandidate.forEach((entry, i) => {
    lines.push(
      row([
        count(i),
        coreValue(entry.candidate.naiveStockLevel),
        coreValue(entry.candidate.naiveConsumptionLimit),
        ...metricCells(entry.naive),
      ]),
    )
  })

  lines.push('')
  const limit = String(maxFalseActionRate)
  const sel = tuning.selected
  lines.push(
    sel === null
      ? `selected: none (no Cyberstride candidate satisfied maxFalseActionRate ${limit})`
      : `selected: alpha=${coreValue(sel.core.alpha)}, kSigma=${coreValue(sel.core.kSigma)}, persistK=${coreValue(sel.core.persistK)}`,
  )
  const selNaive = tuning.selectedNaive
  lines.push(
    selNaive === null
      ? `selectedNaive: none (no Naive_Candidate satisfied maxFalseActionRate ${limit})`
      : `selectedNaive: naiveStockLevel=${coreValue(selNaive.naiveStockLevel)}, naiveConsumptionLimit=${coreValue(selNaive.naiveConsumptionLimit)}`,
  )

  return lines.join('\n') + '\n'
}
