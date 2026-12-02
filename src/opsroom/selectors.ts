import { defaultConfig } from '../core/config'
import { escalate, signalKey as buildSignalKey } from '../core/escalation'
import type { AckEvent, EscalationResult, Observation } from '../core/escalation'
import type { Signal, SignalKind } from '../core/types'
import type { Dataset } from '../synth/generate'
import type { ResolvedSelection } from './detail'
import { pad3 } from './simulation'

export type FacilityCell = {
  readonly id: string
  readonly label: string
  readonly actionCount: number
  readonly advisoryCount: number
  readonly ariaLabel: string
}

export type QueueCard = {
  readonly signal: Signal
  readonly kindLabel: string
  readonly tierLabel: 'ACTION' | 'ADVISORY'
  readonly stockText: string
}

const plural = (n: number): string => (n === 1 ? 'signal' : 'signals')

export const hexLabel = (
  label: string,
  actionCount: number,
  advisoryCount: number,
): string => {
  if (actionCount <= 0 && advisoryCount <= 0) {
    return `Facility ${label}, no signals`
  }
  const parts: string[] = [`Facility ${label}`]
  if (actionCount > 0) {
    parts.push(`${actionCount} action ${plural(actionCount)}`)
  }
  if (advisoryCount > 0) {
    parts.push(`${advisoryCount} advisory ${plural(advisoryCount)}`)
  }
  return parts.join(', ')
}

export const facilityCells = (
  dataset: Dataset,
  signals: ReadonlyArray<Signal>,
): ReadonlyArray<FacilityCell> => {
  const counts = new Map<string, { action: number; advisory: number }>()
  for (const f of dataset.facilities) {
    counts.set(f.id, { action: 0, advisory: 0 })
  }
  for (const s of signals) {
    const c = counts.get(s.facilityId)
    if (c === undefined) continue
    if (s.tier === 'action') c.action += 1
    else if (s.tier === 'advisory') c.advisory += 1
  }
  return dataset.facilities.map((f) => {
    const c = counts.get(f.id)
    const actionCount = c === undefined ? 0 : c.action
    const advisoryCount = c === undefined ? 0 : c.advisory
    const label = f.label ?? f.id
    return {
      id: f.id,
      label,
      actionCount,
      advisoryCount,
      ariaLabel: hexLabel(label, actionCount, advisoryCount),
    }
  })
}

const KIND_LABELS: Readonly<Record<SignalKind, string>> = {
  stockout: 'Stockout',
  stockoutRisk: 'Stockout risk',
  silent: 'Silent facility',
  consumptionShift: 'Consumption shift',
  dataQuality: 'Data quality',
}

export const queueCards = (
  signals: ReadonlyArray<Signal>,
): ReadonlyArray<QueueCard> =>
  signals.map((signal) => ({
    signal,
    kindLabel: KIND_LABELS[signal.kind],
    tierLabel: signal.tier === 'action' ? 'ACTION' : 'ADVISORY',
    stockText:
      signal.periodsOfStock === null
        ? 'n/a'
        : signal.periodsOfStock.toFixed(1) + ' periods',
  }))

const signalKey = (s: Signal): string =>
  `${s.facilityId}\u0000${s.commodityId}\u0000${s.kind}`

export const newSignalCount = (
  current: ReadonlyArray<Signal>,
  previous: ReadonlyArray<Signal> | null,
): number => {
  if (previous === null) return 0
  const seen = new Set<string>(previous.map(signalKey))
  let count = 0
  for (const s of current) {
    if (!seen.has(signalKey(s))) count += 1
  }
  return count
}

export const announcement = (count: number, period: number): string =>
  count > 0 ? `${count} new ${plural(count)} at period ${pad3(period)}` : ''

export const emptyMessage = (period: number): string =>
  `All series normal. No signals at period ${pad3(period)}.`

export const escalationView = (
  history: ReadonlyArray<Observation>,
  acks: ReadonlyArray<AckEvent>,
  period: number,
): ReadonlyArray<EscalationResult> =>
  escalate(
    history.filter((o) => o.period <= period),
    acks.filter((a) => a.period <= period),
    period,
    defaultConfig,
  )

export const selectedEscalation = (
  view: ReadonlyArray<EscalationResult>,
  resolved: ResolvedSelection | null,
): EscalationResult | null => {
  if (resolved === null || resolved.signal === null) return null
  const key = buildSignalKey(resolved.signal)
  return view.find((r) => r.signalKey === key) ?? null
}
