import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { stateArb, validReportArb } from './arbitraries'
import { ingest } from './index'
import type { ReportEvent } from './types'

// Feature: cyberstride, Property 2: Duplicate and out-of-order reports are ignored
describe('Property 2: Duplicate and out-of-order reports are ignored', () => {
  it('ignores reports whose period is <= the Series last stored period', () => {
    // **Validates: Requirements 2.1, 2.3, 2.4**
    fc.assert(
      fc.property(
        stateArb,
        fc.nat({ max: 1000 }),
        fc.constantFrom('identical', 'samePeriodDifferent', 'lower', 'zero'),
        validReportArb(),
        fc.nat({ max: 1000 }),
        (state, pick, mode, values, deltaSeed) => {
          const all = [...state.series.values()]
          fc.pre(all.length > 0)
          const series = all[pick % all.length]
          const last = series.reports[series.reports.length - 1]
          fc.pre(last !== undefined)

          let report: ReportEvent
          if (mode === 'identical') {
            report = { ...last }
          } else if (mode === 'samePeriodDifferent') {
            report = {
              ...values,
              facilityId: last.facilityId,
              commodityId: last.commodityId,
              period: last.period,
            }
          } else if (mode === 'zero') {
            report = {
              ...values,
              facilityId: last.facilityId,
              commodityId: last.commodityId,
              period: 0,
            }
          } else {
            report = {
              ...values,
              facilityId: last.facilityId,
              commodityId: last.commodityId,
              period: deltaSeed % (last.period + 1),
            }
          }

          const storedBefore = structuredClone(series.reports)
          const result = ingest(state, report)

          expect(result).toEqual(state)
          const after = result.series.get(`${last.facilityId}\u0000${last.commodityId}`)
          expect(after?.reports).toEqual(storedBefore)
        },
      ),
      { numRuns: 200 },
    )
  })
})
