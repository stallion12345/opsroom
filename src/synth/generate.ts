import type { ReportEvent } from '../core/types'
import { defaultSynthConfig, validateSynthConfig } from './config'
import type { SynthConfig } from './config'
import {
  chooseFaultSeries,
  injectDelayedResupply,
  injectSilentFacility,
  injectSpike,
  injectSurge,
} from './faults'
import type { InjectResult, SeriesKey } from './faults'
import { makeStreams, nextInt, normal } from './rng'
import type { Rng } from './rng'
import { assertUniqueIds, validateSeed } from './validate'

export type FaultKind =
  | 'demandSurge'
  | 'delayedResupply'
  | 'silentFacility'
  | 'oneOffSpike'

export type FaultLabel = {
  readonly kind: FaultKind
  readonly facilityId: string
  readonly commodityId: string
  readonly firstAffectedPeriod: number
  readonly lastAffectedPeriod: number
  readonly stockoutPeriod?: number // present only for delayedResupply
}

export type Dataset = {
  readonly seed: number
  readonly facilities: ReadonlyArray<{ id: string; label?: string }>
  readonly commodities: ReadonlyArray<{ id: string; label: string }>
  readonly periodCount: number
  readonly reports: ReadonlyArray<ReportEvent>
  readonly faultLabels: ReadonlyArray<FaultLabel>
}

/**
 * Per-series working data, one entry per period. Internal to Synth; exported
 * for faults.ts. `present` is false for periods whose Report is omitted
 * (silent facility, task 4).
 */
export type SeriesDraft = {
  readonly facilityId: string
  readonly commodityId: string
  readonly baseRate: number
  readonly consumed: number[]
  readonly received: number[]
  readonly stock: number[]
  readonly present: boolean[]
}

export const COMMODITY_LABEL =
  'Illustrative placeholder commodity. Not a clinical recommendation.'

const MAX_STOCK = 999_999_999
const MIN_BASE_RATE = 5
const MAX_BASE_RATE = 20
const NOISE_SD_FRACTION = 0.2

const makeIds = (prefix: string, count: number): string[] => {
  const width = String(count).length
  return Array.from(
    { length: count },
    (_, i) => `${prefix}${String(i + 1).padStart(width, '0')}`,
  )
}

export const generate = (
  seed: number,
  config: SynthConfig = defaultSynthConfig,
): Dataset => {
  validateSeed(seed)
  validateSynthConfig(config)

  const { facilityCount, commodityCount, periodCount } = config
  const interval = config.resupplyIntervalPeriods
  const streams = makeStreams(seed)

  const facilityIds = makeIds('F', facilityCount)
  const commodityIds = makeIds('C', commodityCount)
  assertUniqueIds(facilityIds, 'facility roster')
  assertUniqueIds(commodityIds, 'commodity roster')

  const drafts: SeriesDraft[] = []
  for (let f = 0; f < facilityCount; f++) {
    for (let c = 0; c < commodityCount; c++) {
      const index = f * commodityCount + c
      const opening = Array.isArray(config.openingStock)
        ? (config.openingStock as ReadonlyArray<number>)[index]
        : (config.openingStock as number)
      const baseRate = nextInt(streams.grid, MIN_BASE_RATE, MAX_BASE_RATE)

      const consumed: number[] = []
      const received: number[] = []
      const stock: number[] = []
      const present: boolean[] = []
      let prev = opening

      for (let p = 0; p < periodCount; p++) {
        // Always draw both values so the noise stream advances identically.
        const drawn = Math.max(
          0,
          Math.round(normal(streams.noise, baseRate, NOISE_SD_FRACTION * baseRate)),
        )
        const jitter = nextInt(streams.noise, 0, baseRate)

        let recv = 0
        if (p > 0 && p % interval === 0) {
          const target = Math.ceil(
            baseRate * interval + config.safetyPeriods * baseRate,
          )
          const wanted = Math.max(1, target - prev) + jitter
          recv = Math.max(0, Math.min(wanted, MAX_STOCK - prev))
        }

        // Cap consumption so stock stays >= 1 (R4.5). Edge case: when
        // prev + recv is 0 (only possible with openingStock 0 before the
        // first delivery, since R4.2 forbids received at period 0), the only
        // valid value is consumed 0 and stock 0, which violates R4.4 for
        // that series. The requirement is not changed here.
        const available = prev + recv
        const cap = Math.max(0, available - 1)
        const used = Math.min(drawn, cap)

        const next = available - used
        consumed.push(used)
        received.push(recv)
        stock.push(next)
        present.push(true)
        prev = next
      }

      drafts.push({
        facilityId: facilityIds[f],
        commodityId: commodityIds[c],
        baseRate,
        consumed,
        received,
        stock,
        present,
      })
    }
  }

  // Fault placement. chooseFaultSeries validates counts before any draw.
  const choice = chooseFaultSeries(
    streams.faults,
    facilityIds,
    commodityIds,
    {
      surgeCount: config.surgeCount,
      delayCount: config.delayCount,
      silentCount: config.silentCount,
      spikeCount: config.spikeCount,
    },
    periodCount,
  )
  const indexOf = (key: SeriesKey): number =>
    facilityIds.indexOf(key.facilityId) * commodityCount +
    commodityIds.indexOf(key.commodityId)
  const openingOf = (index: number): number =>
    Array.isArray(config.openingStock)
      ? (config.openingStock as ReadonlyArray<number>)[index]
      : (config.openingStock as number)

  const faultLabels: FaultLabel[] = []
  for (const group of choice.silent) {
    const indices = group.series.map(indexOf)
    const result = injectSilentFacility(
      indices.map((i) => drafts[i]),
      config,
      streams.faults,
    )
    indices.forEach((i, k) => {
      drafts[i] = result.drafts[k]
    })
    faultLabels.push(...result.labels)
  }
  const apply = (
    keys: ReadonlyArray<SeriesKey>,
    inject: (
      draft: SeriesDraft,
      opening: number,
      config: SynthConfig,
      rng: Rng,
    ) => InjectResult,
  ): void => {
    for (const key of keys) {
      const i = indexOf(key)
      const result = inject(drafts[i], openingOf(i), config, streams.faults)
      drafts[i] = result.draft
      faultLabels.push(result.label)
    }
  }
  apply(choice.surge, injectSurge)
  apply(choice.delay, injectDelayedResupply)
  apply(choice.spike, injectSpike)

  const sortedLabels = [...faultLabels].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1
    if (a.facilityId !== b.facilityId) return a.facilityId < b.facilityId ? -1 : 1
    if (a.commodityId !== b.commodityId) return a.commodityId < b.commodityId ? -1 : 1
    return 0
  })

  const reports: ReportEvent[] = []
  for (let p = 0; p < periodCount; p++) {
    for (const d of drafts) {
      if (!d.present[p]) continue
      reports.push({
        facilityId: d.facilityId,
        commodityId: d.commodityId,
        period: p,
        stockOnHand: d.stock[p],
        consumed: d.consumed[p],
        received: d.received[p],
      })
    }
  }

  return {
    seed,
    facilities: facilityIds.map((id) => ({ id })),
    commodities: commodityIds.map((id) => ({ id, label: COMMODITY_LABEL })),
    periodCount,
    reports,
    faultLabels: sortedLabels,
  }
}
