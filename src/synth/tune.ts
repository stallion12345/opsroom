import { buildConfig, defaultConfig } from '../core/config'
import type { Config } from '../core/types'
import { validateSynthConfig } from './config'
import type { SynthConfig } from './config'
import { aggregate, aggregateNaive, evaluateNaiveSeed, evaluateSeed } from './evaluate'
import type {
  EvaluationResult,
  NaiveEvaluationResult,
  ToolAggregate,
} from './evaluate'
import { generate } from './generate'

// A Cyberstride candidate carries only core overrides. The naive thresholds are
// tuned separately over a NaiveCandidate list, with the same selection rule
// (R14.3, R14.6, R20).
export type Candidate = {
  readonly core: Partial<Config>
}

export type NaiveCandidate = {
  readonly naiveStockLevel: number
  readonly naiveConsumptionLimit: number
}

export type TuningResult = {
  readonly selected: Candidate | null
  readonly selectedNaive: NaiveCandidate | null
  // Cyberstride only.
  readonly satisfiedMaxFalseActionRate: boolean
  readonly perCandidate: ReadonlyArray<{
    readonly candidate: Candidate
    readonly cyberstride: ToolAggregate
  }>
  readonly perNaiveCandidate: ReadonlyArray<{
    readonly candidate: NaiveCandidate
    readonly naive: ToolAggregate
  }>
}

// Values of the default grid. leadTimePeriods and minSd stay at their defaults
// and are omitted from `core`. The product is 3 x 2 x 2 = 12 distinct candidates
// (Decision 33).
const ALPHA_VALUES: ReadonlyArray<number> = [0.1, 0.2, 0.3]
const K_SIGMA_VALUES: ReadonlyArray<number> = [2, 3]
const PERSIST_K_VALUES: ReadonlyArray<number> = [2, 3].filter(
  (v) => v <= defaultConfig.persistK,
)

// Naive grid: stock level outer, consumption limit inner (R20.2).
const NAIVE_STOCK_LEVELS: ReadonlyArray<number> = [30, 60, 90]
const NAIVE_CONSUMPTION_LIMITS: ReadonlyArray<number> = [15, 30, 60]

const MIN_TUNING_SEED = 1
const MAX_TUNING_SEED = 20

// Deterministic grid: fixed nested order (alpha, kSigma, persistK), first
// `count` entries, cycling when count exceeds the product.
export const buildCandidateGrid = (count: number): Candidate[] => {
  if (!Number.isInteger(count) || count < 1) {
    throw new Error('count must be a positive integer')
  }
  const all: Candidate[] = []
  for (const alpha of ALPHA_VALUES) {
    for (const kSigma of K_SIGMA_VALUES) {
      for (const persistK of PERSIST_K_VALUES) {
        all.push({ core: { alpha, kSigma, persistK } })
      }
    }
  }
  const out: Candidate[] = []
  for (let i = 0; i < count; i++) {
    out.push({ core: { ...all[i % all.length].core } })
  }
  return out
}

export const buildNaiveGrid = (): NaiveCandidate[] => {
  const out: NaiveCandidate[] = []
  for (const naiveStockLevel of NAIVE_STOCK_LEVELS) {
    for (const naiveConsumptionLimit of NAIVE_CONSUMPTION_LIMITS) {
      out.push({ naiveStockLevel, naiveConsumptionLimit })
    }
  }
  return out
}

// Null recall ranks lowest.
const recallRank = (a: ToolAggregate): number => a.recall ?? -1

// One selection rule for both tools (R14.3, R14.6, R20.3): keep entries whose
// falseActionRate is non-null and within the limit, take the highest recall,
// break ties by the lower signalsPerPeriodAll. Returns the index or -1.
const selectBestIndex = (
  aggregates: ReadonlyArray<ToolAggregate>,
  maxFalseActionRate: number,
): number => {
  let bestIndex = -1
  aggregates.forEach((cur, i) => {
    const rate = cur.falseActionRate
    if (rate === null || rate > maxFalseActionRate) return
    if (bestIndex === -1) {
      bestIndex = i
      return
    }
    const best = aggregates[bestIndex]
    const better =
      recallRank(cur) > recallRank(best) ||
      (recallRank(cur) === recallRank(best) &&
        cur.signalsPerPeriodAll < best.signalsPerPeriodAll)
    if (better) bestIndex = i
  })
  return bestIndex
}

const validateNaiveCandidates = (
  naiveCandidates: ReadonlyArray<NaiveCandidate>,
): void => {
  if (naiveCandidates.length === 0) {
    throw new Error('naiveCandidates must contain at least one candidate')
  }
  naiveCandidates.forEach((c, i) => {
    if (!Number.isFinite(c.naiveStockLevel)) {
      throw new Error(
        `naiveCandidates[${i}].naiveStockLevel must be a finite number`,
      )
    }
    if (!Number.isFinite(c.naiveConsumptionLimit)) {
      throw new Error(
        `naiveCandidates[${i}].naiveConsumptionLimit must be a finite number`,
      )
    }
  })
}

export const tune = (
  candidates: ReadonlyArray<Candidate>,
  naiveCandidates: ReadonlyArray<NaiveCandidate>,
  tuningSeeds: ReadonlyArray<number>,
  synthConfig: SynthConfig,
): TuningResult => {
  // All validation happens before any Dataset is generated.
  validateSynthConfig(synthConfig)
  if (candidates.length !== synthConfig.tuningCandidateCount) {
    throw new Error(
      `tuningCandidateCount is ${synthConfig.tuningCandidateCount} but ${candidates.length} candidates were given`,
    )
  }
  validateNaiveCandidates(naiveCandidates)
  for (const seed of tuningSeeds) {
    if (
      !Number.isInteger(seed) ||
      seed < MIN_TUNING_SEED ||
      seed > MAX_TUNING_SEED
    ) {
      throw new Error(
        `Seed ${String(seed)} is not a Tuning_Seed: must be an integer from ${MIN_TUNING_SEED} to ${MAX_TUNING_SEED}`,
      )
    }
  }
  if (tuningSeeds.length === 0) {
    throw new Error('tuningSeeds must contain at least one Seed')
  }

  // Core configs are built before any generation so errors propagate first (R16.6).
  const coreConfigs = candidates.map((c) => buildConfig(c.core))

  // Each Dataset depends only on the Seed, so generate once and share it.
  const datasets = tuningSeeds.map((seed) => generate(seed, synthConfig))

  const perCandidate = candidates.map((candidate, i) => {
    const results: EvaluationResult[] = datasets.map((ds) =>
      evaluateSeed(ds, coreConfigs[i], synthConfig),
    )
    return { candidate, cyberstride: aggregate(results).cyberstride }
  })

  const perNaiveCandidate = naiveCandidates.map((candidate) => {
    const evalConfig: SynthConfig = {
      ...synthConfig,
      naiveStockLevel: candidate.naiveStockLevel,
      naiveConsumptionLimit: candidate.naiveConsumptionLimit,
    }
    const results: NaiveEvaluationResult[] = datasets.map((ds) =>
      evaluateNaiveSeed(ds, evalConfig),
    )
    return { candidate, naive: aggregateNaive(results) }
  })

  const bestIndex = selectBestIndex(
    perCandidate.map((e) => e.cyberstride),
    synthConfig.maxFalseActionRate,
  )
  const bestNaiveIndex = selectBestIndex(
    perNaiveCandidate.map((e) => e.naive),
    synthConfig.maxFalseActionRate,
  )

  return {
    selected: bestIndex === -1 ? null : perCandidate[bestIndex].candidate,
    selectedNaive:
      bestNaiveIndex === -1
        ? null
        : perNaiveCandidate[bestNaiveIndex].candidate,
    satisfiedMaxFalseActionRate: bestIndex !== -1,
    perCandidate,
    perNaiveCandidate,
  }
}
