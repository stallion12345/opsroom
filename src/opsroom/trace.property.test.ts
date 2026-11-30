// Feature: opsroom-detail, Property 2: Trace matches replay
// **Validates: Requirements 2.1, 2.2, 2.4, 2.5, 2.6, 2.7**
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { seriesArb } from '../core/arbitraries'
import { defaultConfig } from '../core/config'
import { emptySeries, replaySeriesAt } from '../core/filter'
import { seriesTrace } from './trace'

describe('Property 2: Trace matches replay', () => {
  it('has one point per report up to the period and ends at the replayed Series', () => {
    fc.assert(
      fc.property(
        seriesArb(defaultConfig),
        fc.nat({ max: 1000 }),
        (series, pick) => {
          const last = series.reports[series.reports.length - 1]
          const lastPeriod = last === undefined ? 0 : last.period
          const period = pick % (lastPeriod + 3)

          const trace = seriesTrace(series, series.facilityId, series.commodityId, period)
          const used = series.reports.filter((r) => r.period <= period)

          expect(trace.points).toHaveLength(used.length)
          trace.points.forEach((point, i) => {
            const report = used[i]
            expect(point.period).toBe(report.period)
            expect(point.consumed).toBe(report.consumed)
            expect(point.stockOnHand).toBe(report.stockOnHand)
            expect(point.censored).toBe(report.stockOnHand === 0)
          })

          const replayed = replaySeriesAt(series, period, defaultConfig)
          expect(trace.series).toEqual(replayed)
          expect(trace.series.seriesClass).toBe(replayed.seriesClass)
        },
      ),
      { numRuns: 100 },
    )
  })

  it('gives an empty trace and the empty Series for a missing source', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('F1', 'F2', 'F3'),
        fc.constantFrom('C1', 'C2'),
        fc.nat({ max: 100 }),
        (facilityId, commodityId, period) => {
          const trace = seriesTrace(undefined, facilityId, commodityId, period)
          expect(trace.points).toHaveLength(0)
          expect(trace.series).toEqual(emptySeries(facilityId, commodityId))
        },
      ),
      { numRuns: 100 },
    )
  })
})
