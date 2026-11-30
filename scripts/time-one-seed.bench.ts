// synth task 1 timing run: measures the cost of one seed evaluation
// (ingest + signalsAt at every period) against the real core.
// It builds its own default-grid-shaped data (12 facilities x 4 commodities
// x 90 periods) because the Generator does not exist yet.
import { bench, describe } from 'vitest'
import { defaultConfig } from '../src/core/config'
import { emptyState, ingest, signalsAt } from '../src/core/index'
import type { ReportEvent, State } from '../src/core/types'

const FACILITIES = 12
const COMMODITIES = 4
const PERIODS = 90

const buildReports = (): ReadonlyArray<ReadonlyArray<ReportEvent>> => {
  const stock: number[] = []
  const bases: number[] = []
  for (let i = 0; i < FACILITIES * COMMODITIES; i++) {
    const base = 5 + (i % 7)
    bases.push(base)
    stock.push(base * 21)
  }
  const byPeriod: ReportEvent[][] = []
  for (let p = 0; p < PERIODS; p++) {
    const row: ReportEvent[] = []
    for (let i = 0; i < FACILITIES * COMMODITIES; i++) {
      const base = bases[i]
      const facility = Math.floor(i / COMMODITIES) + 1
      const commodity = (i % COMMODITIES) + 1
      const consumed = Math.max(0, base + ((p + i) % 3) - 1)
      let received = 0
      if (p > 0 && p % 7 === 0) {
        received = Math.max(1, base * 21 - (stock[i] - consumed))
      }
      let next = stock[i] + received - consumed
      if (next <= 0) {
        received += 1 - next
        next = 1
      }
      stock[i] = next
      row.push({
        facilityId: `F${String(facility).padStart(2, '0')}`,
        commodityId: `C${commodity}`,
        period: p,
        stockOnHand: next,
        consumed,
        received,
      })
    }
    byPeriod.push(row)
  }
  return byPeriod
}

const reportsByPeriod = buildReports()
const allReports = reportsByPeriod.flat() // 4,320 reports in period order

const buildFullState = (): State => {
  let state = emptyState()
  for (const r of allReports) state = ingest(state, r, defaultConfig)
  return state
}

const fullState = buildFullState()

let sink = 0

const opts = { iterations: 5, time: 0, warmupIterations: 1 }

describe('one seed evaluation', () => {
  bench(
    'one seed evaluation (ingest + signalsAt at every period)',
    () => {
      let state = emptyState()
      let count = 0
      for (let p = 0; p < PERIODS; p++) {
        for (const r of reportsByPeriod[p]) {
          state = ingest(state, r, defaultConfig)
        }
        count += signalsAt(state, p, defaultConfig).length
      }
      sink += count
    },
    opts,
  )

  bench(
    'ingest only',
    () => {
      let state = emptyState()
      for (const r of allReports) state = ingest(state, r, defaultConfig)
      sink += state.series.size
    },
    opts,
  )

  bench(
    'signalsAt only at period 89',
    () => {
      sink += signalsAt(fullState, 89, defaultConfig).length
    },
    opts,
  )

  bench(
    'signalsAt sweep on prebuilt state',
    () => {
      let count = 0
      for (let p = 0; p < PERIODS; p++) {
        count += signalsAt(fullState, p, defaultConfig).length
      }
      sink += count
    },
    opts,
  )
})

export { sink }
