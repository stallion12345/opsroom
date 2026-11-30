import { buildConfig, defaultConfig } from '../core/config'
import type { Config } from '../core/types'
import { validateSynthConfig } from './config'
import type { SynthConfig } from './config'
import { aggregate, evaluateSeed } from './evaluate'
import type { EvaluationResult, ToolAggregate } from './evaluate'
import { generate } from './generate'

// Open Questions 4 and 5 follow the design's recommended answers, pending user
// confirmation: a Candidate carries one Cyberstride override and one naive
// threshold pair, and the same count applies to both tools (R14.6).
//
// R14.6 says the naive thresholds are tuned with the same procedure. Here the
// naive pair travels with each candidate and the naive aggregate is reported per
// candidate, but selection (R14.3) uses Cyberstride metrics only.
export type Candidate = {
  readonly core: Partial<Config>
  readonly naiveStockLevel: number
  readonly naiveConsumptionLimit: number
}

export type TuningResult = {
  readonly selected: Candidate | null
  readonly satisfiedMaxFalseActionRate: boolean
  readonly perCandidate: ReadonlyArray<{
    readonly candidate: Candidate
    readonly cyberstride: ToolAggregate
    readonly naive: ToolAggregate
  }>
}

// Starting values for the default grid. They may be adjusted once tuning runs.
// leadTimePeriods and minSd stay at their defaults and are omitted from `core`.
const ALPHA_VALUES: ReadonlyArray<number> = [0.1, 0.2, 0.3]
const K_SIGMA_VALUES: ReadonlyArray<number> = [2, 3, 4]
const PERSIST_K_VALUES: ReadonlyArray<number> = [2, 3].filter(
  (v) => v <= defaultConfig.persistK,
)
// [naiveStockLevel, naiveConsumptionLimit]
const NAIVE_PAIRS: ReadonlyArray<readonly [number, number]> = [
  [10, 30],
  [20, 50],
  [30, 80],
]

const MIN_TUNING_SEED = 1
const MAX_TUNING_SEED = 20

// Deterministic grid: fixed nested order (alpha, kSigma, persistK, naive pair),
// first `count` entries, cycling when count exceeds the product.
export const buildCandidateGrid = (count: number): Candidate[] => {
  if (!Number.isInteger(count) || count < 1) {
    throw new Error('count must be a positive integer')
  }
  const all: Candidate[] = []
  for (const alpha of ALPHA_VALUES) {
    for (const kSigma of K_SIGMA_VALUES) {
      for (const persistK of PERSIST_K_VALUES) {
        for (const [naiveStockLevel, naiveConsumptionLimit] of NAIVE_PAIRS) {
          all.push({
            core: { alpha, kSigma, persistK },
            naiveStockLevel,
            naiveConsumptionLimit,
          })
        }
      }
    }
  }
  const out: Candidate[] = []
  for (let i = 0; i < count; i++) {
    const c = all[i % all.length]
    out.push({ core: { ...c.core }, naiveStockLevel: c.naiveStockLevel, naiveConsumptionLimit: c.naiveConsumptionLimit })
  }
  return out
}

// Null recall ranks lowest.
const recallRank = (a: ToolAggregate): number => a.recall ?? -1

export const tune = (
  candidates: ReadonlyArray<Candidate>,
  tuningSeeds: ReadonlyArray<number>,
  synthConfig: SynthConfig,
): TuningResult => {
  validateSynthConfig(synthConfig)
  if (candidates.length !== synthConfig.tuningCandidateCount) {
    throw new Error(
      `tuningCandidateCount is ${synthConfig.tuningCandidateCount} but ${candidates.length} candidates were given`,
    )
  }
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

  // Each Dataset depends only on the Seed, so generate once and reuse.
  const datasets = tuningSeeds.map((seed) => generate(seed, synthConfig))

  const perCandidate = candidates.map((candidate, i) => {
    const evalConfig: SynthConfig = {
      ...synthConfig,
      naiveStockLevel: candidate.naiveStockLevel,
      naiveConsumptionLimit: candidate.naiveConsumptionLimit,
    }
    const results: EvaluationResult[] = datasets.map((ds) =>
      evaluateSeed(ds, coreConfigs[i], evalConfig),
    )
    const agg = aggregate(results)
    return { candidate, cyberstride: agg.cyberstride, naive: agg.naive }
  })

  let bestIndex = -1
  perCandidate.forEach((entry, i) => {
    const rate = entry.cyberstride.falseActionRate
    if (rate === null || rate > synthConfig.maxFalseActionRate) return
    if (bestIndex === -1) {
      bestIndex = i
      return
    }
    const best = perCandidate[bestIndex].cyberstride
    const cur = entry.cyberstride
    const better =
      recallRank(cur) > recallRank(best) ||
      (recallRank(cur) === recallRank(best) &&
        cur.signalsPerPeriodAll < best.signalsPerPeriodAll)
    if (better) bestIndex = i
  })

  return {
    selected: bestIndex === -1 ? null : perCandidate[bestIndex].candidate,
    satisfiedMaxFalseActionRate: bestIndex !== -1,
    perCandidate,
  }
}
