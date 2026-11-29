import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb, reportStreamArb, stateArb, validReportArb } from './arbitraries'
import { emptyState, ingest, signalsAt } from './index'
import type { Config, ReportEvent, Signal, State } from './types'

// Independent oracle: expected dataQuality raisedPeriods per Series at a Reading_Period.
const expectedDq = (
  state: State,
  period: number,
  config: Config,
): ReadonlyMap<string, number> => {
  const out = new Map<string, number>()
  for (const series of state.series.values()) {
    const reports = series.reports.filter((r) => r.period <= period)
    const L = reports[reports.length - 1]
    const P = reports[reports.length - 2]
    if (L === undefined || P === undefined) continue
    if (P.period !== L.period - 1) continue
    const diff = Math.abs(L.stockOnHand - (P.stockOnHand + L.received - L.consumed))
    if (diff > config.balanceTolerance) {
      out.set(`${series.facilityId}\u0000${series.commodityId}`, L.period)
    }
  }
  return out
}

const actualDq = (signals: ReadonlyArray<Signal>): ReadonlyMap<string, number[]> => {
  const out = new Map<string, number[]>()
  for (const s of signals) {
    if (s.kind !== 'dataQuality') continue
    const key = `${s.facilityId}\u0000${s.commodityId}`
    out.set(key, [...(out.get(key) ?? []), s.raisedPeriod])
  }
  return out
}

const checkAt = (state: State, period: number, config: Config): void => {
  const expected = expectedDq(state, period, config)
  const actual = actualDq(signalsAt(state, period, config))
  expect(new Set(actual.keys())).toEqual(new Set(expected.keys()))
  for (const [key, raised] of actual) {
    expect(raised).toEqual([expected.get(key)])
  }
}

type Kind = 'balanced' | 'exact' | 'above' | 'gap'

const stepArb = fc.record({
  kind: fc.constantFrom<Kind>('balanced', 'exact', 'above', 'gap', 'balanced', 'exact', 'above'),
  gap: fc.integer({ min: 2, max: 4 }),
  received: fc.integer({ min: 0, max: 50 }),
  consumed: fc.integer({ min: 0, max: 80 }),
  negative: fc.boolean(),
  startStock: fc.integer({ min: 0, max: 100 }),
})

// Single Series with deliberately crafted consecutive/gap pairs. Integer quantities and an
// integer tolerance keep the differences exactly representable.
const craftedArb = fc
  .record({
    cfg: configArb,
    tol: fc.integer({ min: 0, max: 5 }),
    steps: fc.array(stepArb, { minLength: 1, maxLength: 12 }),
    startPeriod: fc.integer({ min: 0, max: 5 }),
    first: fc.integer({ min: 0, max: 100 }),
  })
  .map(({ cfg, tol, steps, startPeriod, first }) => {
    const config: Config = { ...cfg, balanceTolerance: tol }
    let state = emptyState()
    const base = { facilityId: 'F1', commodityId: 'C1' }
    let period = startPeriod
    let stock = first
    state = ingest(
      state,
      { ...base, period, stockOnHand: stock, consumed: 0, received: 0 },
      config,
    )
    const kinds: Kind[] = []
    for (const s of steps) {
      period += s.kind === 'gap' ? s.gap : 1
      const received = s.received
      const consumed = Math.min(s.consumed, stock + received)
      const expected = stock + received - consumed
      const mag = s.kind === 'exact' ? tol : s.kind === 'above' ? tol + 1 : 0
      const next = s.kind === 'gap' ? s.startStock : s.negative && expected - mag >= 0 ? expected - mag : expected + mag
      const report: ReportEvent = { ...base, period, stockOnHand: next, consumed, received }
      state = ingest(state, report, config)
      stock = next
      kinds.push(s.kind)
    }
    return { state, config, lastPeriod: period }
  })

describe('signals dataQuality property', () => {
  // Feature: cyberstride, Property 18: Data quality is raised exactly when consecutive-period stock is unbalanced
  // **Validates: Requirements 20.1, 20.2, 20.3, 20.4, 20.5, 20.6, 20.7**
  it('matches the independent balance oracle for arbitrary states and periods', () => {
    fc.assert(
      fc.property(
        stateArb,
        configArb,
        fc.integer({ min: 0, max: 70 }),
        (state, config, period) => {
          checkAt(state, period, config)
        },
      ),
      { numRuns: 200 },
    )
  })

  // Feature: cyberstride, Property 18: Data quality is raised exactly when consecutive-period stock is unbalanced
  // **Validates: Requirements 20.1, 20.2, 20.3, 20.4, 20.5, 20.6, 20.7**
  it('matches the oracle for streams ingested with a generated config', () => {
    fc.assert(
      fc.property(reportStreamArb, configArb, fc.integer({ min: 0, max: 70 }), (stream, config, period) => {
        const state = stream.reduce((s, r) => ingest(s, r, config), emptyState())
        checkAt(state, period, config)
      }),
      { numRuns: 200 },
    )
  })

  // Feature: cyberstride, Property 18: Data quality is raised exactly when consecutive-period stock is unbalanced
  // **Validates: Requirements 20.1, 20.2, 20.3, 20.4, 20.5, 20.6, 20.7**
  it('handles differences equal to, just above tolerance, and period gaps, at every reading period', () => {
    fc.assert(
      fc.property(craftedArb, ({ state, config, lastPeriod }) => {
        for (let p = 0; p <= lastPeriod + 2; p++) {
          checkAt(state, p, config)
        }
      }),
      { numRuns: 200 },
    )
  })

  // Feature: cyberstride, Property 18: Data quality is raised exactly when consecutive-period stock is unbalanced
  // **Validates: Requirements 20.1, 20.5, 20.6, 20.7**
  it('clears an earlier signal once a later balanced or gap-skipped report is the latest', () => {
    fc.assert(
      fc.property(
        validReportArb({ facilityId: 'F1', commodityId: 'C1', maxPeriod: 30 }),
        fc.integer({ min: 0, max: 5 }),
        fc.integer({ min: 0, max: 5 }),
        fc.boolean(),
        fc.integer({ min: 0, max: 50 }),
        (r0, tolerance, extra, gapSkip, laterStock) => {
          const config: Config = {
            ...({
              alpha: 0.3, kSigma: 3, persistK: 3, warmupReports: 3, minSd: 1,
              minConsumption: 1, leadTimePeriods: 2, silencePeriods: 3,
              balanceTolerance: tolerance, escalateAfterPeriods: 2, ackGracePeriods: 2,
            } satisfies Config),
          }
          const consumed = 0
          const received = 0
          const bad: ReportEvent = {
            ...r0,
            period: r0.period + 1,
            stockOnHand: r0.stockOnHand + tolerance + 1 + extra,
            consumed,
            received,
          }
          const later: ReportEvent = gapSkip
            ? { ...r0, period: bad.period + 2, stockOnHand: laterStock, consumed: 0, received: 0 }
            : { ...r0, period: bad.period + 1, stockOnHand: bad.stockOnHand, consumed: 0, received: 0 }
          let state = ingest(ingest(ingest(emptyState(), r0, config), bad, config), later, config)
          const atBad = actualDq(signalsAt(state, bad.period, config))
          expect(atBad.get('F1\u0000C1')).toEqual([bad.period])
          const atLater = actualDq(signalsAt(state, later.period, config))
          expect(atLater.has('F1\u0000C1')).toBe(false)
          state = ingest(state, later, config)
          checkAt(state, later.period, config)
        },
      ),
      { numRuns: 100 },
    )
  })
})
