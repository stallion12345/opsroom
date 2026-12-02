/** Fault placement for the synthetic generator (R5-R9). */

import { defaultConfig } from '../core/config'
import type { SynthConfig } from './config'
import type { FaultLabel, SeriesDraft } from './generate'
import { nextInt, type Rng } from './rng'

export type SeriesKey = { readonly facilityId: string; readonly commodityId: string }

export type FaultCounts = {
  readonly surgeCount: number
  readonly delayCount: number
  readonly silentCount: number
  readonly spikeCount: number
}

export type FaultSeriesChoice = {
  readonly surge: SeriesKey[]
  readonly delay: SeriesKey[]
  readonly silent: { facilityId: string; series: SeriesKey[] }[]
  readonly spike: SeriesKey[]
}

const EXCEED_MESSAGE = 'fault counts exceed the available Series'

/** Deterministic in-place Fisher-Yates shuffle driven by nextInt. */
const shuffle = <T>(rng: Rng, items: T[]): T[] => {
  for (let i = items.length - 1; i > 0; i--) {
    const j = nextInt(rng, 0, i)
    const tmp = items[i]
    items[i] = items[j]
    items[j] = tmp
  }
  return items
}

/**
 * Chooses pairwise-disjoint Series for each fault kind (R9.1). Silent
 * facilities are chosen first and carry no other Fault (R7.6). Rejects
 * impossible counts before drawing anything (R9.8, R7.5, R8.6, R8.7).
 */
export const chooseFaultSeries = (
  rng: Rng,
  facilityIds: ReadonlyArray<string>,
  commodityIds: ReadonlyArray<string>,
  counts: FaultCounts,
  periodCount: number,
): FaultSeriesChoice => {
  const { surgeCount, delayCount, silentCount, spikeCount } = counts
  const facilityCount = facilityIds.length
  const commodityCount = commodityIds.length
  const totalSeries = facilityCount * commodityCount

  const required = surgeCount + delayCount + spikeCount + commodityCount * silentCount
  if (required > totalSeries) throw new Error(EXCEED_MESSAGE)
  if (silentCount > facilityCount) throw new Error('too many silent facilities')
  if (spikeCount > 0) {
    const eligible = periodCount < defaultConfig.warmupReports + 1 ? 0 : totalSeries
    if (spikeCount > eligible) throw new Error('spikeCount is too large')
  }

  // Silent facilities: uniform distinct pick, all of their Series are silent.
  const pickedFacilities = shuffle(rng, [...facilityIds]).slice(0, silentCount)
  const silentSet = new Set(pickedFacilities)
  const silent = pickedFacilities.map((facilityId) => ({
    facilityId,
    series: commodityIds.map((commodityId) => ({ facilityId, commodityId })),
  }))

  // Remaining Series in fixed roster order, then shuffled with the same rng.
  const pool: SeriesKey[] = []
  for (const facilityId of facilityIds) {
    if (silentSet.has(facilityId)) continue
    for (const commodityId of commodityIds) pool.push({ facilityId, commodityId })
  }
  if (surgeCount + delayCount + spikeCount > pool.length) throw new Error(EXCEED_MESSAGE)
  shuffle(rng, pool)

  const surge = pool.slice(0, surgeCount)
  const delay = pool.slice(surgeCount, surgeCount + delayCount)
  const spike = pool.slice(surgeCount + delayCount, surgeCount + delayCount + spikeCount)

  return { surge, delay, silent, spike }
}

// ---------------------------------------------------------------------------
// Surge and spike injection (R5, R8)
// ---------------------------------------------------------------------------

const MAX_STOCK = 999_999_999

export type InjectResult = { readonly draft: SeriesDraft; readonly label: FaultLabel }

type RebalanceOptions = {
  readonly rateAt: (period: number) => number
  /**
   * Optional extra floor on post-delivery stock at a delivery period, used by
   * injectSpike so the delivery before the spike covers it. Returns 0 for none.
   */
  readonly minPostDelivery?: (period: number) => number
}

/**
 * Recomputes `received` and `stock` for every period from the draft's
 * `consumed`, which is treated as the demand to satisfy. Deliveries occur only
 * at positive multiples of resupplyIntervalPeriods and are sized so stock after
 * delivery is at least rateAt(p) * interval + safetyPeriods * rateAt(p).
 * Consumption is capped at prev + received - 1 so stock stays >= 1, and
 * deliveries are capped so stock stays <= 999,999,999. Deterministic and
 * pure: it returns a new draft and never mutates the input. Unlike generate,
 * it applies no delivery jitter and uses no rng, so faulted series carry
 * jitter-free deliveries.
 */
export const rebalanceDraft = (
  draft: SeriesDraft,
  opening: number,
  config: SynthConfig,
  opts: RebalanceOptions,
): SeriesDraft => {
  const interval = config.resupplyIntervalPeriods
  const consumed: number[] = []
  const received: number[] = []
  const stock: number[] = []
  let prev = opening

  for (let p = 0; p < draft.consumed.length; p++) {
    let recv = 0
    if (p > 0 && p % interval === 0) {
      const rate = opts.rateAt(p)
      const target = Math.max(
        Math.ceil(rate * interval + config.safetyPeriods * rate),
        opts.minPostDelivery ? opts.minPostDelivery(p) : 0,
      )
      const wanted = Math.max(1, target - prev)
      recv = Math.max(0, Math.min(wanted, MAX_STOCK - prev))
    }
    const available = prev + recv
    const used = Math.min(draft.consumed[p], Math.max(0, available - 1))
    const next = available - used
    consumed.push(used)
    received.push(recv)
    stock.push(next)
    prev = next
  }

  return { ...draft, consumed, received, stock, present: [...draft.present] }
}

/**
 * Demand surge (R5): from a first affected period p, uniform in
 * [warmupReports, Last_Period - persistK + 1], consumption is multiplied by
 * surgeFactor (rounded) through Last_Period. The delivery schedule stays
 * periodic and deliveries are sized for the surged rate (R5.5, R5.6). A
 * delivery within one interval before p is also sized at the surged rate,
 * so the first surged periods are not truncated by the stock cap.
 * Throws an infeasibility error when the period range is empty.
 */
export const injectSurge = (
  draft: SeriesDraft,
  opening: number,
  config: SynthConfig,
  rng: Rng,
): InjectResult => {
  const last = draft.consumed.length - 1
  const min = defaultConfig.warmupReports
  const max = last - defaultConfig.persistK + 1
  if (max < min) {
    throw new Error(
      `demandSurge is infeasible: periodCount ${last + 1} leaves no first affected period between ${min} and ${max}`,
    )
  }
  const start = nextInt(rng, min, max)
  const interval = config.resupplyIntervalPeriods
  const surged = draft.baseRate * config.surgeFactor

  const consumed = draft.consumed.map((value, p) =>
    p >= start ? Math.round(value * config.surgeFactor) : value,
  )
  const rebalanced = rebalanceDraft({ ...draft, consumed }, opening, config, {
    rateAt: (p) => (p + interval > start ? surged : draft.baseRate),
  })

  return {
    draft: rebalanced,
    label: {
      kind: 'demandSurge',
      facilityId: draft.facilityId,
      commodityId: draft.commodityId,
      firstAffectedPeriod: start,
      lastAffectedPeriod: last,
    },
  }
}

/**
 * One-off spike (R8): in one period s, drawn uniformly (one nextInt call) from
 * the coverable periods in [warmupReports, Last_Period]. A period is coverable
 * if a delivery exists at some d with 0 < d <= s, or, when none precedes it, the
 * opening stock covers the base consumption before s plus the spiked
 * consumption at s plus 1. Throws an infeasibility error if none is coverable.
 * consumed[s] becomes round(consumed[s] * spikeFactor); all other periods keep
 * their consumption. The delivery preceding s is enlarged so stock still
 * covers the spike (R8.5). Throws if the spike cannot be covered (for example
 * no delivery precedes s and the opening stock is too small, or the stock
 * ceiling blocks the enlarged delivery), since capping would change the spike.
 */
export const injectSpike = (
  draft: SeriesDraft,
  opening: number,
  config: SynthConfig,
  rng: Rng,
): InjectResult => {
  const last = draft.consumed.length - 1
  const interval = config.resupplyIntervalPeriods

  // Coverable periods, in increasing order. Period p is coverable when a
  // delivery exists at some d with 0 < d <= p (p >= interval), or when no
  // delivery precedes it and the opening stock alone covers the base
  // consumption of periods 0..p-1, the spiked consumption at p, and 1 more.
  const candidates: number[] = []
  let before = 0
  for (let p = 0; p <= last; p++) {
    if (p >= Math.max(defaultConfig.warmupReports, 0)) {
      const spikedAt = Math.round(draft.consumed[p] * config.spikeFactor)
      if (p >= interval || opening >= before + spikedAt + 1) candidates.push(p)
    }
    before += draft.consumed[p]
  }
  if (candidates.length === 0) {
    throw new Error(
      `oneOffSpike cannot be covered for Series ${draft.facilityId}/${draft.commodityId}: ` +
        `no period from ${defaultConfig.warmupReports} to ${last} has a preceding delivery or enough opening stock (infeasible)`,
    )
  }
  const s = candidates[nextInt(rng, 0, candidates.length - 1)]
  const spiked = Math.round(draft.consumed[s] * config.spikeFactor)

  const consumed = [...draft.consumed]
  consumed[s] = spiked

  // Latest delivery period d with 0 < d <= s. Stock after delivery must cover
  // the demand of periods d..s and leave at least 1.
  const d = Math.floor(s / interval) * interval
  let demand = 0
  if (d > 0) for (let p = d; p <= s; p++) demand += consumed[p]

  const rebalanced = rebalanceDraft({ ...draft, consumed }, opening, config, {
    rateAt: () => draft.baseRate,
    minPostDelivery: (p) => (p === d && d > 0 ? demand + 1 : 0),
  })

  if (rebalanced.consumed[s] !== spiked || !(rebalanced.stock[s] > 0)) {
    throw new Error(
      `oneOffSpike cannot be covered for Series ${draft.facilityId}/${draft.commodityId} at period ${s}: ` +
        `spiked consumed ${spiked}, stock after capping ${rebalanced.stock[s]}, ` +
        `consumed after capping ${rebalanced.consumed[s]}`,
    )
  }

  return {
    draft: rebalanced,
    label: {
      kind: 'oneOffSpike',
      facilityId: draft.facilityId,
      commodityId: draft.commodityId,
      firstAffectedPeriod: s,
      lastAffectedPeriod: s,
    },
  }
}

// ---------------------------------------------------------------------------
// Delayed resupply and silent facility injection (R6, R7)
// ---------------------------------------------------------------------------

/** First affected period F and stockout period S of a delayed resupply (R6). */
export type DelayedResupplyPlan = {
  readonly firstAffectedPeriod: number // F, a Scheduled_Delivery_Period
  readonly stockoutPeriod: number // S
}

/**
 * Plans a delayed resupply by natural decline (R6.2, R6.4, R6.8, R6.9). Pure
 * and deterministic; the only draws from `rng` are the Fisher-Yates shuffle of
 * the candidate first affected periods.
 *
 * Candidates are the Scheduled_Delivery_Periods F (positive multiples of the
 * interval) up to Last_Period - 1, tried in the shuffled order. For each, the
 * jitter-free periodic prefix gives the stock of period F - 1. From F on,
 * `received` is 0 and consumption is the Normal_Demand `draft.consumed[p]`.
 * S is the first p >= F whose demand is at least the stock of p - 1. A
 * candidate that never stocks out is rejected, and so is one whose S is not in
 * [leadTimePeriods + warmupReports, Last_Period - 1] (both from defaultConfig).
 * The first accepted candidate wins. Returns null, and never throws, when no
 * candidate is accepted. `opening` is the resolved integer opening stock.
 */
export const planDelayedResupply = (
  draft: SeriesDraft,
  opening: number,
  config: SynthConfig,
  rng: Rng,
): DelayedResupplyPlan | null => {
  const last = draft.consumed.length - 1
  const interval = config.resupplyIntervalPeriods
  const minS = defaultConfig.leadTimePeriods + defaultConfig.warmupReports
  const maxS = last - 1

  const candidates: number[] = []
  for (let f = interval; f <= last - 1; f += interval) candidates.push(f)
  shuffle(rng, candidates)

  // Periodic, jitter-free prefix. It does not depend on F.
  const base = rebalanceDraft(draft, opening, config, { rateAt: () => draft.baseRate })

  for (const f of candidates) {
    let prev = base.stock[f - 1]
    if (!(prev > 0)) continue
    for (let p = f; p <= last; p++) {
      const demand = draft.consumed[p]
      if (demand >= prev) {
        if (p >= minS && p <= maxS) {
          return { firstAffectedPeriod: f, stockoutPeriod: p }
        }
        break
      }
      prev -= demand
    }
  }
  return null
}

/**
 * Builds a delayed resupply Series and its label from a plan (R6). Deliveries
 * before F follow the jitter-free periodic schedule. From F through S,
 * `received` is 0 and consumption is the Normal_Demand, which is below the
 * previous stock until S, where `consumed` equals the previous stock so stock
 * is exactly 0. At S + 1 the postponed delivery is sized like a normal one,
 * and the periodic schedule resumes at the next positive multiple of the
 * interval greater than S + 1. Consumption after S is the Normal_Demand capped
 * at the available stock minus 1. There is no forced drain.
 *
 * Throws only when an invariant of R6.2, R6.3, R6.6, R6.8 or R6.9 does not hold
 * after construction, which is a defect and not a placement outcome.
 */
export const injectDelayedResupply = (
  draft: SeriesDraft,
  opening: number,
  config: SynthConfig,
  plan: DelayedResupplyPlan,
): InjectResult => {
  const last = draft.consumed.length - 1
  const f = plan.firstAffectedPeriod
  const s = plan.stockoutPeriod
  const interval = config.resupplyIntervalPeriods

  const base = rebalanceDraft(draft, opening, config, { rateAt: () => draft.baseRate })
  const target = Math.ceil(draft.baseRate * interval + config.safetyPeriods * draft.baseRate)

  const consumed: number[] = []
  const received: number[] = []
  const stock: number[] = []
  let prev = opening

  for (let p = 0; p <= last; p++) {
    let recv = 0
    let used: number
    if (p < f) {
      recv = base.received[p]
      used = base.consumed[p]
    } else if (p < s) {
      // Natural decline: Normal_Demand, no delivery.
      used = draft.consumed[p]
    } else if (p === s) {
      used = prev
    } else {
      if (p === s + 1 || p % interval === 0) {
        recv = Math.max(0, Math.min(Math.max(1, target - prev), MAX_STOCK - prev))
      }
      used = Math.min(draft.consumed[p], Math.max(0, prev + recv - 1))
    }
    const next = prev + recv - used
    consumed.push(used)
    received.push(recv)
    stock.push(next)
    prev = next
  }

  const fail = (what: string): never => {
    throw new Error(
      `delayedResupply invariant violated for Series ${draft.facilityId}/${draft.commodityId} ` +
        `(F=${f}, stockoutPeriod=${s}): ${what}`,
    )
  }
  if (!(f > 0 && f % interval === 0)) fail(`F is not a Scheduled_Delivery_Period`)
  if (!(s > f && s + 1 <= last)) fail(`stockoutPeriod is outside F+1..Last_Period-1`)
  for (let p = f; p <= s; p++) if (received[p] !== 0) fail(`received[${p}] is not 0`)
  if (!(received[s + 1] > 0)) fail(`received[${s + 1}] is not positive`)
  if (stock[s] !== 0) fail(`stock[${s}] is ${stock[s]}, expected 0`)
  for (let p = 0; p < s; p++) if (!(stock[p] > 0)) fail(`stock[${p}] is not positive before stockoutPeriod`)
  for (let p = s - defaultConfig.warmupReports; p < s; p++) {
    if (p >= 0 && !(stock[p] > 0)) fail(`stock[${p}] is not positive in the warm-up window`)
  }
  if (!(stock[s - 1] > 0)) fail(`stock[${s - 1}] is not positive`)
  for (let p = s + 1; p <= last; p++) if (!(stock[p] > 0)) fail(`second zero at period ${p}`)
  for (let p = s + 2; p <= last; p++) {
    if ((received[p] > 0) !== (p % interval === 0)) fail(`delivery schedule not resumed at period ${p}`)
  }
  for (let p = 0; p < f; p++) {
    if ((received[p] > 0) !== (p > 0 && p % interval === 0)) fail(`delivery before F off schedule at period ${p}`)
  }
  // R6.8: stock declines by consumption alone from F through S - 1.
  for (let p = f; p < s; p++) {
    if (consumed[p] !== draft.consumed[p]) fail(`consumed[${p}] is not the Normal_Demand`)
    if (!(consumed[p] < stock[p - 1])) fail(`consumed[${p}] is not below the previous stock`)
  }
  // R6.9: the stockout consumes exactly the previous stock, and the Normal_Demand
  // there is at least the previous stock.
  if (consumed[s] !== stock[s - 1]) fail(`consumed[${s}] is not the previous stock`)
  if (!(draft.consumed[s] >= stock[s - 1])) fail(`Normal_Demand at ${s} is below the previous stock`)

  return {
    draft: { ...draft, consumed, received, stock, present: [...draft.present] },
    label: {
      kind: 'delayedResupply',
      facilityId: draft.facilityId,
      commodityId: draft.commodityId,
      firstAffectedPeriod: f,
      lastAffectedPeriod: s + 1,
      stockoutPeriod: s,
    },
  }
}

/**
 * Silent facility (R7): from a first affected period F, uniform in
 * [warmupReports, Last_Period], every given draft (one facility's Series) has
 * present[p] = false through Last_Period. Earlier periods are unchanged.
 * Returns new drafts and one label per Series; inputs are never mutated.
 */
export const injectSilentFacility = (
  drafts: ReadonlyArray<SeriesDraft>,
  config: SynthConfig,
  rng: Rng,
): { drafts: SeriesDraft[]; labels: FaultLabel[] } => {
  void config
  if (drafts.length === 0) return { drafts: [], labels: [] }
  const last = drafts[0].consumed.length - 1
  const min = defaultConfig.warmupReports
  if (last < min) {
    throw new Error(
      `silentFacility is infeasible: periodCount ${last + 1} leaves no first affected period between ${min} and ${last}`,
    )
  }
  const f = nextInt(rng, min, last)

  const out = drafts.map((d) => ({
    ...d,
    consumed: [...d.consumed],
    received: [...d.received],
    stock: [...d.stock],
    present: d.present.map((value, p) => (p >= f ? false : value)),
  }))
  const labels: FaultLabel[] = drafts.map((d) => ({
    kind: 'silentFacility',
    facilityId: d.facilityId,
    commodityId: d.commodityId,
    firstAffectedPeriod: f,
    lastAffectedPeriod: last,
  }))
  return { drafts: out, labels }
}
