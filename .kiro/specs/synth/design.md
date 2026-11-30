# Design Document

## Overview

Synth is a pure TypeScript module in `src/synth` with two jobs: generate seeded synthetic `Dataset`s with injected, labelled faults, and run an evaluation harness that feeds those Datasets to Cyberstride (`src/core`) and to a naive fixed-threshold dashboard, then reports signals-per-period, stockout recall, and false action rate, tuned on one seed range and reported on another.

Synth treats `src/core` as a fixed, unmodified dependency, imported only through `emptyState`, `ingest`, `signalsAt`, `buildConfig`, `defaultConfig`, `validateConfig`, and the types in `src/core/types.ts`. Everything else in this document is new code under `src/synth`.

## Architecture

```mermaid
flowchart LR
    SEED[Seed] --> GEN[generate.ts]
    GEN --> DS[Dataset: reports, faultLabels, roster]
    DS --> HARN[evaluate.ts]
    HARN -->|ingest each report| CORE[src/core: ingest / signalsAt]
    HARN -->|read latest report per period| NAIVE[naive.ts: Naive_Dashboard]
    CORE --> METRICS[metrics: signals/period, recall, lead time, false action rate]
    NAIVE --> METRICS
    METRICS --> TUNE[tune.ts: grid search on Tuning_Seeds 1-20]
    METRICS --> REPORT[report.ts: Held_Out_Seeds 101-120]
    TUNE --> REPORT
```

`generate.ts` output never depends on a Cyberstride `Config`, so a Dataset for a given Seed is produced once and reused across every candidate in the tuning grid and in the final report (see Runtime Estimate).

## File Layout

```
src/synth/
  config.ts          SynthConfig type, defaultSynthConfig, buildSynthConfig (single Config_Validator, R2.7)
  config.test.ts
  rng.ts             mulberry32, derived streams per concern (grid/noise/faults, Decision 1)
  rng.test.ts
  validate.ts        id validation shared by generate.ts (R2.2)
  generate.ts        generate(seed, config?) -> Dataset (R1-R4, R9)
  generate.test.ts / generate.property.test.ts
  faults.ts          injectSurge, injectDelayedResupply, injectSilentFacility, injectSpike (R5-R8)
  faults.property.test.ts
  naive.ts           naiveFlagsAt(dataset, period, config) -> ReadonlyArray<NaiveFlag> (R10)
  naive.property.test.ts
  evaluate.ts        evaluateSeed(dataset, coreConfig, synthConfig) -> EvaluationResult (R11-R13, R16)
  evaluate.property.test.ts
  tune.ts            tune(candidates, synthConfig) -> TuningResult (R14)
  tune.test.ts
  report.ts          report(tuned, synthConfig) -> Report, formatReport(report) -> string (R15)
  report.test.ts
  index.ts           re-exports the public API (Decision 18)
  index.test.ts

scripts/             outside src/synth; may use Node APIs; never run by `npm test`
  time-one-seed.bench.ts   times one default-grid seed evaluation (see Scripts and Results Document)
  evaluate.script.ts       tunes on seeds 1-20, reports on 101-120, writes docs/evaluation-results.md
vitest.scripts.config.ts   vitest config that includes only scripts/**/*.script.ts
```

## Components and Interfaces

### `config.ts`

```ts
export type SynthConfig = {
  readonly facilityCount: number
  readonly commodityCount: number
  readonly periodCount: number
  readonly surgeCount: number
  readonly delayCount: number
  readonly silentCount: number
  readonly spikeCount: number
  readonly resupplyIntervalPeriods: number
  readonly safetyPeriods: number
  readonly surgeFactor: number
  readonly spikeFactor: number
  readonly naiveStockLevel: number
  readonly naiveConsumptionLimit: number
  readonly maxFalseActionRate: number
  readonly tuningCandidateCount: number // positive integer, default 12 (R2.7, R14.8)
  readonly openingStock: ReadonlyArray<number> | number // per-series array, or one value for all series
}

// Defaults: facilityCount 12, commodityCount 4, periodCount 90, tuningCandidateCount 12,
// safetyPeriods 7 (equal to defaultConfig.leadTimePeriods, the lowest value R2.7 allows;
// a clean series then stays at or above leadTimePeriods of stock just before each delivery).
export const defaultSynthConfig: SynthConfig
// Throws an Error naming the first invalid field (R2.7). The single Config_Validator.
export const validateSynthConfig: (config: SynthConfig) => void
export const buildSynthConfig: (overrides?: Partial<SynthConfig>) => SynthConfig
```

The `safetyPeriods` bound is read from `defaultConfig.leadTimePeriods` imported from `src/core` (R2.7, R16.1), not copied as a literal, and a violation throws an error naming `safetyPeriods`. `validateSynthConfig` checks Synth fields only; Cyberstride overrides are validated by `buildConfig` (Decision 22).

`validateSynthConfig` is the one function required by R2.7; `generate`, `naiveFlagsAt`, `evaluateSeed`, `tune`, and `report` all call it (directly or by requiring a `SynthConfig` built through `buildSynthConfig`) before doing any work, so the "named field, no result" rule in R2.7 and R17.3 holds everywhere without duplicating the range checks.

### `rng.ts`

```ts
export type Rng = () => number // [0, 1)
export const mulberry32: (seed: number) => Rng
// One Rng per concern, all derived from the same Seed, so changing noise draws
// does not shift fault placement or grid identifiers (Decision 1).
export const makeStreams: (seed: number) => {
  readonly grid: Rng
  readonly noise: Rng
  readonly faults: Rng
}
```

### `generate.ts`

```ts
export const generate: (seed: number, config?: SynthConfig) => Dataset
```

Rejects a non-integer or out-of-range `seed` (R1.4) and an invalid `config` (via `validateSynthConfig`, R2.4/R2.7) before drawing any randomness, so a rejected call allocates nothing. Builds the roster (R2.1-R2.3, R2.6) from `streams.grid`, draws per-series base rates and noisy `consumed` plus the periodic resupply schedule (R4) from `streams.noise`, places faults (R5-R8) and their overrides from `streams.faults`, then assembles balanced Reports (R3) and sorted `FaultLabel`s (R9.7). Never mutates its `config` argument or any input (R1.5).

### `faults.ts`

```ts
export const chooseFaultSeries: (
  rng: Rng,
  seriesIds: ReadonlyArray<{ facilityId: string; commodityId: string }>,
  counts: { surgeCount: number; delayCount: number; silentCount: number; spikeCount: number },
  commodityCount: number,
) => { surge: ...; delay: ...; silent: ...; spike: ... } // disjoint partition, R9.1, R9.8

export const injectSurge: (series: SeriesDraft, firstPeriod: number, config) => SeriesDraft
export const injectDelayedResupply: (series: SeriesDraft, stockoutPeriod: number, config) => SeriesDraft
export const injectSilentFacility: (seriesList: SeriesDraft[], firstPeriod: number) => SeriesDraft[]
export const injectSpike: (series: SeriesDraft, spikePeriod: number, factor: number) => SeriesDraft
```

Each `inject*` function takes an already-balanced, fault-free `SeriesDraft` (base rate, noise, periodic resupply already applied) and returns a new draft with the fault's overrides applied and re-balanced, plus the `FaultLabel`. `chooseFaultSeries` encodes R9.1 (disjoint) and R9.8 (reject if counts exceed Series_Count) and R7.6 (silent facility excludes a facility with another fault).

### `naive.ts`

```ts
export type NaiveFlag = {
  readonly facilityId: string
  readonly commodityId: string
  readonly lowStock: boolean
  readonly highConsumption: boolean
}

export const naiveFlagsAt: (
  dataset: Dataset,
  period: number,
  config: SynthConfig,
) => ReadonlyArray<NaiveFlag>
```

One flag per series that meets either condition (R10.1, R10.3); a series meeting both still yields exactly one `NaiveFlag` with both booleans true. Reads `naiveStockLevel`/`naiveConsumptionLimit` only from `config` (R10.4) and only the latest report at or before `period` (R10.2, R10.5).

### `evaluate.ts`

```ts
export type EvaluationResult = {
  readonly seed: number
  readonly cyberstride: ToolMetrics
  readonly naive: ToolMetrics
}

export type ToolMetrics = {
  readonly signalsPerPeriodAction: number
  readonly signalsPerPeriodAll: number
  readonly stockoutLabelsTotal: number
  readonly stockoutLabelsSignalledEarly: number
  readonly leadTimes: ReadonlyArray<number> // one per early-signalled Stockout_Label
  readonly falseActionSeriesCount: number
  readonly falseActionEligibleCount: number // Clean_Series + Spike_Series count
  readonly falseActionPerPeriod: ReadonlyArray<number> // length periodCount, R13.4
  readonly spikeConsumptionShiftFalseAlerts: number // R13.6
}

export const evaluateSeed: (
  dataset: Dataset,
  coreConfig: Config, // src/core Config, built via buildConfig
  synthConfig: SynthConfig,
) => EvaluationResult
```

Ingests every Report of the Dataset into a fresh `emptyState()` exactly once, in generation order (R16.3), using the supplied `coreConfig`; if `ingest(state, report, coreConfig) === state` (same reference) for any Report, treats it as rejected and throws, naming the Report (R16.4). Then reads `signalsAt` and `naiveFlagsAt` at every period 0..Last_Period (R11.1) and folds the per-tool, per-Seed raw counts needed for R11-R13. `evaluateSeed` returns per-Seed totals, not ratios; `tune.ts` and `report.ts` aggregate totals across Seeds (R12.4, R13.2) and also compute the per-Seed-mean figures (R11.6, R13.4) from the same per-Seed `EvaluationResult`s, so one evaluation per Seed per candidate serves both kinds of aggregate (see Open Question 3).

### `tune.ts`

```ts
export type Candidate = {
  readonly core: Partial<Config> // alpha, kSigma, persistK, minSd, leadTimePeriods
  readonly naiveStockLevel: number
  readonly naiveConsumptionLimit: number
}

export type TuningResult = {
  readonly selected: Candidate | null
  readonly satisfiedMaxFalseActionRate: boolean
  readonly perCandidate: ReadonlyArray<{
    readonly candidate: Candidate
    readonly cyberstride: AggregateMetrics
    readonly naive: AggregateMetrics
  }>
}

export const tune: (
  candidates: ReadonlyArray<Candidate>,
  tuningSeeds: ReadonlyArray<number>, // each entry must be in 1..20, else rejected (R14.2, R14.10)
  synthConfig: SynthConfig,
) => TuningResult
```

Generates each Tuning_Seed's Dataset once (independent of `candidate`, see Runtime Estimate), then for each `candidate` builds the `Config` override with `buildConfig(candidate.core)` (R16.6), calls `evaluateSeed` for every Tuning_Seed, aggregates totals, and selects by R14.3 (max recall among candidates with false-action rate ≤ `maxFalseActionRate` on both Clean_Series and Spike_Series, ties broken by lower signals per period). Returns `selected: null` and `satisfiedMaxFalseActionRate: false` when no candidate qualifies (R14.4), never throwing for that case. Rejects any `tuningSeeds` entry outside 1..20 before evaluating anything (R14.2).

### `report.ts`

```ts
export type Report = {
  readonly seeds: ReadonlyArray<number> // 101..120
  readonly tuned: Candidate
  readonly cyberstride: ReportMetrics
  readonly naive: ReportMetrics
  readonly statement: string // honesty statement, Decision 16
}

export const report: (
  tuned: Candidate,
  heldOutSeeds: ReadonlyArray<number>, // each entry must be in 101..120 (R15.2, R15.7)
  synthConfig: SynthConfig,
) => Report

// Pure Markdown text, Decision 15. `tuningSeeds` is passed in only so R18.1 can list it.
export const formatReport: (report: Report, tuningSeeds: ReadonlyArray<number>) => string
```

`ReportMetrics` carries, per tool: signals per period (action and all), recall, mean lead time, false action rate, the per-period mean false action counts (R13.4), and `spikeConsumptionShiftFalseAlerts` (R13.6). `formatReport` renders exactly the R18 content (see Scripts and Results Document) and does no I/O.

## Data Models

```ts
export type FaultKind = 'demandSurge' | 'delayedResupply' | 'silentFacility' | 'oneOffSpike'

export type FaultLabel = {
  readonly kind: FaultKind
  readonly facilityId: string
  readonly commodityId: string
  readonly firstAffectedPeriod: number
  readonly lastAffectedPeriod: number
  readonly stockoutPeriod?: number // present only for delayedResupply (Stockout_Label)
}

export type Dataset = {
  readonly seed: number
  readonly facilities: ReadonlyArray<{ id: string; label?: string }>
  readonly commodities: ReadonlyArray<{ id: string; label: string }> // illustrative-placeholder label, R2.6
  readonly periodCount: number
  readonly reports: ReadonlyArray<ReportEvent> // src/core type, non-decreasing by period
  readonly faultLabels: ReadonlyArray<FaultLabel> // sorted by kind, facilityId, commodityId (R9.7)
}
```

`EvaluationResult`, `ToolMetrics`, `Candidate`, `TuningResult`, and `Report` are as declared under Components and Interfaces above; they are listed there because each is owned by exactly one module.

## Generation Algorithm

1. **Validate** `seed` (R1.4) and `config` (`validateSynthConfig`, R2.7); on failure, throw and produce nothing.
2. **Build roster**: `facilityCount` facility ids, `commodityCount` commodity ids (`streams.grid`), each 1-64 chars of letters/digits/hyphen/underscore, unique within its roster (R2.2). Attach the illustrative-placeholder commodity label (R2.6).
3. **Base rates and noise**: for each series, draw a per-series base consumption rate, then for periods 0..Last_Period draw `consumed` as a rounded, clamped-at-0-or-above normal sample around the base rate with sd ≈ 20% of the base rate (Decision 2), using `streams.noise`.
4. **Periodic resupply baseline**: deliver `received > 0` at every positive multiple of `resupplyIntervalPeriods`, sized so post-delivery stock covers forecast demand (`baseRate * resupplyIntervalPeriods`) plus `safetyPeriods * baseRate` (R4.3); `received = 0` elsewhere (R4.2).
5. **Choose fault series** disjointly (`chooseFaultSeries`, R9.1/R9.8), then for each fault apply its override to the pre-fault draft via the corresponding `inject*` function (R5-R8), each choosing its own timing window from `streams.faults` under the feasibility checks of R6.4/R6.7, R7.5, R8.6/R8.7.
6. **Balance and cap**: walk each series period by period, setting `stockOnHand = prevStock + received - consumed`, capping `consumed` so `stockOnHand >= 0` for Clean/Spike/Surge series (R4.5) or allowing the deliberate 0 for the `delayedResupply` stockout period, and capping `received` so no field exceeds 999,999,999 while keeping the balance difference 0 (R3.7).
7. **Assemble**: emit one `ReportEvent` per series per period in non-decreasing period order (R3.2), and the `FaultLabel`s sorted per R9.7.

## Evaluation Algorithm

1. For each Seed: generate its Dataset once (shared across candidates, see Runtime Estimate).
2. For a given `coreConfig`: `ingest` every Report once in order into a fresh `State`; verify no rejection (R16.3/R16.4).
3. For each period 0..Last_Period: call `signalsAt(state, period, coreConfig)` and `naiveFlagsAt(dataset, period, synthConfig)`; fold into running per-Seed totals for signals-per-period (R11), early-signal tracking per Stockout_Label (R12), and false-action tracking per Clean/Spike series (R13).
4. Aggregate per-Seed `EvaluationResult`s into totals (R12.4, R13.2) and per-Seed means (R11.6, R13.4).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Determinism and distinctness

For any Seed and SynthConfig, generating the Dataset twice with the same inputs yields deeply equal Datasets including Report order; for any two different Seeds in 1-20 ∪ 101-120 with the same SynthConfig, the two Reports arrays are not deeply equal.

**Validates: Requirements 1.1, 1.2**

### Property 2: Reports are valid and balanced

For any generated Dataset, every Report has an integer `period` and in-range string ids and quantities, Reports of a Series are non-decreasing by period with at most one Report per Series per period, and for every pair of consecutive-period Reports of the same Series the balance difference `|stockOnHand - (prevStockOnHand + received - consumed)|` is 0.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4**

### Property 3: Fault labels are consistent with the data

For any generated Dataset: every Stockout_Label's Series has `stockOnHand === 0` at `stockoutPeriod` and at no earlier period; every `stockOnHand === 0` Report belongs to a Series with a Stockout_Label; no `silentFacility` Series has a Report within its labelled range; and a `demandSurge` Series' mean `consumed` over its affected range exceeds its pre-fault mean.

**Validates: Requirements 9.3, 9.4, 9.5, 9.6**

### Property 4: Clean and spike series never stock out, and fault counts partition the grid

For any generated Dataset, every Clean_Series and Spike_Series has `stockOnHand > 0` in every period, no Series carries more than one Fault_Label, and the number of Clean_Series equals `facilityCount * commodityCount - (surgeCount + delayCount + spikeCount + commodityCount * silentCount)`.

**Validates: Requirements 4.4, 9.1, 9.2**

### Property 5: Every generated Report is accepted by Cyberstride

For any generated Dataset, ingesting its Reports one at a time in order into a fresh `State` never returns the same `State` reference back (no rejection).

**Validates: Requirements 16.3, 16.4**

### Property 6: Naive dashboard reads only past reports

For any Dataset and any Reading_Period, `naiveFlagsAt` output depends only on each Series' latest Report at or before that period, and withholding every Report after that period from the input does not change the output.

**Validates: Requirements 10.1, 10.2, 10.5**

### Property 7: Metrics are well-formed

For any evaluated Seed set, recall is `null` or in [0, 1]; signals-per-period, false-action rate, and per-period false-action means are finite and >= 0; mean lead time is `null` exactly when no Stockout_Label was signalled early.

**Validates: Requirements 11.5, 12.5, 12.6, 12.8, 13.2, 13.4, 13.5**

### Property 8: Invalid SynthConfig is rejected everywhere by the one validator

For any SynthConfig with exactly one field mutated to an out-of-range or wrong-type value, `generate`, `naiveFlagsAt`, `evaluateSeed`, `tune`, and `report` each reject the call with an error naming that field, and produce no result.

**Validates: Requirements 2.7**

### Property 9: Seed-range rejection for tuning and reporting

For any integer outside 1-20 given to `tune`, and for any integer outside 101-120 given to `report`, the call is rejected with an error naming the offending Seed, and no Dataset is produced for it.

**Validates: Requirements 14.1, 14.2, 15.1, 15.2**

### Property 10: Harness purity and reproducibility

For any Dataset and Config pair, calling `evaluateSeed` twice returns deeply equal results, and a deep copy of every input taken before the call is deeply equal to that input after the call.

**Validates: Requirements 15.5, 16.3** (general purity also exercised incidentally by Properties 1, 5, 6)

**Property reflection**: a candidate property "adding a Fault reduces Clean_Series count by exactly its own series" is subsumed by Property 4's count formula; a candidate property "stepSeries never throws" was dropped since R16.4 already requires surfacing rejection via reference identity, which Property 5 covers; "Report format is Markdown" was left as a unit test, not a property, since R15.3's required fields are a fixed list better checked by example.

## Error Handling

- Every rejection path (invalid `seed`, invalid `SynthConfig` field, infeasible fault placement, seed outside the tuning/report range, a rejected Report during ingest) throws a plain `Error` whose message names the offending field, Seed, or Series, per the specific requirement cited above. No function returns a partial result alongside a thrown error.
- `tune` with no qualifying candidate is not an error: it returns `{ selected: null, satisfiedMaxFalseActionRate: false, perCandidate: [...] }` (R14.4).
- `naiveFlagsAt` for a Series with no Report at or before the period silently omits that Series (R10.5); this is normal, not an error.
- All validation happens before any randomness is drawn or any Report is ingested, so a rejected call never partially mutates a result object and never leaves a Dataset half-built.

## Testing Strategy

- **Libraries**: Vitest with `describe`/`it`/`expect` imported explicitly (no globals), `fast-check` for property tests, per the steering file and R17.1.
- **Property test iterations**: 100 generated cases for pure properties (Properties 2, 3, 4, 6, 8, 9 operate on generated Datasets, SynthConfigs or Seeds without running `signalsAt`); 20 cases for full-Dataset properties that ingest through Cyberstride or call `evaluateSeed`, `tune` or `report` (Properties 1, 5, 7, 10), per Decision 17 and R17.2.
- **Grid sizes**: generation-only properties (1 to 4, 6) may use the default grid. Any property that calls `evaluateSeed`, `tune` or `report` on real data (Properties 7 and 10, and the valid-input halves of 8 and 9) uses a small grid of about 2 facilities × 2 commodities × 20 periods, built with `buildSynthConfig` and fault counts that fit it (for example `surgeCount` 1, `delayCount` 1, `silentCount` 0, `spikeCount` 1; `tuningCandidateCount` 2). The default grid is used only by the evaluation script and the timing bench. The small-grid `signalsAt` sweep is about `4 * Σ_{k=1}^{20} k² = 4 * 2,870 ≈ 11,500` element-copies, roughly 1,000 times smaller than a default-grid seed, so one evaluation should take well under a millisecond to a few milliseconds at the pessimistic rate. Even 20 cases times a few candidates times two Seeds stay far inside the budget; this is to be confirmed by the first suite run.
- **Unit tests**: one or two examples per function for the specific numeric cases in the requirements (e.g., default-grid Clean_Series count of 37, the exact honesty statement text, `NaiveFlag` with both booleans true, R15.3's required report fields) and for edge cases not naturally reached by the property generators (seed 0, seed 4,294,967,295, `spikeCount` at the eligibility boundary of R8.6). Kept few in number; properties carry the input-space coverage.
- **Time budget**: the full property suite must finish in <= 60s (R17.6) under the grid rules above. The tuning loop and held-out report never run inside this suite (R14.9, see Runtime Estimate and Scripts and Results Document).
- **Shrinking**: a failing property's shrunk counterexample and seed are reported as-is; generators and assertions are never narrowed to make a test pass (R17.5, steering file).

## Runtime Estimate

This section estimates the cost of one `signalsAt` sweep over a Dataset, then scales it to the tuning loop, so the grid size can be chosen with real numbers instead of a guess. **These are estimates to be measured against the actual implementation, not guarantees.**

**Mechanism.** `stepSeries` appends with `[...series.reports, stored]`: folding a Series to length k copies the array k times, costing about `1 + 2 + ... + k ≈ k²/2` element-copies. `signalsAt` calls `stockSignals` (one such fold, to compute `periodsOfStock` after each report) and `consumptionShiftSignal` (which calls `replaySeriesAt`, a second full fold) per Series — about 2 full folds, i.e. roughly `k²` copies per Series for a Series of length k at the time of the call. `silentSignal` and `dataQualitySignal` are O(k) each and are not the dominant term.

**Per-Dataset, per-candidate-config cost of one full evaluation** (default grid: S = 48 series, periodCount = 90, so by period p a series has up to p+1 Reports):

- Cost of `signalsAt` at period p, across all S series: `S * 2 * (p+1)² / 2 = S * (p+1)²`.
- Summed over p = 0..89 (i.e. k = 1..90): `Σk² = 90·91·181/6 = 246,415`.
- Total element-copies for one Seed's full `signalsAt` sweep (all 90 Reading_Periods): `48 * 246,415 ≈ 11,830,000` copies.
- `ingest`-ing the 48 * 90 = 4,320 Reports once costs a similar order (`stepSeries` is also called once per Report during ingest, each appending to that Series' growing array): `Σk` per series `= 90·91/2 = 4,095`, times 48 series `≈ 196,560` copies — about 60x smaller than the `signalsAt` sweep, so `signalsAt` dominates.
- Call `evalCopies(S, P) = S * Σ_{k=1}^{P} k²` for the `signalsAt` term; at the default grid `evalCopies(48, 90) ≈ 11,830,000`.

**Other O(k) terms.** `stepSeries` also runs `reports.filter(...)` for `nonCensoredCount`, `stockSignals` filters `series.reports` by period, and `forecastConsumption` runs a `filter(...).slice(...)` over the reports. The `forecastConsumption` filter only runs when `breachRun >= 1`, so it fires on a small share of replay steps. All of these are O(k) per replay step, so the sweep stays `O(S * periodCount³)` in step-work terms, the same order as the copy count above, with a larger constant. The order of magnitude does not change, and the first task's measurement captures it.

**Assumption**: 50-200 ns per copied array element is very likely pessimistic. Copying array references in V8 is more plausibly a few ns per element, so the table below is an upper bound, not a forecast. The first task measures one default-grid seed evaluation (`scripts/time-one-seed.bench.ts`, see Scripts and Results Document) and this estimate is revised from that measurement before the grid size or `tuningCandidateCount` is changed.

- Per Seed, per candidate: `11,830,000 * (50 to 200)ns ≈ 0.59 s to 2.37 s`.

**Tuning loop** (20 Tuning_Seeds, each candidate evaluated on all 20):

| Candidates | Seed-evaluations (×20) | Total copies | Time at 50ns | Time at 200ns |
|---|---|---|---|---|
| 12 | 240 | ≈ 2.84 × 10^9 | ≈ 142 s (2.4 min) | ≈ 568 s (9.5 min) |
| 81 | 1,620 | ≈ 1.92 × 10^10 | ≈ 959 s (16 min) | ≈ 3,836 s (64 min) |
| 243 | 4,860 | ≈ 5.75 × 10^10 | ≈ 2,877 s (48 min) | ≈ 11,508 s (192 min) |

(Generation itself is cheap — O(S * periodCount) per Seed, done once per Seed regardless of candidate count, and is not included above because it is negligible next to the `signalsAt` cost.)

**Report step** (20 Held_Out_Seeds, one candidate only): same per-Seed cost as one tuning row divided by 20, i.e. ≈ `20 * 0.59s` to `20 * 2.37s` ≈ **12 s to 47 s**, run once.

**Property tests** (R17.2, Decision 17): properties that run `signalsAt` sweeps use the small grid described in Testing Strategy, not the default grid, because a default-grid sweep is the dominant cost above. Properties that only generate or ingest (Properties 1 to 6) cost about the `ingest`-only figure (≈196,560 copies per default-grid seed). The suite budget is checked by running it, not assumed.

**Conclusion**: a 12-candidate grid is comfortably sub-5-minute even at the pessimistic 200 ns/copy estimate; an 81-candidate grid reaches into tens of minutes; a 243-candidate grid can reach multiple hours at the pessimistic end. These figures use the pessimistic per-element cost, so they are upper bounds. The grid size is `tuningCandidateCount` (default 12, Resolved Decision 1) and is revised only after the measurement.

### Lean mitigations (none modify `src/core`, per R16.2)

1. **Generate each Seed's Dataset once, reuse across all candidates.** Already reflected in `tune`'s design above: generation is seed-keyed and candidate-independent, so the `S * periodCount` generation cost is paid 20 times (once per Tuning_Seed), not `20 * candidateCount` times.
2. **Evaluate the naive dashboard separately from Cyberstride.** `naiveFlagsAt` is O(S) per period with no fold, so its contribution to the tuning loop is negligible; it does not need to share the expensive `signalsAt` loop and can be computed once per Seed per naive-threshold-pair, independent of the Cyberstride candidate fields.
3. **One `ingest` pass per Dataset per Cyberstride candidate.** `ingest` takes a `Config`, so the resulting `State` depends on the candidate's `alpha`/`kSigma`/`persistK`/`minSd`/`leadTimePeriods` — the State itself must be rebuilt per candidate, which is already what the cost table above charges for. There is no cheaper correct option without changing `src/core`.
4. **Cap the grid size with `tuningCandidateCount`** (default 12, R14.8), instead of searching a large grid by default.
5. **Run tuning from a standalone script** (`npm run evaluate`, R14.9), not inside the Vitest suite, so the 60 s test budget (R17.6) is never at risk from the tuning loop's cost.
6. **(Out of scope, user option only)** A future `src/core` change — an incremental `signalsAt` that caches per-Series state keyed by Reading_Period, or a batch "replay all periods once" API — would turn the `O(S * periodCount³)` sweep into `O(S * periodCount²)`, cutting the tuning loop by a factor of roughly 30 at periodCount = 90. This is not proposed as part of this spec, since R16.2 requires `src/core` to stay byte-for-byte unchanged; it is noted here only as a future option for the user to decide on separately.

## Scripts and Results Document

`src/synth` stays pure: no `fs`, no Node APIs, no `Date` (R16.5, R18.5). Everything that touches the file system or the clock-free-but-slow work lives in `scripts/`, which may use Node APIs and may import from `src/synth` and `src/core`. No new dependency is added: vitest is already installed, and there is no `tsx` or `ts-node`.

**`scripts/time-one-seed.bench.ts`** times one seed evaluation on the default grid. Run it with `npx vitest bench --run scripts/time-one-seed.bench.ts`. Before the Generator exists it builds its own default-grid-shaped stream: 48 series × 90 periods of balanced Reports from a deterministic pattern (no randomness), ingests them with `defaultConfig`, and calls `signalsAt` at every period 0..89. Once `generate` exists it is switched to `generate(seed)`. It is the first task, and its measurement replaces the Runtime Estimate figures.

**`scripts/evaluate.script.ts`** runs `tune` on Seeds 1 to 20 with `tuningCandidateCount` candidates, then `report` on Seeds 101 to 120 with the tuned values, then writes `docs/evaluation-results.md` from `formatReport` (R14.9, R18). It runs through vitest with a dedicated `vitest.scripts.config.ts` that includes only `scripts/**/*.script.ts` and sets `testTimeout` and `hookTimeout` to 0 (no limit), so the default 5 s per-test timeout does not kill it. `npm test` uses the default config and its default include pattern (`*.test.ts`, `*.spec.ts`), so it never picks up `*.script.ts` or `*.bench.ts` files. The tasks add `"evaluate": "vitest run --config vitest.scripts.config.ts"` to `package.json` (an edit only, no new dependency).

**`docs/evaluation-results.md`** (R18) is produced by `formatReport(report, tuningSeeds)` and contains, in a fixed order:
1. The Seeds used: Held_Out_Seeds 101 to 120 and the Tuning_Seeds used for tuning.
2. The chosen Cyberstride Config overrides and the chosen naive thresholds.
3. For the Naive_Dashboard and for Cyberstride on Seeds 101 to 120: signals per period (action and all), recall, mean lead time, false action rate, a summary of the per-period false action means (R13.4), and the number of spike false alerts (R13.6).
4. The honesty statement: synthetic data, not clinical advice, real reporting usually slower than one report per period.

Every number is written as computed, including results that favour the Naive_Dashboard. The file has no timestamp or other run-dependent value, so two runs give identical bytes. To keep that true across floating-point values, numbers are rendered with a fixed number of decimal places (see Open Question 3), `null` renders as a fixed token, and line endings are `\n`.

## Resolved Decisions

The user accepted all eight recommended answers to the earlier open questions. Each now lives in a requirement.

1. **Tuning grid size**: `tuningCandidateCount`, default 12, same for both tools, run as a standalone script (R14.8, R14.9).
2. **Fault timing source**: the Generator takes `warmupReports`, `persistK` and `leadTimePeriods` from `defaultConfig` (R1.7, Decision 19).
3. **`silent` on clean series**: confirmed consistent, no design change (R13.1).
4. **Clean-series false `stockoutRisk`**: `safetyPeriods >= defaultConfig.leadTimePeriods` is validated (R2.7, Decision 20).
5. **One result shape for both aggregations**: confirmed, per-Seed raw totals feed both (R11.6, R12.4, R13.2, R13.4).
6. **`src/core` imports**: `emptyState`, `defaultConfig` and `validateConfig` are allowed alongside the others (R16.1).
7. **Seed-list parameters**: `tune` and `report` take explicit Seed lists validated against 1..20 and 101..120 (R14.10, R15.7, Decision 21).
8. **Validator scope**: `validateSynthConfig` covers Synth fields only, `buildConfig` covers Cyberstride overrides (R2.7, Decision 22).

## Open Questions for Review

New questions found while updating the design. None is resolved here.

1. **Type-checking `scripts/`.** `tsconfig.app.json` includes only `src`, and `tsconfig.node.json` includes only `vite.config.ts`, so `tsc -b` would not check `scripts/` or `vitest.scripts.config.ts`. **Recommendation: add a small `tsconfig.scripts.json` that includes `scripts` and `vitest.scripts.config.ts`, copies the strict flags of `tsconfig.node.json`, sets `types` to `["node"]` and uses `moduleResolution: "bundler"`, and reference it from `tsconfig.json`.** Bundler resolution matters because `src` imports are extensionless, and `module: nodenext` (used by `tsconfig.node.json`) would reject them. The alternative is to accept vitest's transpile-only handling and lose type checking for the scripts.
2. **Will `npm run lint` pass on `scripts/`?** `eslint .` ignores only `dist`, so it lints `scripts/` and `vitest.scripts.config.ts` with the existing `**/*.{ts,tsx}` block (browser globals, not type-aware). Imports from `node:fs` and `node:path` are fine, and typescript-eslint's recommended set turns off `no-undef` for TypeScript, so a bare `process` should not fail either. I have not run eslint, so this is unverified. **Recommendation: write the scripts, run `npm run lint` once in the first task, and add a `scripts/**` block with `globals.node` to `eslint.config.js` only if it fails.**
3. **Byte-identical output and floating-point formatting (R18.6).** Raw `String(number)` output is deterministic for one engine but can print long or surprising forms (`0.30000000000000004`, `1e-7`), and means over 20 Seeds are not round numbers. **Recommendation: render every metric with `toFixed(4)`, render `null` as `n/a`, never print `-0` (normalise to 0), and sort every list explicitly before writing.** The per-period false action means can be summarised as mean, max, and the period of the max, to keep the document short.
4. **Candidate grid contents and size check.** `tune` takes a `candidates` list and `SynthConfig` also has `tuningCandidateCount`, so they can disagree. The requirements fix the count (R14.8) but not the dimensions or values. **Recommendation: add a pure `buildCandidateGrid(count)` in `src/synth/tune.ts` that returns exactly `count` candidates, each pairing one Cyberstride override (`alpha`, `kSigma`, `persistK`, with `minSd` and `leadTimePeriods` fixed) with one pair of naive thresholds, and make `tune` reject a `candidates` list whose length differs from `tuningCandidateCount`.** The concrete values are chosen in the tasks phase.
5. **Tuned `persistK` and `leadTimePeriods` versus generation.** The Generator fixes fault timing from `defaultConfig` (R1.7), so a candidate with a larger `persistK` or `leadTimePeriods` than the default is evaluated on Datasets whose faults were not placed for it. This is accepted in Decision 19, but it limits what the grid can find. **Recommendation: keep `leadTimePeriods` fixed at the default in the grid (it also bounds `safetyPeriods` by R2.7), and let the grid vary only `alpha`, `kSigma` and `persistK`, with `persistK` values no greater than the default.**
