import type { Config, Signal } from './types'
import { defaultConfig } from './config'

export type Observation = {
  readonly period: number
  readonly signals: ReadonlyArray<Signal>
}

export type AckEvent = {
  readonly type: 'ack'
  readonly signalKey: string
  readonly period: number
}

export type LifecycleState = 'open' | 'acknowledged' | 'resolved'
export type Level = 0 | 1

export type EscalationResult = {
  readonly signalKey: string
  readonly facilityId: string
  readonly commodityId: string
  readonly kind: Signal['kind']
  readonly state: LifecycleState
  readonly level: Level
  readonly overdue: boolean
  readonly openedPeriod: number
  readonly ackPeriod: number | null
}

export const signalKey = (signal: Signal): string =>
  JSON.stringify([signal.facilityId, signal.commodityId, signal.kind])

type Episode = {
  readonly signalKey: string
  readonly facilityId: string
  readonly commodityId: string
  readonly kind: Signal['kind']
  readonly openedPeriod: number
  endPeriod: number | null
  lastPresentPeriod: number
}

const isNonNegInt = (x: unknown): x is number =>
  typeof x === 'number' && Number.isInteger(x) && x >= 0

const isAck = (x: unknown): x is AckEvent => {
  if (typeof x !== 'object' || x === null) return false
  const o = x as Record<string, unknown>
  return o.type === 'ack' && typeof o.signalKey === 'string' && isNonNegInt(o.period)
}

// Steps 1 to 10 of design.md. Never throws: malformed input is filtered or yields [].
export const escalate = (
  history: ReadonlyArray<Observation>,
  acks: ReadonlyArray<unknown>,
  currentPeriod: number,
  config: Config = defaultConfig,
): ReadonlyArray<EscalationResult> => {
  // Step 1: validate scalars.
  if (!Number.isSafeInteger(currentPeriod) || currentPeriod < 0) return []
  if (!isNonNegInt(config.escalateAfterPeriods) || !isNonNegInt(config.ackGracePeriods)) {
    return []
  }
  if (!Array.isArray(history)) return []

  // Step 2: clean the History. The validity and <= currentPeriod filter runs first, and
  // the duplicate check runs on the survivors (R1.8: invalid periods are removed first).
  const valid: Observation[] = []
  for (const obs of history) {
    if (typeof obs !== 'object' || obs === null) continue
    const p: unknown = obs.period
    if (typeof p !== 'number' || !Number.isSafeInteger(p) || p < 0 || p > currentPeriod) continue
    valid.push(obs)
  }
  const counts = new Map<number, number>()
  for (const obs of valid) counts.set(obs.period, (counts.get(obs.period) ?? 0) + 1)
  const kept = valid
    .filter((obs) => counts.get(obs.period) === 1)
    .sort((a, b) => a.period - b.period)

  // Steps 3 and 4: collapse to key sets and walk once to find the latest Episode per key.
  const latest = new Map<string, Episode>()
  for (const obs of kept) {
    const present = new Map<string, Signal>()
    const signals: unknown = obs.signals
    if (Array.isArray(signals)) {
      for (const s of signals as ReadonlyArray<Signal>) {
        if (typeof s !== 'object' || s === null) continue
        const k = signalKey(s)
        if (!present.has(k)) present.set(k, s)
      }
    }
    for (const [k, s] of present) {
      const ep = latest.get(k)
      if (ep !== undefined && ep.endPeriod === null) {
        ep.lastPresentPeriod = obs.period
      } else {
        latest.set(k, {
          signalKey: k,
          facilityId: s.facilityId,
          commodityId: s.commodityId,
          kind: s.kind,
          openedPeriod: obs.period,
          endPeriod: null,
          lastPresentPeriod: obs.period,
        })
      }
    }
    for (const [k, ep] of latest) {
      if (ep.endPeriod === null && !present.has(k)) ep.endPeriod = obs.period
    }
  }

  // Step 5: keep the smallest valid ack period per Episode.
  const ackByKey = new Map<string, number>()
  for (const raw of acks) {
    if (!isAck(raw)) continue
    const ep = latest.get(raw.signalKey)
    if (ep === undefined) continue
    if (raw.period < ep.openedPeriod) continue
    if (ep.endPeriod !== null && raw.period >= ep.endPeriod) continue
    if (raw.period > currentPeriod) continue
    const prev = ackByKey.get(raw.signalKey)
    if (prev === undefined || raw.period < prev) ackByKey.set(raw.signalKey, raw.period)
  }

  // Steps 6 to 9 and 10 (build).
  const results: EscalationResult[] = []
  for (const ep of latest.values()) {
    const ackPeriod = ackByKey.get(ep.signalKey) ?? null
    const resolved = ep.endPeriod !== null
    const state: LifecycleState = resolved
      ? 'resolved'
      : ackPeriod !== null
        ? 'acknowledged'
        : 'open'
    const evalPeriod = resolved ? ep.lastPresentPeriod : currentPeriod
    // The level at any earlier period p <= evalPeriod is never higher than at
    // evalPeriod, so evaluating once there equals a running maximum.
    let escalated: boolean
    if (ackPeriod === null || ackPeriod > evalPeriod) {
      escalated = evalPeriod - ep.openedPeriod > config.escalateAfterPeriods
    } else {
      escalated =
        evalPeriod - ackPeriod > config.ackGracePeriods ||
        ackPeriod - ep.openedPeriod > config.escalateAfterPeriods
    }
    const level: Level = escalated ? 1 : 0
    results.push({
      signalKey: ep.signalKey,
      facilityId: ep.facilityId,
      commodityId: ep.commodityId,
      kind: ep.kind,
      state,
      level,
      overdue: !resolved && level === 1,
      openedPeriod: ep.openedPeriod,
      ackPeriod,
    })
  }

  // Step 10: sort ascending by signalKey in UTF-16 code-unit order.
  return results.sort((a, b) => (a.signalKey < b.signalKey ? -1 : a.signalKey > b.signalKey ? 1 : 0))
}
