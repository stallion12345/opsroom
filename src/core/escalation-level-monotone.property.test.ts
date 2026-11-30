import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb } from './arbitraries'
import { escalate } from './escalation'
import type { AckEvent, EscalationResult, Observation } from './escalation'
import type { Signal } from './types'

type Triple = readonly [string, string, Signal['kind']]
type RawObs = { readonly period: number; readonly idx: ReadonlyArray<number> }

const POOL: ReadonlyArray<Triple> = [
  ['f1', 'c1', 'stockout'],
  ['f1', 'c2', 'silent'],
  ['f2', 'c1', 'consumptionShift'],
  ['f2', 'c2', 'stockoutRisk'],
]

const refKey = (t: Triple): string => JSON.stringify([t[0], t[1], t[2]])

const signalOf = (t: Triple, raised: number): Signal => ({
  facilityId: t[0],
  commodityId: t[1],
  kind: t[2],
  tier: 'action',
  periodsOfStock: null,
  raisedPeriod: raised,
})

const rawObsArb: fc.Arbitrary<RawObs> = fc.record({
  period: fc.integer({ min: 0, max: 30 }),
  idx: fc.array(fc.integer({ min: 0, max: POOL.length - 1 }), { maxLength: 4 }),
})

const historyArb: fc.Arbitrary<ReadonlyArray<RawObs>> = fc.array(rawObsArb, { maxLength: 12 })

// Ack periods reach 36 so that an ack can become valid exactly at N + 1 (N <= 35).
const acksArb: fc.Arbitrary<ReadonlyArray<AckEvent>> = fc.array(
  fc.record({
    type: fc.constant('ack' as const),
    signalKey: fc.constantFrom(...POOL.map(refKey)),
    period: fc.integer({ min: 0, max: 36 }),
  }),
  { maxLength: 6 },
)

const toHistory = (raw: ReadonlyArray<RawObs>): ReadonlyArray<Observation> =>
  raw.map((o) => ({
    period: o.period,
    signals: o.idx.map((i) => signalOf(POOL[i] as Triple, o.period)),
  }))

const byKey = (rs: ReadonlyArray<EscalationResult>): Map<string, EscalationResult> =>
  new Map(rs.map((r) => [r.signalKey, r]))

describe('escalate', () => {
  // Feature: escalation, Property 9: Level is non-decreasing in Current_Period for an unresolved Episode
  // **Validates: Requirements 10.9**
  it('level at N + 1 >= level at N for keys unresolved at both, with the History ending at or before N', () => {
    let level1Cases = 0
    let ackAtNextCases = 0
    let comparedCases = 0
    fc.assert(
      fc.property(historyArb, acksArb, fc.integer({ min: 0, max: 5 }), configArb, (raw, acks, extra, config) => {
        const maxObs = raw.reduce((m, o) => Math.max(m, o.period), 0)
        const n = maxObs + extra
        const history = toHistory(raw)
        const atN = byKey(escalate(history, acks, n, config))
        const atN1 = escalate(history, acks, n + 1, config)
        for (const r1 of atN1) {
          const r0 = atN.get(r1.signalKey)
          if (r0 === undefined || r0.state === 'resolved' || r1.state === 'resolved') continue
          comparedCases += 1
          expect(r1.level).toBeGreaterThanOrEqual(r0.level)
        }
        if (atN1.some((r) => r.level === 1)) level1Cases += 1
        if (atN1.some((r) => r.ackPeriod === n + 1)) ackAtNextCases += 1
      }),
      { numRuns: 300 },
    )
    expect(comparedCases).toBeGreaterThan(0)
    expect(level1Cases).toBeGreaterThan(0)
    expect(ackAtNextCases).toBeGreaterThan(0)
  })

  // Feature: escalation, Property 9: Level is non-decreasing in Current_Period for an unresolved Episode
  // **Validates: Requirements 10.9**
  it('level at N + 1 >= level at N for the same unresolved Episode, with N drawn freely', () => {
    let level1Cases = 0
    let ackAtNextCases = 0
    let comparedCases = 0
    fc.assert(
      fc.property(historyArb, acksArb, fc.integer({ min: 0, max: 35 }), configArb, (raw, acks, n, config) => {
        const history = toHistory(raw)
        const atN = byKey(escalate(history, acks, n, config))
        const atN1 = escalate(history, acks, n + 1, config)
        for (const r1 of atN1) {
          const r0 = atN.get(r1.signalKey)
          if (r0 === undefined || r0.state === 'resolved' || r1.state === 'resolved') continue
          // The property is stated per Episode. If an Observation at N + 1 closed the Episode
          // seen at N and opened a new one, openedPeriod differs and the two levels belong to
          // different Episodes, so such pairs are not comparable. This is the faithful reading.
          if (r0.openedPeriod !== r1.openedPeriod) continue
          comparedCases += 1
          expect(r1.level).toBeGreaterThanOrEqual(r0.level)
        }
        if (atN1.some((r) => r.level === 1)) level1Cases += 1
        if (atN1.some((r) => r.ackPeriod === n + 1)) ackAtNextCases += 1
      }),
      { numRuns: 300 },
    )
    expect(comparedCases).toBeGreaterThan(0)
    expect(level1Cases).toBeGreaterThan(0)
    expect(ackAtNextCases).toBeGreaterThan(0)
  })
})
