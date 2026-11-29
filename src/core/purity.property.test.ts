import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb, invalidReportArb, reportStreamArb, stateArb, validReportArb } from './arbitraries'
import { ingest, signalsAt } from './index'
import type { ReportEvent, Series } from './types'

const periodArb: fc.Arbitrary<number> = fc.oneof(
  { weight: 8, arbitrary: fc.integer({ min: 0, max: 70 }) },
  {
    weight: 2,
    arbitrary: fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, -1, 2.5),
  },
)

const anyReportArb: fc.Arbitrary<ReportEvent> = fc.oneof(validReportArb(), invalidReportArb)

describe('ingest and signalsAt purity', () => {
  // Feature: cyberstride, Property 21: ingest and signalsAt are pure and deterministic
  // **Validates: Requirements 24.1, 24.2**
  it('Property 21: ingest and signalsAt are pure and deterministic', () => {
    fc.assert(
      fc.property(
        stateArb,
        reportStreamArb,
        anyReportArb,
        periodArb,
        configArb,
        (baseState, stream, report, period, config) => {
          // Use a state that may also have the report's series already populated.
          const state = stream.reduce((s, r) => ingest(s, r, config), baseState)

          const stateSnap = structuredClone(state)
          const reportSnap = structuredClone(report)
          const configSnap = structuredClone(config)

          // ingest: no throw, deterministic, no input mutation.
          let first
          let second
          expect(() => {
            first = ingest(state, report, config)
          }).not.toThrow()
          expect(state).toEqual(stateSnap)
          expect(report).toEqual(reportSnap)
          expect(config).toEqual(configSnap)

          expect(() => {
            second = ingest(structuredClone(state), structuredClone(report), structuredClone(config))
          }).not.toThrow()
          expect(second).toEqual(first)

          const again = ingest(state, report, config)
          expect(again).toEqual(first)
          expect(state).toEqual(stateSnap)
          expect(report).toEqual(reportSnap)

          // Accepted reports yield fresh State and Map with no shared mutable references.
          const out = first as unknown as typeof state
          if (out !== state) {
            expect(out.series).not.toBe(state.series)
            const key = [...out.series.keys()].find(
              (k) => out.series.get(k) !== state.series.get(k),
            )
            expect(key).toBeDefined()
            const before = state.series.get(key as string)
            const after = out.series.get(key as string)!
            expect(after).not.toBe(before)
            if (before !== undefined) expect(after.reports).not.toBe(before.reports)
            // Mutating the returned Map must not touch the input Map.
            const probe = out.series as Map<string, Series>
            probe.set('__probe__', after)
            probe.delete(key as string)
            expect(state).toEqual(stateSnap)
          }

          // signalsAt: no throw, deterministic, no input mutation.
          let s1
          let s2
          expect(() => {
            s1 = signalsAt(state, period, config)
          }).not.toThrow()
          expect(state).toEqual(stateSnap)
          expect(config).toEqual(configSnap)
          expect(() => {
            s2 = signalsAt(structuredClone(state), period, structuredClone(config))
          }).not.toThrow()
          expect(s2).toEqual(s1)
          expect(signalsAt(state, period, config)).toEqual(s1)
          expect(state).toEqual(stateSnap)
        },
      ),
      { numRuns: 100 },
    )
  })

  // Feature: cyberstride, Property 21: ingest and signalsAt are pure and deterministic
  it('Property 21: vitest toEqual compares Maps by entries', () => {
    expect(new Map([['a', 1]])).toEqual(new Map([['a', 1]]))
    expect(new Map([['a', 1]])).not.toEqual(new Map([['a', 2]]))
    expect(new Map([['a', 1]])).not.toEqual(new Map([['b', 1]]))
  })
})
