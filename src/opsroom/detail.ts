import { defaultConfig } from '../core/config'
import { signalKey } from '../core/escalation'
import type { EscalationResult, Level, LifecycleState } from '../core/escalation'
import { forecastConsumption, periodsOfStock } from '../core/filter'
import type { Signal, SignalKind, State } from '../core/types'
import type { Dataset } from '../synth/generate'
import { chartModel, textAlternative } from './chart'
import type { ChartModel } from './chart'
import { pad3 } from './simulation'
import { seriesTrace } from './trace'
import type { Trace } from './trace'

export type Selection =
  | {
      readonly kind: 'signal'
      readonly facilityId: string
      readonly commodityId: string
      readonly signalKind: SignalKind
    }
  | { readonly kind: 'facility'; readonly facilityId: string }
  | null

export type ResolvedSelection = {
  readonly facilityId: string
  readonly commodityId: string
  readonly signal: Signal | null
}

// Series key format is defined in core/types.ts (State.series comment).
const seriesKeyOf = (facilityId: string, commodityId: string): string =>
  `${facilityId}\u0000${commodityId}`

const matches = (s: Signal, facilityId: string, commodityId: string): boolean =>
  s.facilityId === facilityId && s.commodityId === commodityId

export const resolveSelection = (
  sel: Selection,
  dataset: Dataset,
  signals: ReadonlyArray<Signal>,
): ResolvedSelection | null => {
  if (sel === null) {
    return null
  }
  if (!dataset.facilities.some((f) => f.id === sel.facilityId)) {
    return null
  }
  if (sel.kind === 'signal') {
    const signal =
      signals.find(
        (s) =>
          matches(s, sel.facilityId, sel.commodityId) && s.kind === sel.signalKind,
      ) ?? null
    return { facilityId: sel.facilityId, commodityId: sel.commodityId, signal }
  }
  const first = signals.find((s) => s.facilityId === sel.facilityId)
  if (first !== undefined) {
    return { facilityId: first.facilityId, commodityId: first.commodityId, signal: first }
  }
  const commodity = dataset.commodities[0]
  if (commodity === undefined) {
    return null
  }
  return { facilityId: sel.facilityId, commodityId: commodity.id, signal: null }
}

export const signalSelectedFlags = (
  sel: Selection,
  signals: ReadonlyArray<Signal>,
): ReadonlyArray<boolean> =>
  signals.map(
    (s) =>
      sel !== null &&
      sel.kind === 'signal' &&
      sel.facilityId === s.facilityId &&
      sel.commodityId === s.commodityId &&
      sel.signalKind === s.kind,
  )

export const facilitySelectedFlags = (
  sel: Selection,
  dataset: Dataset,
): ReadonlyArray<boolean> =>
  dataset.facilities.map(
    (f) => sel !== null && sel.kind === 'facility' && sel.facilityId === f.id,
  )

const sameSelection = (a: Selection, b: Selection): boolean => {
  if (a === null || b === null) {
    return a === b
  }
  if (a.kind === 'facility' && b.kind === 'facility') {
    return a.facilityId === b.facilityId
  }
  if (a.kind === 'signal' && b.kind === 'signal') {
    return (
      a.facilityId === b.facilityId &&
      a.commodityId === b.commodityId &&
      a.signalKind === b.signalKind
    )
  }
  return false
}

export const toggleSelection = (
  current: Selection,
  next: NonNullable<Selection>,
): Selection => (sameSelection(current, next) ? null : next)

export const DETAIL_EMPTY_TEXT = 'Select a signal or a facility to see its detail.'

export const selectionForCard = (
  signals: ReadonlyArray<Signal>,
  index: number,
): NonNullable<Selection> | null => {
  const s = signals[index]
  if (s === undefined) {
    return null
  }
  return {
    kind: 'signal',
    facilityId: s.facilityId,
    commodityId: s.commodityId,
    signalKind: s.kind,
  }
}

export const selectionForFacility = (
  dataset: Dataset,
  index: number,
): NonNullable<Selection> | null => {
  const f = dataset.facilities[index]
  return f === undefined ? null : { kind: 'facility', facilityId: f.id }
}

export type WhyLine = { readonly text: string; readonly quiet: boolean }

/**
 * Trailing run of Spike_Reports at the end of the trace. Censored points are
 * skipped and do not break the run, because the filter ignores censored reports.
 */
const trailingSpikeRun = (trace: Trace): number => {
  let run = 0
  for (let i = trace.points.length - 1; i >= 0; i--) {
    const p = trace.points[i]
    if (p === undefined || p.censored) {
      continue
    }
    if (p.classAfter !== 'transientSpike') {
      break
    }
    run += 1
  }
  return run
}

const spikeCount = (trace: Trace): number =>
  trace.points.filter((p) => !p.censored && p.classAfter === 'transientSpike').length

const signalText = (signal: Signal, trace: Trace): string => {
  const cfg = defaultConfig
  switch (signal.kind) {
    case 'stockout':
      return 'Reported stock is zero. Reports made at zero stock are left out of the baseline.'
    case 'stockoutRisk': {
      const pos = signal.periodsOfStock === null ? 'n/a' : signal.periodsOfStock.toFixed(1)
      return `At the forecast consumption rate, stock covers about ${pos} periods, less than the ${cfg.leadTimePeriods} periods of lead time. This is a forecast.`
    }
    case 'silent': {
      const last = trace.points[trace.points.length - 1]
      const lastPeriod =
        last !== undefined ? last.period : signal.raisedPeriod - cfg.silencePeriods
      return `No report has arrived since period ${pad3(lastPeriod)}. A missing report is not an event, so the facility is tracked as silent.`
    }
    case 'consumptionShift':
      return `Consumption stayed above the control band for ${cfg.persistK} reports in a row. This points to a possible change in demand.`
    case 'dataQuality':
      return `A report's stock does not equal previous stock plus received minus consumed, within a tolerance of ${cfg.balanceTolerance}. Check the reported figures.`
  }
}

export const whyLines = (
  resolved: ResolvedSelection,
  trace: Trace,
  signals: ReadonlyArray<Signal>,
): ReadonlyArray<WhyLine> => {
  const mine = signals.filter((s) => matches(s, resolved.facilityId, resolved.commodityId))
  const lines: WhyLine[] = mine.map((s) => ({ text: signalText(s, trace), quiet: false }))
  const spikes = spikeCount(trace)
  const hasShift = mine.some((s) => s.kind === 'consumptionShift')
  if (spikes >= 1 && !hasShift) {
    const text =
      trace.series.seriesClass === 'transientSpike'
        ? `Watched quietly, no alert. Consumption has been above the control band for ${trailingSpikeRun(trace)} report(s). ${defaultConfig.persistK} in a row are needed to confirm a shift.`
        : `Watched quietly, no alert. ${spikes} earlier report(s) went above the control band and then returned to normal.`
    lines.push({ text, quiet: true })
  }
  if (mine.length === 0 && spikes === 0) {
    lines.push({
      text:
        trace.points.length === 0
          ? 'No report has arrived yet for this series.'
          : 'No active signal. Consumption is inside the control band.',
      quiet: false,
    })
  }
  return lines
}

export type StockFact = { readonly label: string; readonly value: string }

export const stockFacts = (
  resolved: ResolvedSelection,
  trace: Trace,
): ReadonlyArray<StockFact> => {
  const latest = trace.points[trace.points.length - 1]
  const pos = periodsOfStock(trace.series, defaultConfig)
  return [
    { label: 'Stock on hand', value: latest === undefined ? 'n/a' : String(latest.stockOnHand) },
    {
      label: 'Periods of stock',
      value: pos === null ? 'n/a' : `${pos.toFixed(1)} periods`,
    },
    {
      label: 'Forecast consumption',
      value:
        latest === undefined
          ? 'n/a'
          : `${forecastConsumption(trace.series, defaultConfig).toFixed(1)} per period`,
    },
    { label: 'Last report', value: latest === undefined ? 'n/a' : `P${pad3(latest.period)}` },
    { label: 'Owner', value: `Facility ${resolved.facilityId}` },
  ]
}

export type EscalationViewModel = {
  readonly stateLabel: 'Open' | 'Acknowledged' | 'Resolved'
  readonly levelLabel: 'LGA logistics officer' | 'State store officer'
  readonly overdueLabel: string | null
  readonly canAcknowledge: boolean
}

const STATE_LABELS: Readonly<Record<LifecycleState, EscalationViewModel['stateLabel']>> = {
  open: 'Open',
  acknowledged: 'Acknowledged',
  resolved: 'Resolved',
}

const LEVEL_LABELS: Readonly<Record<Level, EscalationViewModel['levelLabel']>> = {
  0: 'LGA logistics officer',
  1: 'State store officer',
}

export const escalationViewModel = (
  result: EscalationResult | null,
): EscalationViewModel | null => {
  if (result === null) {
    return null
  }
  return {
    stateLabel: STATE_LABELS[result.state],
    levelLabel: LEVEL_LABELS[result.level],
    overdueLabel: result.overdue ? 'Overdue' : null,
    canAcknowledge: result.state === 'open',
  }
}

export type DetailContent = {
  readonly title: string
  readonly model: ChartModel
  readonly alt: string
  readonly why: ReadonlyArray<WhyLine>
  readonly facts: ReadonlyArray<StockFact>
  readonly noActiveSignalText: string | null
  readonly escalation: EscalationViewModel | null
  readonly signalKey: string | null
}

export const detailContent = (
  resolved: ResolvedSelection | null,
  state: State,
  signals: ReadonlyArray<Signal>,
  period: number,
  escalation: EscalationResult | null = null,
): DetailContent | null => {
  if (resolved === null) {
    return null
  }
  const { facilityId, commodityId } = resolved
  const trace = seriesTrace(
    state.series.get(seriesKeyOf(facilityId, commodityId)),
    facilityId,
    commodityId,
    period,
  )
  const anyActive = signals.some((s) => matches(s, facilityId, commodityId))
  return {
    title: `Facility ${facilityId}, commodity ${commodityId}`,
    model: chartModel(trace, period),
    alt: textAlternative(trace, facilityId, commodityId, period),
    why: whyLines(resolved, trace, signals),
    facts: stockFacts(resolved, trace),
    noActiveSignalText:
      resolved.signal === null && !anyActive ? 'No active signal for this series.' : null,
    escalation: escalationViewModel(escalation),
    signalKey: resolved.signal === null ? null : signalKey(resolved.signal),
  }
}

export type SummaryCounts = {
  readonly normal: number
  readonly watched: number
  readonly action: number
  readonly advisory: number
}

export const summaryCounts = (
  state: State,
  signals: ReadonlyArray<Signal>,
  period: number,
): SummaryCounts => {
  const withSignal = new Set(signals.map((s) => seriesKeyOf(s.facilityId, s.commodityId)))
  let normal = 0
  let watched = 0
  for (const series of state.series.values()) {
    const trace = seriesTrace(series, series.facilityId, series.commodityId, period)
    if (trace.points.length === 0) {
      continue
    }
    const cls = trace.series.seriesClass
    if (cls === 'normal' && !withSignal.has(seriesKeyOf(series.facilityId, series.commodityId))) {
      normal += 1
    } else if (cls === 'transientSpike') {
      watched += 1
    }
  }
  return {
    normal,
    watched,
    action: signals.filter((s) => s.tier === 'action').length,
    advisory: signals.filter((s) => s.tier === 'advisory').length,
  }
}

export const summaryText = (c: SummaryCounts): string => {
  const spike = c.watched === 1 ? 'spike' : 'spikes'
  const action = c.action === 1 ? 'signal' : 'signals'
  const advisory = c.advisory === 1 ? 'signal' : 'signals'
  return `${c.normal} series normal, ${c.watched} ${spike} watched, ${c.action} action ${action}, ${c.advisory} advisory ${advisory}`
}
