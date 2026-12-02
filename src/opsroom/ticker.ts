import type { Dataset } from '../synth/generate'
import { pad3 } from './simulation'

export const TICKER_EMPTY_TEXT = 'No reports this period.'

export const TICKER_LEGEND =
  'Fields: F facility, C commodity, P period, S stock on hand, C consumed, R received.'

export const tickerLabel = (period: number): string =>
  `Telex: reports for period ${pad3(period)}`

const pad = (n: number, width: number): string => String(n).padStart(width, '0')

type Row = {
  readonly facility: number
  readonly commodity: number
  readonly line: string
}

export const tickerLines = (dataset: Dataset, period: number): ReadonlyArray<string> => {
  const facilityNo = new Map<string, number>()
  dataset.facilities.forEach((f, i) => {
    if (!facilityNo.has(f.id)) facilityNo.set(f.id, i + 1)
  })
  const commodityNo = new Map<string, number>()
  dataset.commodities.forEach((c, i) => {
    if (!commodityNo.has(c.id)) commodityNo.set(c.id, i + 1)
  })

  const rows: Row[] = []
  for (const r of dataset.reports) {
    if (r.period !== period) continue
    const facility = facilityNo.get(r.facilityId)
    const commodity = commodityNo.get(r.commodityId)
    if (facility === undefined || commodity === undefined) continue
    rows.push({
      facility,
      commodity,
      line:
        `F${pad(facility, 2)} C${commodity} P${pad3(r.period)} ` +
        `S${pad(r.stockOnHand, 4)} C${pad3(r.consumed)} R${pad3(r.received)}`,
    })
  }

  // The line-string tie-break makes the order independent of input order.
  rows.sort(
    (a, b) =>
      a.facility - b.facility ||
      a.commodity - b.commodity ||
      (a.line < b.line ? -1 : a.line > b.line ? 1 : 0),
  )
  return rows.map((row) => row.line)
}
