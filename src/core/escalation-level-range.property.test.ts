import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb } from './arbitraries'
import { escalate } from './escalation'
import type { Observation } from './escalation'
import type { Signal } from './types'

type Triple = readonly [string, string, Signal['kind']]

const POOL: ReadonlyArray<Triple> = [
  ['f1', 'c1', 'stockout'],
  ['f1', 'c2', 'silent'],
  ['f2', 'c1', 'consumptionShift'],
  ['f2', 'c2', 'stockoutRisk'],
]

const keyOf = (t: Triple): string => JSON.stringify([t[0], t[1], t[2]])

const signalOf = (t: Triple, period: number): Signal => ({
  facilityId: t[0],
  commodityId: t[1],
  kind: t[2],
  tier: 'action',
  periodsOfStock: null,
  raisedPeriod: period,
})

type RawObservation = { readonly period: number; readonly idx: ReadonlyArray<number> }

const toHistory = (raw: ReadonlyArray<RawObservation>): ReadonlyArray<Observation> =>
  raw.map((o) => ({
    period: o.period,
    signals: o.idx.map((i) => signalOf(POOL[i] as Triple, o.period)),
  }))

const validObservationArb: fc.Arbitrary<RawObservation> = fc.record({
  period: fc.integer({ min: 0, max: 30 }),
  idx: fc.array(fc.integer({ min: 0, max: POOL.length - 1 }), { maxLength: 6 }),
})

const anyObservationArb: fc.Arbitrary<RawObservation> = fc.oneof(
  { weight: 12, arbitrary: validObservationArb },
  {
    weight: 1,
    arbitrary: fc.record({
      period: fc.constantFrom(-1, 1.5, Number.NaN),
      idx: fc.array(fc.integer({ min: 0, max: POOL.length - 1 }), { maxLength: 3 }),
    }),
  },
)

// Valid acks mostly land inside episodes (periods 0..35); junk acks are ignored by escalate.
const ackArb: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 6, arbitrary: fc.record({
    type: fc.constant('ack'),
    signalKey: fc.constantFrom(...POOL.map(keyOf)),
    period: fc.integer({ min: 0, max: 35 }),
  }) },
  { weight: 1, arbitrary: fc.constantFrom<unknown>(
    null,
    3,
    'x',
    {},
    { type: 'nack', signalKey: 'k', period: 1 },
    { type: 'ack', signalKey: 'unknown', period: 2 },
    { type: 'ack', signalKey: keyOf(POOL[0] as Triple), period: -1 },
  ) },
)

describe('escalate level range and termination', () => {
  // Feature: escalation, Property 3: Level is always 0 or 1, and eventually resolved-or-overdue
  // **Validates: Requirements 7.4, 10.3, 10.4**
  it('level is always 0 or 1, including for huge or invalid currentPeriod', () => {
    const currentPeriodArb: fc.Arbitrary<number> = fc.oneof(
      { weight: 6, arbitrary: fc.integer({ min: 0, max: 60 }) },
      { weight: 2, arbitrary: fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }) },
      { weight: 1, arbitrary: fc.constantFrom(Number.MAX_SAFE_INTEGER, -1, 1.5, Number.NaN) },
    )
    fc.assert(
      fc.property(
        fc.array(anyObservationArb, { maxLength: 15 }),
        fc.array(ackArb, { maxLength: 8 }),
        currentPeriodArb,
        configArb,
        (raw, acks, currentPeriod, config) => {
          const out = escalate(toHistory(raw), acks, currentPeriod, config)
          for (const r of out) {
            expect([0, 1]).toContain(r.level)
          }
        },
      ),
      { numRuns: 300 },
    )
  })

  // Feature: escalation, Property 3: Level is always 0 or 1, and eventually resolved-or-overdue
  // **Validates: Requirements 7.4, 10.3, 10.4**
  it('every result is resolved or overdue once currentPeriod is far past every opening', () => {
    fc.assert(
      fc.property(
        fc.array(validObservationArb, { maxLength: 15 }),
        fc.array(ackArb, { maxLength: 8 }),
        configArb,
        fc.integer({ min: 0, max: 20 }),
        (raw, acks, config, extra) => {
          const maxPeriod = raw.reduce((m, o) => Math.max(m, o.period), 0)
          const esc = config.escalateAfterPeriods
          const grace = config.ackGracePeriods
          const currentPeriod = maxPeriod + esc + grace + 1 + extra
          const out = escalate(toHistory(raw), acks, currentPeriod, config)
          for (const r of out) {
            // Sanity check of the precondition, not a filter.
            expect(r.openedPeriod).toBeLessThan(currentPeriod - esc - grace)
            expect(r.state === 'resolved' || r.overdue).toBe(true)
          }
        },
      ),
      { numRuns: 300 },
    )
  })
})
