import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb, reportStreamArb } from './arbitraries'
import { replaySeriesAt } from './filter'
import { emptyState, ingest, signalsAt } from './index'
import type { Config, ReportEvent, State } from './types'

// 0 to 1,000 reports: up to 25 concatenated streams of up to 40 reports each.
const longSequenceArb: fc.Arbitrary<ReadonlyArray<ReportEvent>> = fc
  .array(reportStreamArb, { minLength: 0, maxLength: 25 })
  .map((streams) => streams.flat())

const foldRecording = (
  sequence: ReadonlyArray<ReportEvent>,
  config: Config,
): { state: State; accepted: ReadonlyArray<ReportEvent> } => {
  let state = emptyState()
  const accepted: ReportEvent[] = []
  for (const report of sequence) {
    const next = ingest(state, report, config)
    if (next !== state) accepted.push(report)
    state = next
  }
  return { state, accepted }
}

describe('replay', () => {
  // Feature: cyberstride, Property 22: Ingesting a sequence once equals replaying only its accepted reports in order
  it('Property 22: ingesting a sequence equals replaying only its accepted reports', () => {
    // **Validates: Requirements 24.4**
    fc.assert(
      fc.property(longSequenceArb, configArb, (sequence, config) => {
        const { state, accepted } = foldRecording(sequence, config)
        const replayed = accepted.reduce(
          (s, r) => ingest(s, r, config),
          emptyState(),
        )
        expect(replayed).toEqual(state)

        const last = accepted.reduce((m, r) => Math.max(m, r.period), 0)
        const periods = [last, Math.floor(last / 2), Math.max(0, last - 1), 0, last + 3]
        for (const p of periods) {
          expect(signalsAt(replayed, p, config)).toEqual(signalsAt(state, p, config))
        }
      }),
      { numRuns: 100 },
    )
  })

  // Feature: cyberstride, Property 22: Ingesting a sequence once equals replaying only its accepted reports in order
  it('Property 22: replaySeriesAt at the last period equals the live Series from ingest', () => {
    // **Validates: Requirements 24.4**
    fc.assert(
      fc.property(longSequenceArb, configArb, (sequence, config) => {
        const { state } = foldRecording(sequence, config)
        for (const series of state.series.values()) {
          const lastReport = series.reports[series.reports.length - 1]
          const lastPeriod = lastReport === undefined ? 0 : lastReport.period
          expect(replaySeriesAt(series, lastPeriod, config)).toEqual(series)
        }
      }),
      { numRuns: 100 },
    )
  })
})
