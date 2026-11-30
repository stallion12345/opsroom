import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { defaultConfig } from '../core/config'
import { seriesArb } from '../core/arbitraries'
import { emptySeries, stepSeries } from '../core/filter'
import { seriesTrace } from './trace'

// Feature: opsroom-detail, Property 3: Band agrees with the filter
// Validates: Requirements 1.3, 2.3
// Note: seriesArb mixes spikes and jumps into its steps, so breaches, transient
// spikes and confirmed shifts all occur across the 100 runs.
describe('Property 3: Band agrees with the filter', () => {
  it('band presence and breach class match an independent replay', () => {
    fc.assert(
      fc.property(seriesArb(defaultConfig), fc.integer({ min: 0, max: 150 }), (source, period) => {
        const trace = seriesTrace(source, source.facilityId, source.commodityId, period)
        const used = source.reports.filter((r) => r.period <= period)
        expect(trace.points).toHaveLength(used.length)

        let before = emptySeries(source.facilityId, source.commodityId)
        used.forEach((report, i) => {
          const point = trace.points[i]
          const expectBand =
            before.baseline !== null && before.nonCensoredCount >= defaultConfig.warmupReports
          expect(point !== undefined && point.band !== null).toBe(expectBand)
          if (point !== undefined && report.stockOnHand !== 0) {
            if (point.band !== null) {
              const breached = report.consumed > point.band.upper
              const flagged =
                point.classAfter === 'transientSpike' || point.classAfter === 'structuralShift'
              expect(flagged).toBe(breached)
            } else {
              expect(point.classAfter).toBe('normal')
            }
          }
          before = stepSeries(before, report, defaultConfig).series
        })
      }),
      { numRuns: 100 },
    )
  })
})
