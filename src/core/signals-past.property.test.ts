import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb, reportStreamArb } from './arbitraries'
import { defaultConfig } from './config'
import { emptyState, ingest, signalsAt } from './index'
import type { Config, ReportEvent, State } from './types'

const fold = (stream: ReadonlyArray<ReportEvent>, config: Config): State =>
  stream.reduce((state, report) => ingest(state, report, config), emptyState())

describe('signalsAt past Reading_Period', () => {
  // Feature: cyberstride, Property 20: Reading a past period uses only reports at or before it
  // **Validates: Requirements 23.1, 23.2, 23.3, 23.4, 23.5**
  it('signals at p from the full state equal signals at p from a state built only from reports <= p', () => {
    fc.assert(
      fc.property(reportStreamArb, configArb, fc.integer({ min: 0, max: 70 }), (stream, config, p) => {
        const full = fold(stream, config)
        // Per R23.3 the comparison uses Accepted_Reports: `early` is built from the
        // reports stored in `full` (already validated, de-duplicated and ordered) with
        // period <= p, not from the raw stream.
        const early = [...full.series.values()]
          .flatMap((s) => s.reports.filter((r) => r.period <= p))
          .reduce((state, report) => ingest(state, report, config), emptyState())

        const snapshot = structuredClone(full)
        const fromFull = signalsAt(full, p, config)
        const fromEarly = signalsAt(early, p, config)

        expect(fromFull).toEqual(fromEarly)
        expect(full).toEqual(snapshot)
      }),
      { numRuns: 200 },
    )
  })

  // Feature: cyberstride, Property 20: Reading a past period uses only reports at or before it
  // **Validates: Requirements 23.4**
  it('invalid Reading_Periods return [] without throwing and leave the State unchanged', () => {
    const invalid: ReadonlyArray<unknown> = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -1,
      2.5,
      null,
      undefined,
      '3',
      Number.MAX_SAFE_INTEGER + 2,
    ]
    fc.assert(
      fc.property(reportStreamArb, configArb, fc.constantFrom(...invalid), (stream, config, bad) => {
        const state = fold(stream, config)
        const snapshot = structuredClone(state)
        let result: unknown
        expect(() => {
          result = signalsAt(state, bad as number, config)
        }).not.toThrow()
        expect(result).toEqual([])
        expect(state).toEqual(snapshot)
      }),
      { numRuns: 100 },
    )
  })

  // Feature: cyberstride, Property 20: Reading a past period uses only reports at or before it
  // **Validates: Requirements 23.1, 23.5**
  it('a valid Reading_Period below every stored period returns []', () => {
    fc.assert(
      fc.property(reportStreamArb, fc.integer({ min: 0, max: 70 }), (stream, p) => {
        const state = fold(stream, defaultConfig)
        const periods = [...state.series.values()].flatMap((s) => s.reports.map((r) => r.period))
        fc.pre(periods.length > 0)
        const below = Math.min(...periods) - 1
        fc.pre(below >= 0)
        expect(signalsAt(state, Math.min(p, below), defaultConfig)).toEqual([])
      }),
      { numRuns: 100 },
    )
  })
})
