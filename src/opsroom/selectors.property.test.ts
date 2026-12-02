import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { defaultConfig } from '../core/config'
import { escalate, signalKey as coreSignalKey } from '../core/escalation'
import type { AckEvent, Observation } from '../core/escalation'
import type { Signal, SignalKind, Tier } from '../core/types'
import type { Dataset } from '../synth/generate'
import type { ResolvedSelection } from './detail'
import {
  escalationView,
  facilityCells,
  hexLabel,
  newSignalCount,
  queueCards,
  selectedEscalation,
} from './selectors'

const kinds: ReadonlyArray<SignalKind> = [
  'stockout',
  'stockoutRisk',
  'silent',
  'consumptionShift',
  'dataQuality',
]
const tiers: ReadonlyArray<Tier> = ['action', 'advisory']

// Dataset facilities use F0..F5. Signals also draw F6 and F7, which are unknown.
const knownIds: ReadonlyArray<string> = ['F0', 'F1', 'F2', 'F3', 'F4', 'F5']
const signalFacilityIds: ReadonlyArray<string> = [...knownIds, 'F6', 'F7']
const commodityIds: ReadonlyArray<string> = ['C0', 'C1', 'C2']

const signalArb: fc.Arbitrary<Signal> = fc.record({
  facilityId: fc.constantFrom(...signalFacilityIds),
  commodityId: fc.constantFrom(...commodityIds),
  kind: fc.constantFrom(...kinds),
  tier: fc.constantFrom(...tiers),
  periodsOfStock: fc.option(
    fc.double({ min: 0, max: 1000, noNaN: true }),
    { nil: null },
  ),
  raisedPeriod: fc.integer({ min: 0, max: 100 }),
})

const signalsArb: fc.Arbitrary<ReadonlyArray<Signal>> = fc.array(signalArb, {
  maxLength: 40,
})

const facilitiesArb: fc.Arbitrary<Dataset['facilities']> = fc
  .uniqueArray(fc.constantFrom(...knownIds), { maxLength: knownIds.length })
  .chain((ids) =>
    fc.tuple(
      ...ids.map((id) =>
        fc
          .option(fc.constantFrom('Alpha', 'Beta', 'Gamma', 'F-label'), {
            nil: undefined,
          })
          .map((label) => (label === undefined ? { id } : { id, label })),
      ),
    ),
  )

const datasetFor = (facilities: Dataset['facilities']): Dataset => ({
  seed: 1,
  facilities,
  commodities: [{ id: 'C0', label: 'Commodity' }],
  periodCount: 1,
  reports: [],
  faultLabels: [],
})

// Escalation inputs. A small pool of signals (2 facilities x 2 kinds) so the same
// key recurs across periods and forms multi-period Episodes.
const poolSignals: ReadonlyArray<Signal> = ['F0', 'F1'].flatMap((facilityId) =>
  (['stockout', 'silent'] as const).map(
    (kind): Signal => ({
      facilityId,
      commodityId: 'C0',
      kind,
      tier: 'action',
      periodsOfStock: 1,
      raisedPeriod: 0,
    }),
  ),
)
const poolKeys: ReadonlyArray<string> = poolSignals.map(coreSignalKey)

type EscalationCase = {
  readonly history: ReadonlyArray<Observation>
  readonly acks: ReadonlyArray<AckEvent>
  readonly period: number
}

const escalationCaseArb: fc.Arbitrary<EscalationCase> = fc
  .record({
    steps: fc.array(
      fc.record({
        gap: fc.integer({ min: 1, max: 3 }),
        signals: fc.subarray([...poolSignals]),
      }),
      { minLength: 1, maxLength: 14 },
    ),
    first: fc.integer({ min: 0, max: 2 }),
    ackSeeds: fc.array(
      fc.record({
        key: fc.oneof(
          { weight: 8, arbitrary: fc.constantFrom(...poolKeys) },
          { weight: 1, arbitrary: fc.constant('unknown-key') },
        ),
        period: fc.nat({ max: 60 }),
      }),
      { maxLength: 8 },
    ),
    periodPick: fc.nat({ max: 1000 }),
  })
  .map(({ steps, first, ackSeeds, periodPick }) => {
    let p = first
    const history: Observation[] = steps.map((s, i) => {
      if (i > 0) p += s.gap
      return { period: p, signals: s.signals }
    })
    const last = p
    // Periods span below and above the reading period and beyond the history.
    const acks: AckEvent[] = ackSeeds.map((a) => ({
      type: 'ack',
      signalKey: a.key,
      period: a.period % (last + 4),
    }))
    return { history, acks, period: periodPick % (last + 4) }
  })

describe('selector properties', () => {
  // Feature: opsroom-panels, Property 1: Facility cells partition the signals
  // **Validates: Requirements 1.1, 1.2, 1.3, 1.5, 1.6**
  it('partitions signals across facility cells in dataset order', () => {
    fc.assert(
      fc.property(facilitiesArb, signalsArb, (facilities, signals) => {
        const cells = facilityCells(datasetFor(facilities), signals)

        expect(cells.map((c) => c.id)).toEqual(facilities.map((f) => f.id))
        for (const c of cells) {
          expect(Number.isInteger(c.actionCount)).toBe(true)
          expect(Number.isInteger(c.advisoryCount)).toBe(true)
          expect(c.actionCount).toBeGreaterThanOrEqual(0)
          expect(c.advisoryCount).toBeGreaterThanOrEqual(0)
        }

        const known = new Set(facilities.map((f) => f.id))
        const expectedAction = signals.filter(
          (s) => known.has(s.facilityId) && s.tier === 'action',
        ).length
        const expectedAdvisory = signals.filter(
          (s) => known.has(s.facilityId) && s.tier === 'advisory',
        ).length
        const sum = (pick: (c: (typeof cells)[number]) => number): number =>
          cells.reduce((acc, c) => acc + pick(c), 0)
        expect(sum((c) => c.actionCount)).toBe(expectedAction)
        expect(sum((c) => c.advisoryCount)).toBe(expectedAdvisory)
      }),
      { numRuns: 100 },
    )
  })

  // Feature: opsroom-panels, Property 2: Hex label reports the counts
  // **Validates: Requirements 2.1, 2.2, 2.3, 2.4**
  it('reports the counts in the hex label', () => {
    // Labels are alphanumeric with no spaces, like generator facility ids.
    // The checked phrases all contain spaces, so a label cannot fake one.
    const labelArb = fc.stringMatching(/^[A-Za-z0-9]{1,8}$/)
    const countArb = fc.integer({ min: 0, max: 1000 })

    fc.assert(
      fc.property(labelArb, countArb, countArb, (label, n, m) => {
        const text = hexLabel(label, n, m)

        expect(text.startsWith(`Facility ${label}`)).toBe(true)
        expect(text.includes('no signals')).toBe(n === 0 && m === 0)

        const checks: ReadonlyArray<readonly [string, number]> = [
          ['action', n],
          ['advisory', m],
        ]
        for (const [word, count] of checks) {
          if (count > 0) {
            expect(text.includes(`${count} ${word} signal`)).toBe(true)
            expect(text.includes(`${count} ${word} signals`)).toBe(
              count !== 1,
            )
          } else {
            expect(text.includes(`${word} signal`)).toBe(false)
          }
        }
      }),
      { numRuns: 100 },
    )
  })

  // Feature: opsroom-panels, Property 3: Queue cards preserve order and carry labels
  // **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6**
  it('preserves order and carries labels on queue cards', () => {
    fc.assert(
      fc.property(signalsArb, (signals) => {
        const before = structuredClone(signals)
        const cards = queueCards(signals)

        // The input is not mutated.
        expect(signals).toEqual(before)

        expect(cards.length).toBe(signals.length)

        const kindByLabel = new Map<string, SignalKind>()
        cards.forEach((card, i) => {
          const signal = signals[i]
          expect(card.signal).toEqual(signal)
          expect(card.kindLabel.length).toBeGreaterThan(0)
          expect(card.tierLabel).toBe(
            signal.tier === 'action' ? 'ACTION' : 'ADVISORY',
          )
          if (signal.periodsOfStock === null) {
            expect(card.stockText).toBe('n/a')
          } else {
            expect(card.stockText).not.toBe('n/a')
            expect(card.stockText.endsWith(' periods')).toBe(true)
          }

          // Distinct kinds never share a kind label.
          const seenKind = kindByLabel.get(card.kindLabel)
          if (seenKind === undefined) {
            kindByLabel.set(card.kindLabel, signal.kind)
          } else {
            expect(seenKind).toBe(signal.kind)
          }
        })
      }),
      { numRuns: 100 },
    )
  })

  // Feature: opsroom-panels, Property 4: New-signal count is bounded and consistent
  // **Validates: Requirements 7.1, 7.2**
  it('counts new signals within bounds and independent of order', () => {
    // Tiny id pools (2 x 2 x 2 = 8 keys) so keys collide often.
    const smallSignalArb: fc.Arbitrary<Signal> = fc.record({
      facilityId: fc.constantFrom('F0', 'F1'),
      commodityId: fc.constantFrom('C0', 'C1'),
      kind: fc.constantFrom<SignalKind>('stockout', 'silent'),
      tier: fc.constantFrom(...tiers),
      periodsOfStock: fc.option(fc.double({ min: 0, max: 1000, noNaN: true }), {
        nil: null,
      }),
      raisedPeriod: fc.integer({ min: 0, max: 100 }),
    })
    const listArb = fc.array(smallSignalArb, { maxLength: 20 })

    fc.assert(
      fc.property(
        listArb,
        listArb,
        fc.shuffledSubarray(Array.from({ length: 20 }, (_, i) => i), {
          minLength: 20,
          maxLength: 20,
        }),
        (current, previous, order) => {
          const n = newSignalCount(current, previous)

          // Bounded integer.
          expect(Number.isInteger(n)).toBe(true)
          expect(n).toBeGreaterThanOrEqual(0)
          expect(n).toBeLessThanOrEqual(current.length)

          // Null previous list.
          expect(newSignalCount(current, null)).toBe(0)

          // Equal lists.
          expect(newSignalCount(current, current)).toBe(0)

          // Empty previous list.
          expect(newSignalCount(current, [])).toBe(current.length)

          // Reordered previous list.
          const reordered = order
            .filter((i) => i < previous.length)
            .map((i) => previous[i])
          expect(reordered.length).toBe(previous.length)
          expect(newSignalCount(current, reordered)).toBe(n)
        },
      ),
      { numRuns: 100 },
    )
  })
})

describe('escalation selector properties', () => {
  // Feature: opsroom-escalation, Property 2: Scrub consistency (selector matches filtered escalate)
  // **Validates: Requirements 3.2, 4.1**
  it('escalationView equals escalate on the filtered history and acks, and is prefix-consistent', () => {
    let nonEmpty = 0
    let laterAcks = 0
    let scrubbed = 0

    fc.assert(
      fc.property(escalationCaseArb, ({ history, acks, period }) => {
        const view = escalationView(history, acks, period)

        // Check 1: matches escalate on the filtered inputs.
        const expected = escalate(
          history.filter((o) => o.period <= period),
          acks.filter((a) => a.period <= period),
          period,
          defaultConfig,
        )
        expect(view).toEqual(expected)

        // Check 2: scrub consistency. Later history and acks never change the view.
        const lastPeriod = history[history.length - 1].period
        if (period < lastPeriod) {
          scrubbed += 1
          const prefixHistory = history.filter((o) => o.period <= period)
          const prefixAcks = acks.filter((a) => a.period <= period)
          expect(view).toEqual(escalationView(prefixHistory, prefixAcks, period))
        }

        if (view.length > 0) nonEmpty += 1
        if (acks.some((a) => a.period > period)) laterAcks += 1
      }),
      { numRuns: 200 },
    )

    // Non-vacuity.
    expect(nonEmpty).toBeGreaterThan(0)
    expect(laterAcks).toBeGreaterThan(0)
    expect(scrubbed).toBeGreaterThan(0)
  })

  // Feature: opsroom-escalation, Property 6: Selector purity
  // **Validates: Requirements 3.1, 3.2**
  it('escalationView is pure: equal inputs give equal outputs and inputs are not mutated', () => {
    fc.assert(
      fc.property(escalationCaseArb, ({ history, acks, period }) => {
        // Two deeply-equal copies of the inputs, plus snapshots taken before any call.
        const historyA = structuredClone(history)
        const acksA = structuredClone(acks)
        const historyB = structuredClone(history)
        const acksB = structuredClone(acks)
        const historySnapshot = structuredClone(history)
        const acksSnapshot = structuredClone(acks)

        const viewA = escalationView(historyA, acksA, period)
        const viewB = escalationView(historyB, acksB, period)

        // Equal inputs give deeply equal output.
        expect(viewA).toEqual(viewB)

        // Inputs, including their elements, are unchanged by the calls.
        expect(historyA).toEqual(historySnapshot)
        expect(acksA).toEqual(acksSnapshot)
        expect(historyB).toEqual(historySnapshot)
        expect(acksB).toEqual(acksSnapshot)
        historyA.forEach((o, i) => {
          expect(o).toEqual(historySnapshot[i])
          expect(o.signals).toEqual(historySnapshot[i].signals)
        })
        acksA.forEach((a, i) => expect(a).toEqual(acksSnapshot[i]))
      }),
      { numRuns: 100 },
    )
  })

  // Feature: opsroom-escalation, Property 7: Selected escalation matches by signal key or is null
  // **Validates: Requirements 3.1, 3.2**
  it('selectedEscalation returns the unique view entry matching the signal key, else null', () => {
    // Not in the pool, so its key never appears in a view.
    const unknownSignal: Signal = {
      facilityId: 'F9',
      commodityId: 'C9',
      kind: 'stockout',
      tier: 'action',
      periodsOfStock: 1,
      raisedPeriod: 0,
    }
    const signalOf = (s: Signal | null): ResolvedSelection => ({
      facilityId: 'F0',
      commodityId: 'C0',
      signal: s,
    })
    const selectionArb: fc.Arbitrary<ResolvedSelection | null> = fc.oneof(
      fc.constant(null),
      fc.constant(signalOf(null)),
      fc.constantFrom(...poolSignals).map((s) => signalOf(s)),
      fc.constant(signalOf(unknownSignal)),
    )

    let matched = 0
    let unmatchedNull = 0
    let signalNotInView = 0

    fc.assert(
      fc.property(
        escalationCaseArb,
        selectionArb,
        ({ history, acks, period }, resolved) => {
          const view = escalationView(history, acks, period)
          const result = selectedEscalation(view, resolved)

          // Uniqueness: at most one view entry per key.
          expect(new Set(view.map((r) => r.signalKey)).size).toBe(view.length)

          if (resolved === null || resolved.signal === null) {
            expect(result).toBeNull()
            unmatchedNull += 1
            return
          }

          const key = coreSignalKey(resolved.signal)
          const matches = view.filter((r) => r.signalKey === key)
          expect(matches.length).toBeLessThanOrEqual(1)

          if (matches.length === 1) {
            expect(result).toBe(matches[0])
            matched += 1
          } else {
            expect(result).toBeNull()
            unmatchedNull += 1
            signalNotInView += 1
          }
        },
      ),
      { numRuns: 200 },
    )

    // Non-vacuity.
    expect(matched).toBeGreaterThan(0)
    expect(unmatchedNull).toBeGreaterThan(0)
    expect(signalNotInView).toBeGreaterThan(0)
  })
})
