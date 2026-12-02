import { defaultConfig } from '../core/config'
import type { ReportEvent } from '../core/types'
import { defaultSynthConfig, validateSynthConfig } from './config'
import type { SynthConfig } from './config'
import {
  chooseFaultSeries,
  injectDelayedResupply,
  injectSilentFacility,
  injectSpike,
  injectSurge,
  planDelayedResupply,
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
export const MIN_BASE_RATE = 5
export const MAX_BASE_RATE = 20
const NOISE_SD_FRACTION = 0.2

/**
 * Max_Demand (R9.9, design Open Question 18): the largest Normal_Demand the
 * demand model can draw for any Series under any Seed.
 *
 * The sample is round(max(0, rate + sd * sqrt(-2 ln u1) * cos(2 pi u2))) with
 * sd = NOISE_SD_FRACTION * rate and u1 = 1 - rng(). rng() has 32 bits, so its
 * largest value is (2^32 - 1) / 2^32 and u1 is at least 2^-32. The factor
 * sqrt(-2 ln u1) is then at most sqrt(-2 ln 2^-32) = sqrt(64 ln 2), about
 * 6.658, and cos is at most 1. The sample is increasing in rate, so the
 * highest base rate gives the bound: 20 * (1 + 0.2 * 6.658) = 46.63, which
 * rounds to 47.
 */
export const MAX_SERIES_DEMAND: number = Math.round(
  MAX_BASE_RATE * (1 + NOISE_SD_FRACTION * Math.sqrt(-2 * Math.log(2 ** -32))),
)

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
  // Resolved opening stock per series index. Used for the base draft and for
  // fault injection, so a series is never built from one value and labelled
  // from another (R3.5, R3.6).
  const openings: number[] = []
  for (let f = 0; f < facilityCount; f++) {
    for (let c = 0; c < commodityCount; c++) {
      const index = f * commodityCount + c
      const baseRate = nextInt(streams.grid, MIN_BASE_RATE, MAX_BASE_RATE)

      // Resolve after the base rate is drawn. No random number is drawn here.
      const setting = config.openingStock
      const opening: number =
        setting === 'deliveryTarget'
          ? Math.ceil(baseRate * interval + config.safetyPeriods * baseRate)
          : Array.isArray(setting)
            ? (setting as ReadonlyArray<number>)[index]
            : (setting as number)
      if (!Number.isInteger(opening) || opening < 0 || opening > MAX_STOCK) {
        throw new Error(
          `openingStock resolved to ${opening} for Series ${facilityIds[f]}/${commodityIds[c]}: must be an integer from 0 to ${MAX_STOCK}`,
        )
      }
      openings.push(opening)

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
  const openingOf = (index: number): number => openings[index]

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

  // Delayed resupply: plan each chosen Series in order, then build it from the
  // plan. A Series with no plan makes the whole configuration infeasible (R6.7).
  // The draft's `consumed` is the Normal_Demand here, because no fault has
  // touched a delay Series (the chosen Series are disjoint).
  for (const key of choice.delay) {
    const i = indexOf(key)
    const plan = planDelayedResupply(drafts[i], openingOf(i), config, streams.faults)
    if (plan === null) {
      const minS = defaultConfig.leadTimePeriods + defaultConfig.warmupReports
      throw new Error(
        `delayedResupply constraints are infeasible for Series ${key.facilityId}/${key.commodityId}: ` +
          `no Scheduled_Delivery_Period gives a stockoutPeriod between ${minS} and ${periodCount - 2}`,
      )
    }
    const result = injectDelayedResupply(drafts[i], openingOf(i), config, plan)
    // R9.9: the stockout consumes no more than one period of demand can draw.
    if (result.draft.consumed[plan.stockoutPeriod] > MAX_SERIES_DEMAND) {
      throw new Error(
        `delayedResupply invariant violated for Series ${key.facilityId}/${key.commodityId} ` +
          `(F=${plan.firstAffectedPeriod}, stockoutPeriod=${plan.stockoutPeriod}): ` +
          `consumed at the stockout is ${result.draft.consumed[plan.stockoutPeriod]}, above MAX_SERIES_DEMAND ${MAX_SERIES_DEMAND}`,
      )
    }
    drafts[i] = result.draft
    faultLabels.push(result.label)
  }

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
