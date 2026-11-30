import { defaultConfig } from '../core/config'
import { controlBand } from '../core/filter'
import { pad3 } from './simulation'
import type { Trace } from './trace'

export const CONSUMPTION_VIEW = { width: 480, height: 160, pad: 8 }
export const STOCK_VIEW = { width: 480, height: 72, pad: 8 }

export type Pt = { readonly x: number; readonly y: number }
export type Marker = {
  readonly kind: 'spike' | 'shift'
  readonly period: number
  readonly x: number
  readonly y: number
}
export type ChartModel = {
  readonly consumption: ReadonlyArray<Pt>
  readonly upperEdge: ReadonlyArray<Pt>
  readonly lowerEdge: ReadonlyArray<Pt>
  readonly bandPolygon: ReadonlyArray<Pt>
  readonly stock: ReadonlyArray<Pt>
  readonly markers: ReadonlyArray<Marker>
  readonly yMax: number
  readonly stockMax: number
}

type View = { readonly width: number; readonly height: number; readonly pad: number }

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi)

const scaleX = (view: View, t: number, period: number): number => {
  const frac = clamp(t / Math.max(period, 1), 0, 1)
  return view.pad + frac * (view.width - 2 * view.pad)
}

const scaleY = (view: View, v: number, max: number): number => {
  const frac = clamp(v / max, 0, 1)
  return view.height - view.pad - frac * (view.height - 2 * view.pad)
}

export const chartModel = (trace: Trace, period: number): ChartModel => {
  const points = trace.points
  let yMax = 1
  let stockMax = 1
  for (const p of points) {
    yMax = Math.max(yMax, p.consumed)
    stockMax = Math.max(stockMax, p.stockOnHand)
    if (p.band !== null) {
      yMax = Math.max(yMax, p.band.upper)
    }
  }

  const consumption: Pt[] = []
  const upperEdge: Pt[] = []
  const lowerEdge: Pt[] = []
  const stock: Pt[] = []
  const markers: Marker[] = []
  for (const p of points) {
    const x = scaleX(CONSUMPTION_VIEW, p.period, period)
    const y = scaleY(CONSUMPTION_VIEW, p.consumed, yMax)
    consumption.push({ x, y })
    stock.push({
      x: scaleX(STOCK_VIEW, p.period, period),
      y: scaleY(STOCK_VIEW, p.stockOnHand, stockMax),
    })
    if (p.band !== null) {
      upperEdge.push({ x, y: scaleY(CONSUMPTION_VIEW, p.band.upper, yMax) })
      lowerEdge.push({ x, y: scaleY(CONSUMPTION_VIEW, p.band.lower, yMax) })
    }
    if (!p.censored) {
      if (p.classAfter === 'transientSpike') {
        markers.push({ kind: 'spike', period: p.period, x, y })
      } else if (p.classAfter === 'structuralShift') {
        markers.push({ kind: 'shift', period: p.period, x, y })
      }
    }
  }
  const bandPolygon = upperEdge.length === 0 ? [] : [...upperEdge, ...[...lowerEdge].reverse()]
  return { consumption, upperEdge, lowerEdge, bandPolygon, stock, markers, yMax, stockMax }
}

/**
 * The first period is the period of the first Trace_Point; the last is the Current_Period.
 */
export const textAlternative = (
  trace: Trace,
  facilityId: string,
  commodityId: string,
  period: number,
): string => {
  const first = trace.points[0]
  const latest = trace.points[trace.points.length - 1]
  if (first === undefined || latest === undefined) {
    return `No reports exist for ${facilityId} ${commodityId} up to period ${pad3(period)}.`
  }
  let above = 0
  for (const p of trace.points) {
    if (!p.censored && p.band !== null && p.consumed > p.band.upper) {
      above += 1
    }
  }
  const head = `Consumption for ${facilityId} ${commodityId} over periods ${pad3(first.period)} to ${pad3(period)}:`
  const baseline = trace.series.baseline
  const level =
    baseline === null
      ? 'no baseline exists yet.'
      : `recent average ${baseline.mean.toFixed(1)} per period, control band upper ${controlBand(baseline, defaultConfig).upper.toFixed(1)}.`
  const noun = above === 1 ? 'report' : 'reports'
  return `${head} ${level} ${above} ${noun} above the band. Stock on hand ${latest.stockOnHand}.`
}
