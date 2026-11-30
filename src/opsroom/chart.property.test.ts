// Feature: opsroom-detail, Property 4: Chart model geometry and markers
// **Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7**
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { seriesArb } from '../core/arbitraries'
import { defaultConfig } from '../core/config'
import { CONSUMPTION_VIEW, STOCK_VIEW, chartModel } from './chart'
import type { Pt } from './chart'
import { seriesTrace } from './trace'

const inside = (
  pts: ReadonlyArray<Pt>,
  view: { readonly width: number; readonly height: number },
): boolean =>
  pts.every(
    (p) =>
      Number.isFinite(p.x) &&
      Number.isFinite(p.y) &&
      p.x >= 0 &&
      p.x <= view.width &&
      p.y >= 0 &&
      p.y <= view.height,
  )

const traceArb = fc
  .tuple(seriesArb(defaultConfig), fc.nat({ max: 200 }))
  .map(([series, pick]) => {
    const last = series.reports.reduce((m, r) => Math.max(m, r.period), 0)
    const period = pick % (last + 3)
    return {
      period,
      trace: seriesTrace(series, series.facilityId, series.commodityId, period),
    }
  })

describe('Property 4: Chart model geometry and markers', () => {
  it('keeps geometry in the viewBox and markers matching the trace', () => {
    fc.assert(
      fc.property(traceArb, ({ period, trace }) => {
        const model = chartModel(trace, period)
        const points = trace.points

        expect(model.consumption).toHaveLength(points.length)
        expect(model.stock).toHaveLength(points.length)
        expect(inside(model.consumption, CONSUMPTION_VIEW)).toBe(true)
        expect(inside(model.stock, STOCK_VIEW)).toBe(true)
        for (let i = 1; i < model.consumption.length; i++) {
          expect(model.consumption[i].x).toBeGreaterThanOrEqual(model.consumption[i - 1].x)
        }

        for (const p of points) {
          expect(model.yMax).toBeGreaterThanOrEqual(p.consumed)
          expect(model.stockMax).toBeGreaterThanOrEqual(p.stockOnHand)
          if (p.band !== null) {
            expect(model.yMax).toBeGreaterThanOrEqual(p.band.upper)
          }
        }

        const withBand = points.filter((p) => p.band !== null).length
        expect(model.upperEdge).toHaveLength(withBand)
        expect(model.lowerEdge).toHaveLength(withBand)
        expect(model.bandPolygon).toHaveLength(withBand === 0 ? 0 : 2 * withBand)
        expect(inside(model.upperEdge, CONSUMPTION_VIEW)).toBe(true)
        expect(inside(model.lowerEdge, CONSUMPTION_VIEW)).toBe(true)
        expect(inside(model.bandPolygon, CONSUMPTION_VIEW)).toBe(true)
        for (let i = 0; i < model.upperEdge.length; i++) {
          expect(model.upperEdge[i].y).toBeLessThanOrEqual(model.lowerEdge[i].y)
        }

        const spikes = points.filter((p) => !p.censored && p.classAfter === 'transientSpike')
        const shifts = points.filter((p) => !p.censored && p.classAfter === 'structuralShift')
        expect(model.markers.filter((m) => m.kind === 'spike')).toHaveLength(spikes.length)
        expect(model.markers.filter((m) => m.kind === 'shift')).toHaveLength(shifts.length)
        expect(model.markers).toHaveLength(spikes.length + shifts.length)
        for (const m of model.markers) {
          expect(inside([m], CONSUMPTION_VIEW)).toBe(true)
        }
      }),
      { numRuns: 100 },
    )
  })

  it('returns no points, band or markers for an empty trace', () => {
    fc.assert(
      fc.property(seriesArb(defaultConfig), (series) => {
        const first = series.reports[0]
        const period = first === undefined ? 0 : first.period - 1
        const trace = seriesTrace(series, series.facilityId, series.commodityId, period)
        expect(trace.points).toHaveLength(0)
        const model = chartModel(trace, Math.max(period, 0))
        expect(model.consumption).toHaveLength(0)
        expect(model.stock).toHaveLength(0)
        expect(model.upperEdge).toHaveLength(0)
        expect(model.lowerEdge).toHaveLength(0)
        expect(model.bandPolygon).toHaveLength(0)
        expect(model.markers).toHaveLength(0)
      }),
      { numRuns: 100 },
    )
  })
})
