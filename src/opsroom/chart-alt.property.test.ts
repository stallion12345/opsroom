// Feature: opsroom-detail, Property 5: Text alternative describes the chart
// **Validates: Requirements 6.7, 6.8, 6.9**
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { seriesArb } from '../core/arbitraries'
import { defaultConfig } from '../core/config'
import { chartModel, textAlternative } from './chart'
import { pad3 } from './simulation'
import { seriesTrace } from './trace'

const idArb = fc.stringMatching(/^[A-Za-z]{3,8}$/)

describe('Property 5: Text alternative describes the chart', () => {
  it('names the ids, periods, above-band count and baseline state', () => {
    fc.assert(
      fc.property(
        seriesArb(defaultConfig),
        fc.integer({ min: 0, max: 150 }),
        idArb,
        idArb,
        (source, period, facilityId, commodityId) => {
          const trace = seriesTrace(source, source.facilityId, source.commodityId, period)
          const model = chartModel(trace, period)
          const text = textAlternative(trace, facilityId, commodityId, period)

          expect(text).toContain(facilityId)
          expect(text).toContain(commodityId)

          const first = trace.points[0]
          if (first === undefined) {
            expect(text).not.toContain('no baseline')
            expect(text).not.toMatch(/above the band/)
            return
          }

          expect(text).toContain(`${pad3(first.period)} to ${pad3(period)}`)

          let k = 0
          for (const p of trace.points) {
            if (!p.censored && p.band !== null && p.consumed > p.band.upper) k += 1
          }
          expect(k).toBe(model.markers.length)

          const match = /(\d+) (reports?) above the band/.exec(text)
          expect(match).not.toBeNull()
          expect(Number(match?.[1])).toBe(k)
          expect(match?.[2]).toBe(k === 1 ? 'report' : 'reports')

          expect(text.includes('no baseline')).toBe(trace.series.baseline === null)
        },
      ),
      { numRuns: 100 },
    )
  })
})
