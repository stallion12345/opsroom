import type { ReportEvent } from '../core/types'
import { validateSynthConfig } from './config'
import type { SynthConfig } from './config'
import type { Dataset } from './generate'

export type NaiveFlag = {
  readonly facilityId: string
  readonly commodityId: string
  readonly lowStock: boolean
  readonly highConsumption: boolean
}

const KEY_SEP = '\u0000'
const keyOf = (facilityId: string, commodityId: string): string =>
  `${facilityId}${KEY_SEP}${commodityId}`

// Reports grouped per Series key, each group ordered by period (stable, so a
// later report wins a period tie). Inputs are not mutated.
const groupReports = (
  dataset: Dataset,
): Map<string, ReadonlyArray<ReportEvent>> => {
  const groups = new Map<string, ReportEvent[]>()
  for (const r of dataset.reports) {
    const key = keyOf(r.facilityId, r.commodityId)
    const list = groups.get(key)
    if (list === undefined) groups.set(key, [r])
    else list.push(r)
  }
  for (const list of groups.values()) {
    list.sort((a, b) => a.period - b.period)
  }
  return groups
}

const flagFor = (
  facilityId: string,
  commodityId: string,
  report: ReportEvent,
  config: SynthConfig,
): NaiveFlag | null => {
  const lowStock = report.stockOnHand < config.naiveStockLevel
  const highConsumption = report.consumed > config.naiveConsumptionLimit
  if (!lowStock && !highConsumption) return null
  return { facilityId, commodityId, lowStock, highConsumption }
}

/**
 * Naive fixed-threshold dashboard (R10). For each Series in roster order,
 * reads its latest report with period <= `period` and emits one flag when
 * stock is below naiveStockLevel or consumption exceeds naiveConsumptionLimit.
 */
export const naiveFlagsAt = (
  dataset: Dataset,
  period: number,
  config: SynthConfig,
): ReadonlyArray<NaiveFlag> => {
  validateSynthConfig(config)
  const groups = groupReports(dataset)
  const flags: NaiveFlag[] = []
  for (const f of dataset.facilities) {
    for (const c of dataset.commodities) {
      const list = groups.get(keyOf(f.id, c.id))
      if (list === undefined) continue
      let latest: ReportEvent | undefined
      for (const r of list) {
        if (r.period <= period) latest = r
        else break
      }
      if (latest === undefined) continue
      const flag = flagFor(f.id, c.id, latest, config)
      if (flag !== null) flags.push(flag)
    }
  }
  return flags
}

/**
 * Flags for every Reading_Period 0..periodCount-1 in one pass. Index p equals
 * naiveFlagsAt(dataset, p, config).
 */
export const naiveFlagSweep = (
  dataset: Dataset,
  config: SynthConfig,
): ReadonlyArray<ReadonlyArray<NaiveFlag>> => {
  validateSynthConfig(config)
  const groups = groupReports(dataset)
  const series: Array<{
    facilityId: string
    commodityId: string
    list: ReadonlyArray<ReportEvent>
    next: number
    latest: ReportEvent | undefined
  }> = []
  for (const f of dataset.facilities) {
    for (const c of dataset.commodities) {
      const list = groups.get(keyOf(f.id, c.id))
      if (list === undefined) continue
      series.push({
        facilityId: f.id,
        commodityId: c.id,
        list,
        next: 0,
        latest: undefined,
      })
    }
  }

  const result: Array<ReadonlyArray<NaiveFlag>> = []
  for (let p = 0; p < dataset.periodCount; p++) {
    const flags: NaiveFlag[] = []
    for (const s of series) {
      while (s.next < s.list.length && s.list[s.next].period <= p) {
        s.latest = s.list[s.next]
        s.next++
      }
      if (s.latest === undefined) continue
      const flag = flagFor(s.facilityId, s.commodityId, s.latest, config)
      if (flag !== null) flags.push(flag)
    }
    result.push(flags)
  }
  return result
}
