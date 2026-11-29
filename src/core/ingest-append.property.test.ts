import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { stateArb, validReportArb } from './arbitraries'
import { ingest } from './index'
import type { ReportEvent } from './types'

const keyOf = (r: ReportEvent): string => `${r.facilityId}\u0000${r.commodityId}`

// Feature: cyberstride, Property 3: Accepted reports append exactly one, and series stay independent
describe('Property 3: Accepted reports append exactly one, and series stay independent', () => {
  it('appends exactly one report to its Series and leaves every other Series untouched', () => {
    // **Validates: Requirements 2.2, 3.1, 3.2, 3.3, 3.4**
    fc.assert(
      fc.property(stateArb, validReportArb(), fc.integer({ min: 1, max: 20 }), (state, base, gap) => {
        const key = keyOf(base)
        const before = state.series.get(key)
        const lastReport = before?.reports[before.reports.length - 1]
        const report: ReportEvent =
          lastReport === undefined ? base : { ...base, period: lastReport.period + gap }

        const after = ingest(state, report)

        const beforeCount = before?.reports.length ?? 0
        const updated = after.series.get(key)
        expect(updated).toBeDefined()
        expect(updated!.reports.length).toBe(beforeCount + 1)
        if (before === undefined) expect(updated!.reports.length).toBe(1)

        const stored = updated!.reports[updated!.reports.length - 1]!
        expect({
          facilityId: stored.facilityId,
          commodityId: stored.commodityId,
          period: stored.period,
          stockOnHand: stored.stockOnHand,
          consumed: stored.consumed,
          received: stored.received,
        }).toEqual({
          facilityId: report.facilityId,
          commodityId: report.commodityId,
          period: report.period,
          stockOnHand: report.stockOnHand,
          consumed: report.consumed,
          received: report.received,
        })

        expect(after.series.size).toBe(before === undefined ? state.series.size + 1 : state.series.size)
        for (const [k, v] of state.series) {
          if (k === key) continue
          expect(after.series.get(k)).toBe(v)
          expect(after.series.get(k)).toEqual(v)
        }
      }),
      { numRuns: 200 },
    )
  })

  it('leaves state unchanged for a report ignored by period', () => {
    fc.assert(
      fc.property(stateArb, validReportArb(), fc.nat({ max: 20 }), (state, base, back) => {
        const before = state.series.get(keyOf(base))
        const lastReport = before?.reports[before.reports.length - 1]
        fc.pre(lastReport !== undefined)
        const report: ReportEvent = { ...base, period: Math.max(0, lastReport!.period - back) }
        expect(ingest(state, report)).toBe(state)
      }),
      { numRuns: 100 },
    )
  })
})
