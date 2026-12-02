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
  // 'deliveryTarget' (the default, Decision 34): each series starts at its Delivery_Target.
  // A number applies to every series; an array gives one value per series (R2.7, R3.5).
  readonly openingStock: ReadonlyArray<number> | number | 'deliveryTarget'
}

// Defaults: facilityCount 12, commodityCount 4, periodCount 90, tuningCandidateCount 12,
// safetyPeriods 10 (Decision 32), openingStock 'deliveryTarget' (Decision 34).
// The validator still requires safetyPeriods >= defaultConfig.leadTimePeriods (7, the lowest
// value R2.7 allows), so a clean series targets about 10 periods of cover just before each
// delivery, 3 more than leadTimePeriods. With 'deliveryTarget' a series starts at that same
// target, (resupplyIntervalPeriods + safetyPeriods) x baseRate rounded up, instead of a fixed 1,000.
export const defaultSynthConfig: SynthConfig
// Throws an Error naming the first invalid field (R2.7). The single Config_Validator.
export const validateSynthConfig: (config: SynthConfig) => void
export const buildSynthConfig: (overrides?: Partial<SynthConfig>) => SynthConfig
```

The `safetyPeriods` bound is read from `defaultConfig.leadTimePeriods` imported from `src/core` (R2.7, R16.1), not copied as a literal, and a violation throws an error naming `safetyPeriods`. `validateSynthConfig` checks Synth fields only; Cyberstride overrides are validated by `buildConfig` (Decision 22).

**Representation of the opening-stock default (Decision 34).** `openingStock` keeps its type and gains the string literal `'deliveryTarget'`, which becomes the default. A number or an array behaves exactly as before, so tests that pass explicit numbers (for example `openingStock: 400` on a small grid) keep working. The validator gains one branch: the literal is accepted, any other string is rejected with an error naming `openingStock`, and the existing number and array checks (integer from 0 to 999,999,999, array length `facilityCount` × `commodityCount`) are unchanged (R2.7). Two alternatives were considered and not used. A second field such as `openingStockMode` would have to be kept consistent with `openingStock` and would make a number or an array silently ignored under one mode. Using `undefined` as the marker for the target would not be explicit in the config and could not be named in a validation error. The validator cannot compute the target, because it depends on the base rate of each Series, so `generate` checks the computed value after it draws the base rate (R3.6).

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

Rejects a non-integer or out-of-range `seed` (R1.4) and an invalid `config` (via `validateSynthConfig`, R2.4/R2.7) before drawing any randomness, so a rejected call allocates nothing. Builds the roster (R2.1-R2.3, R2.6) from `streams.grid`, draws per-series base rates and noisy `consumed` plus the periodic resupply schedule (R4) from `streams.noise`, resolves the opening stock of each series after its base rate is drawn (see Generation Algorithm, step 3), places faults (R5-R8) and their overrides from `streams.faults`, then assembles balanced Reports (R3) and sorted `FaultLabel`s (R9.7). Never mutates its `config` argument or any input (R1.5).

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

Each `inject*` function takes an already-balanced, fault-free `SeriesDraft` (base rate, noise, periodic resupply already applied) and returns a new draft with the fault's overrides applied and re-balanced, plus the `FaultLabel`. `chooseFaultSeries` encodes R9.1 (disjoint) and R9.8 (reject if counts exceed Series_Count) and R7.6 (silent facility excludes a facility with another fault). The delayed resupply entry above is amended by the section Generator and Grid Fixes (task 13): the first affected period and the stockout period are no longer inputs but are found by simulating a natural decline.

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
3. **Base rates, opening stock and noise**: for each series, draw a per-series base rate. Then resolve the opening stock of the series, after the base rate is drawn: for `'deliveryTarget'` it is `Math.ceil(baseRate * resupplyIntervalPeriods + safetyPeriods * baseRate)`, the same expression as the delivery target of step 4, which is an integer; for a number it is that number; for an array it is the entry at the series index (R3.5). A resolved value that is not an integer from 0 to 999,999,999 throws an error that names `openingStock` and the series, before any Report is assembled (R3.6). Then for periods 0..Last_Period draw `consumed` as a rounded, clamped-at-0-or-above normal sample around the base rate with sd ≈ 20% of the base rate (Decision 2), using `streams.noise`.
4. **Periodic resupply baseline**: deliver `received > 0` at every positive multiple of `resupplyIntervalPeriods`, sized so post-delivery stock covers forecast demand (`baseRate * resupplyIntervalPeriods`) plus `safetyPeriods * baseRate` (R4.3); `received = 0` elsewhere (R4.2).
5. **Choose fault series** disjointly (`chooseFaultSeries`, R9.1/R9.8), then for each fault apply its override to the pre-fault draft via the corresponding `inject*` function (R5-R8), each choosing its own timing window from `streams.faults` under the feasibility checks of R6.4/R6.7, R7.5, R8.6/R8.7. The delayed resupply placement is amended by the section Generator and Grid Fixes (task 13).
6. **Balance and cap**: walk each series period by period, setting `stockOnHand = prevStock + received - consumed`, capping `consumed` so `stockOnHand >= 0` for Clean/Spike/Surge series (R4.5) or allowing 0 only at the stockout period of a `delayedResupply` series, which that series reaches by natural decline (R6.8, R6.9), and capping `received` so no field exceeds 999,999,999 while keeping the balance difference 0 (R3.7).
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

For any generated Dataset: every Stockout_Label's Series has `stockOnHand === 0` at `stockoutPeriod` and at no earlier period; every `stockOnHand === 0` Report belongs to a Series with a Stockout_Label; no `silentFacility` Series has a Report within its labelled range; and a `demandSurge` Series' mean `consumed` over its affected range exceeds its pre-fault mean. In addition, for every Stockout_Label with first affected period F and `stockoutPeriod` S, the stockout is reached by natural decline and not by a forced drain: F is a positive multiple of `resupplyIntervalPeriods`; `received` is 0 in every period from F through S and positive in S + 1, which is the `lastAffectedPeriod`; `stockOnHand` is non-increasing over the periods F - 1 through S; and `consumed` at S equals `stockOnHand` at S - 1 and is at most Max_Demand, the largest `consumed` value the demand model can draw (see Open Question 18). A generation call that rejects with the R6.7 infeasibility error is the documented outcome for a configuration that cannot host the Fault, not a counterexample, and a test may accept it only under the non-vacuity rule of Open Question 19.

**Validates: Requirements 6.2, 6.3, 6.8, 6.9, 9.3, 9.4, 9.5, 9.6, 9.9**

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
- **Grid sizes**: generation-only properties (1 to 4, 6) may use the default grid. Any property that calls `evaluateSeed`, `tune` or `report` on real data (Properties 7 and 10, and the valid-input halves of 8 and 9) uses a small grid of about 2 facilities × 2 commodities × 20 periods, built with `buildSynthConfig` and fault counts that fit it (for example `surgeCount` 1, `delayCount` 1, `silentCount` 0, `spikeCount` 1; `tuningCandidateCount` 2). Since task 13, a `delayCount` of 1 fits such a grid only when the opening stock allows a natural stockout inside 20 periods, which `openingStock: 'deliveryTarget'` does and a large numeric opening stock may not, and a configuration that does not fit is rejected under R6.7 (Open Question 19). The default grid is used only by the evaluation script and the timing bench. The small-grid `signalsAt` sweep is about `4 * Σ_{k=1}^{20} k² = 4 * 2,870 ≈ 11,500` element-copies, roughly 1,000 times smaller than a default-grid seed, so one evaluation should take well under a millisecond to a few milliseconds at the pessimistic rate. Even 20 cases times a few candidates times two Seeds stay far inside the budget; this is to be confirmed by the first suite run.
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

## Tuning Diagnosis Extension (task 12)

Task 11.1 failed: `npm run evaluate` threw "No candidate satisfied maxFalseActionRate (0.05)" and wrote no results files. Cyberstride's false action rate was 0.41 to 0.47 and its recall 0.18 to 0.20 across all 12 candidates, while the naive dashboard's false action rate was 0.003 to 0.073 and its recall 0 to 0.017. The user approved a diagnosis-only step (R19 to R21, Decisions 24 to 30). It adds breakdowns to the harness, selects the naive thresholds separately, and adds a tuning-only script that prints the table. It changes no default in `defaultSynthConfig` (including `safetyPeriods`), no Cyberstride candidate value, and nothing in `src/core`. Task 11.1 stays blocked until the user has seen the diagnosis. The generator and grid fixes that followed the data diagnosis are in the section Generator and Grid Fixes (task 13), which supersedes the statements of this section about `safetyPeriods` and the Cyberstride candidate values.

This section amends the Components and Interfaces entries for `evaluate.ts`, `tune.ts` and `report.ts`, and the Scripts section. Where this section and an earlier section disagree, this section wins for the items it names. No implementation code is written in this spec step.

### File layout additions

```
src/synth/
  table.ts                       formatTuningTable(tuning, maxFalseActionRate) -> string (R21.6, R21.7)
  table.test.ts                  optional unit tests
  evaluate-breakdown.property.test.ts   Properties 11 to 13
  tune.selected-naive.property.test.ts  Property 14
scripts/
  tune-diagnosis.script.ts       tunes on Seeds 1 to 20, prints the Tuning_Table, writes no file (R21)
```

`vitest.scripts.config.ts` includes `scripts/**/*.script.ts`, so `npm run evaluate` also picks up `tune-diagnosis.script.ts` (see Open Question 12). `package.json` is not changed.

### `evaluate.ts` changes (R19, R20.7)

New exported types. Every new field is additive; no existing field changes name, value or meaning (R19.11).

```ts
export type SplitCount = {
  readonly clean: number // on Clean_Series
  readonly spike: number // on Spike_Series
}

export type KindBreakdown = {
  readonly kind: string // a Signal_Kind (Cyberstride) or a Naive_Flag_Type (Naive_Dashboard)
  readonly signals: SplitCount // Action_Signals (Cyberstride) or flags (naive) over all Reading_Periods
  readonly series: SplitCount // distinct Series with at least one of them
}

export type MissedClassCount = {
  readonly missedClass: string
  readonly count: number
  // Present only on the Cyberstride class "other action kinds before stockoutPeriod":
  // per Signal_Kind, the number of Missed_Stockouts in that class that had an action Signal of that kind.
  readonly kinds?: ReadonlyArray<{ readonly kind: SignalKind; readonly count: number }>
}

// Added to ToolMetrics (per Seed) and to ToolAggregate (summed over Seeds, R19.10):
//   readonly falseActionSignalsTotal: number            // all false action Signals (flags) on Clean_Series and Spike_Series
//   readonly falseActionByKind: ReadonlyArray<KindBreakdown>   // fixed order, zero-filled
//   readonly missedStockouts: ReadonlyArray<MissedClassCount>  // fixed order, zero-filled
```

`SignalKind` is the type already exported from `src/core`, which R16.1 allows because `Signal` is imported from the same module; if the allow-list is read strictly, the kind is stored as `string` and the `kinds` field is typed `string`.

**Fixed orders.** `falseActionByKind` for Cyberstride lists `stockout`, `stockoutRisk`, `silent`, `consumptionShift`, `dataQuality`; for the naive tool it lists `lowStock`, `highConsumption`. `missedStockouts` for Cyberstride lists, in this order, "stockoutRisk only at or after stockoutPeriod", "other action kinds before stockoutPeriod", "advisory only", "nothing"; for the naive tool it lists "lowStock only at or after", "highConsumption only", "nothing". The display order is not the precedence order; precedence is stated in R19.7 and R19.8 and in Open Question 7. Entries with a zero count are present, so the shape never depends on the data.

**Counting rules.**
- Signal counts. For each Reading_Period and each Action_Signal on a Clean_Series or Spike_Series, add 1 to `signals.clean` or `signals.spike` of its kind. A Series that raises the same kind in 30 periods adds 30. `falseActionSignalsTotal` is the sum of these.
- Series counts. A Series is counted once per kind, in `series.clean` or `series.spike`, when it has at least one such Signal in any Reading_Period. A Series that raised two kinds is counted once under each, so the per-kind Series counts can sum to more than `falseActionSeriesCount`, but each is at most `falseActionSeriesCount`.
- Naive tool. A flag with both booleans true adds 1 under `lowStock` and 1 under `highConsumption`, and 1 to `falseActionSignalsTotal`. So for the naive tool the per-kind signal counts sum to at least `falseActionSignalsTotal`, and each is at most it.
- Missed classes. For each Stockout_Label not signalled early, the harness reads the per-period record of what the tool returned for that Series (kinds and tiers for Cyberstride, boolean flags for naive) at p < `stockoutPeriod` and at p ≥ `stockoutPeriod`, and applies the precedence of R19.7 or R19.8. The per-period view that `evaluateSeed` already builds is extended to keep, per Series, the set of action kinds, whether any advisory Signal occurred, and the set of all kinds. This adds memory proportional to the number of Series per period, and no extra `ingest` or `signalsAt` call.

**Naive-only path (R20.7).** The naive tool's metrics depend only on the Dataset and the two naive thresholds, never on a Cyberstride Config. Add:

```ts
export type NaiveEvaluationResult = {
  readonly seed: number
  readonly periodCount: number
  readonly naive: ToolMetrics
}

// Validates synthConfig, runs naiveFlagSweep, builds the naive ToolMetrics. No ingest, no signalsAt.
export const evaluateNaiveSeed: (dataset: Dataset, synthConfig: SynthConfig) => NaiveEvaluationResult

// Same aggregation as the naive half of `aggregate`.
export const aggregateNaive: (results: ReadonlyArray<NaiveEvaluationResult>) => ToolAggregate
```

`evaluateSeed` and `evaluateNaiveSeed` share one internal builder for the naive `ToolMetrics`, so `evaluateSeed(...).naive` and `evaluateNaiveSeed(...).naive` cannot drift (Property 13). `evaluateSeed`, `aggregate` and `EvaluationResult` keep their names and signatures. `report` keeps using `evaluateSeed` and `aggregate`.

### `tune.ts` changes (R14.3, R14.6, R14.8, R20)

```ts
export type Candidate = {
  readonly core: Partial<Config> // alpha, kSigma, persistK (minSd and leadTimePeriods stay at the defaults)
}

export type NaiveCandidate = {
  readonly naiveStockLevel: number
  readonly naiveConsumptionLimit: number
}

export type TuningResult = {
  readonly selected: Candidate | null                // Cyberstride, rule unchanged (R14.3)
  readonly selectedNaive: NaiveCandidate | null      // R20.3, R20.4
  readonly satisfiedMaxFalseActionRate: boolean      // Cyberstride, meaning unchanged
  readonly perCandidate: ReadonlyArray<{
    readonly candidate: Candidate
    readonly cyberstride: ToolAggregate
  }>
  readonly perNaiveCandidate: ReadonlyArray<{
    readonly candidate: NaiveCandidate
    readonly naive: ToolAggregate
  }>
}

export const buildCandidateGrid: (count: number) => Candidate[] // same core overrides, same order, as today (Open Question 11); superseded by task 13.4: 12 distinct candidates (Decision 33)
export const buildNaiveGrid: () => NaiveCandidate[] // 9 pairs, R20.2

export const tune: (
  candidates: ReadonlyArray<Candidate>,
  naiveCandidates: ReadonlyArray<NaiveCandidate>,
  tuningSeeds: ReadonlyArray<number>, // each in 1..20, else rejected (R14.2, R14.10)
  synthConfig: SynthConfig,
) => TuningResult
```

`buildNaiveGrid()` returns the pairs with the stock level as the outer loop and the consumption limit as the inner loop: (30, 15), (30, 30), (30, 60), (60, 15), (60, 30), (60, 60), (90, 15), (90, 30), (90, 60). The values are module constants in `tune.ts`, in the same way as the existing Cyberstride value lists, and `defaultSynthConfig` is not changed.

**Procedure.**
1. Validate `synthConfig`, then check `candidates.length === tuningCandidateCount` (Cyberstride only), and check that `naiveCandidates` is non-empty and every pair has finite fields (R20.6). Check every Seed is in 1..20 (R14.2). All of this happens before any Dataset is generated.
2. Build each Cyberstride override with `buildConfig(candidate.core)` (R16.6). Generate each Tuning_Seed's Dataset once and share it between both tools.
3. Cyberstride: for each candidate, run `evaluateSeed` on every Dataset with `synthConfig` unchanged and aggregate. The naive half of that result is computed with the default naive thresholds and is not used.
4. Naive: for each Naive_Candidate, run `evaluateNaiveSeed` on every Dataset with `{ ...synthConfig, naiveStockLevel, naiveConsumptionLimit }` and `aggregateNaive`.
5. Select with one shared internal function, applied once to the Cyberstride aggregates and once to the naive aggregates: keep entries whose `falseActionRate` is non-null and at most `maxFalseActionRate`, take the highest recall (null recall ranks as -1, as today), and break ties by the lower `signalsPerPeriodAll` (R14.3, R20.3). One function guarantees the same procedure for both tools (R14.6). When no entry qualifies it returns `null`, and `tune` returns `selected: null` or `selectedNaive: null` without throwing.

**Type change and ripple.** The minimal type change is to remove the naive fields from `Candidate` and add `NaiveCandidate` (Open Question 9). The ripple is small:
- `report.ts` reads `tuned.naiveStockLevel` and `tuned.naiveConsumptionLimit` in four places. It is changed so that `report(tuned, tunedNaive, heldOutSeeds, synthConfig)` takes the naive pair from `tunedNaive`. `Report.tuned` stays a `Candidate`, `Report.naiveThresholds` keeps its shape, and `formatReport` and `reportToJson` are not changed (R19.11). A missing `tuned` or `tunedNaive` gives the existing "tuned values are required" error (R15.6).
- `scripts/evaluate.script.ts` is changed only as far as needed to stay type-correct: it builds `buildNaiveGrid()`, calls `tune(candidates, naiveCandidates, tuningSeeds, synth)`, prints the table with `formatTuningTable`, throws a clear message if `selected` or `selectedNaive` is null (as it throws today for `selected`), and calls `report(tuning.selected, tuning.selectedNaive, heldOutSeeds, synth)`. It is not run in task 12.

### `table.ts` (R21.6, R21.7)

```ts
// Pure: no I/O, no Node API, no clock, no randomness.
export const formatTuningTable: (tuning: TuningResult, maxFalseActionRate: number) => string
```

Layout, with `\n` line endings and no timestamp:

1. The formatter does not know the Tuning_Seeds, so it prints no title line. The diagnosis script prints a title line naming the Seeds used, and the formatter's output starts at the first section header.
2. Section "Cyberstride candidates", a header row and one row per entry of `perCandidate`, in order: index, `alpha`, `kSigma`, `persistK` (a value absent from `core` prints as `default`), false action rate, false action Series over eligible Series (for example `236 / 480`), recall, Stockout_Labels signalled early over total, signals per period (action), signals per period (all), the false-action-by-kind cell, and the missed-stockout cell.
3. Section "Naive candidates", a header row and one row per entry of `perNaiveCandidate`, in order: index, `naiveStockLevel`, `naiveConsumptionLimit`, then the same metric columns.
4. A line `selected: alpha=..., kSigma=..., persistK=...` or `selected: none (no Cyberstride candidate satisfied maxFalseActionRate X)`, and a line `selectedNaive: naiveStockLevel=..., naiveConsumptionLimit=...` or `selectedNaive: none (no Naive_Candidate satisfied maxFalseActionRate X)`.

Cells: the by-kind cell lists, separated by `; `, each kind with any non-zero count as `kind signals c/s series c/s` (clean count, then spike count), or `-` when every count is zero. The missed-stockout cell lists every class as `class=count`, separated by `; `, with the Cyberstride "other action kinds" class followed by its kinds in parentheses, for example `other action kinds before stockoutPeriod=3 (silent 2, consumptionShift 1)`. Rates and per-period means use `toFixed(4)`, counts are plain integers, null is `n/a`, and `-0` becomes 0 (Open Question 13).

### `scripts/tune-diagnosis.script.ts` (R21)

Run with `npx vitest run --config vitest.scripts.config.ts scripts/tune-diagnosis.script.ts`. Imports `describe` and `it` from `vitest`, `defaultSynthConfig`, `buildCandidateGrid`, `buildNaiveGrid` and `tune` from `src/synth/*`, and `formatTuningTable` from `src/synth/table`. It does not import `report`, `formatReport`, `reportToJson` or any `node:` module.

One test, no timeout (the scripts config sets `testTimeout` to 0):
1. `tuningSeeds` is the literal list 1 to 20, with the same length and range guard as `evaluate.script.ts`.
2. `candidates = buildCandidateGrid(synth.tuningCandidateCount)`, `naiveCandidates = buildNaiveGrid()`.
3. `tuning = tune(candidates, naiveCandidates, tuningSeeds, synth)`.
4. `console.log` a title line with the Seeds used, then `formatTuningTable(tuning, synth.maxFalseActionRate)`, which includes `selected` and `selectedNaive`.
5. `console.log` an `Elapsed:` line (the one run-dependent line, kept outside `formatTuningTable`).
6. Never throws when `selected` or `selectedNaive` is null.

The script touches no Seed outside 1 to 20 and writes no file, which keeps `docs/evaluation-results.md` and `src/synth/evaluation-results.json` absent until task 11.1 is unblocked.

### Runtime estimate for the diagnosis run

Estimates, to be confirmed by task 12.9. The user's measured Cyberstride cost is about 190 ms of `signalsAt` and `ingest` work per Seed evaluation on the default grid.
- Cyberstride: 12 candidates × 20 Seeds × about 190 ms ≈ 46 s. The 12 candidates contain repeated core overrides (Open Question 11), so a deduplicated list would need about a third of that, but the list is left as it is. Task 13.4 makes the 12 candidates distinct, so the figure of about 46 s stands for the distinct list.
- Naive with the naive-only path: 9 pairs × 20 Seeds, each a `naiveFlagSweep` of about 48 Series × 90 periods = 4,320 reads plus grouping, estimated at a few milliseconds per Seed evaluation, so about 1 s in total.
- Naive without the naive-only path (running the full `evaluateSeed` for each pair): 9 × 20 × about 190 ms ≈ 34 s of unnecessary Cyberstride work.
- Dataset generation: 20 Datasets, once each, negligible.
- Total: about 47 s with the naive-only path, about 80 s without it. The naive-only path is added (Open Question 10).

### Additional Correctness Properties

### Property 11: By-kind false action breakdowns are consistent

For any evaluated Dataset on the small grid, for each tool: every per-kind distinct-Series count (clean plus spike) is at most `falseActionSeriesCount`; the sum over kinds of the per-kind distinct-Series counts is at least `falseActionSeriesCount`; for Cyberstride the sum over kinds of the per-kind Signal counts (clean plus spike) equals `falseActionSignalsTotal`; for the naive tool each per-kind flag count is at most `falseActionSignalsTotal` and their sum is at least it; and after `aggregate` over several Seeds every count equals the sum of the per-Seed counts.

**Validates: Requirements 19.4, 19.5, 19.6, 19.10**

### Property 12: Missed-stockout classes partition the missed stockouts

For any evaluated Dataset on the small grid and each tool, every class count is a non-negative integer and the class counts sum to `stockoutLabelsTotal` minus `stockoutLabelsSignalledEarly`, both per Seed and after `aggregate` over several Seeds; for Cyberstride the per-kind counts inside "other action kinds before stockoutPeriod" are each at most that class count.

**Validates: Requirements 19.7, 19.8, 19.9, 19.10**

### Property 13: The naive-only evaluation equals the naive part of the full evaluation

For any Dataset, Synth_Config and Cyberstride Config, `evaluateNaiveSeed(dataset, synthConfig).naive` is deeply equal to `evaluateSeed(dataset, coreConfig, synthConfig).naive`, and `aggregateNaive` of a list of naive-only results is deeply equal to the `naive` field of `aggregate` of the matching full results.

**Validates: Requirements 20.7**

### Property 14: The selected naive candidate satisfies the limit and has the highest recall

For any valid `maxFalseActionRate`, any non-empty Naive_Candidate list and a small grid with Tuning_Seeds within 1 to 20: if `selectedNaive` is non-null, its entry in `perNaiveCandidate` has a naive false action rate that is non-null and at most `maxFalseActionRate`, its recall is at least the recall of every other qualifying entry (null ranked lowest), and, among qualifying entries with equal recall, its `signalsPerPeriodAll` is the lowest; `selectedNaive` is null exactly when no entry qualifies, and then `tune` does not throw; two calls with the same inputs return deeply equal results.

**Validates: Requirements 20.3, 20.4, 20.5, 14.5**

### Testing additions

- Properties 11 to 13 run 20 cases each on the small grid (about 2 facilities × 2 commodities × 20 periods, built with `buildSynthConfig`), because each case calls `evaluateSeed`. Property 14 runs 20 cases with 2 Cyberstride candidates and 2 to 3 Naive_Candidates, and does not use the default grid (R14.9).
- Optional unit tests: a hand-built tiny Dataset for each Missed_Class of R19.7 and R19.8; `buildNaiveGrid()` returns exactly the 9 pairs in the order above; `buildCandidateGrid(12)` returns the same core overrides in the same order as before this change (superseded by task 13.4, which pins the 12 distinct candidates of Decision 33 instead); `formatTuningTable` on a small result (header rows, a null `selected`, a null `selectedNaive`, `n/a`, identical output on two calls); `report` rejects a missing `tunedNaive`.
- The diagnosis script is verified by running it once (task 12.9), not by `npm test`.

### Error Handling additions

- `tune` rejects an empty `naiveCandidates` list or a non-finite naive field with an error naming the field, before generating any Dataset (R20.6).
- `selected: null` and `selectedNaive: null` are results, not errors. The diagnosis script prints them and finishes (R21.5). `scripts/evaluate.script.ts` still throws when either is null, because it needs both to call `report`.

## Open Questions: Tuning Diagnosis (task 12)

Each question carries a recommended answer. The recommended answer is applied by default in tasks 12.1 to 12.9 unless the user decides otherwise, and each task's text says so. These follow the numbering of the five open questions above.

6. **Shape and definition of the false-action by-kind breakdown.** Counts of Signals over all Reading_Periods and counts of distinct Series answer different questions: a Series that raises `consumptionShift` every period after a surge adds many Signals but one Series. **Recommendation: report both, per kind, each split into Clean_Series and Spike_Series; `falseActionSignalsTotal` for the total; each per-kind Series count is at most `falseActionSeriesCount`, which relates the breakdown to the existing false action rate.** For the naive tool, a flag meeting both conditions counts once under each Naive_Flag_Type and once in the total. All fields are additive. (recommended, applied by default)
7. **Missed-stockout classes and precedence.** A missed Stockout_Label can fit more than one class (for example an action `silent` Signal before the stockout and a `stockoutRisk` Signal after it). **Recommendation: the four Cyberstride classes and three naive classes of R19.7 and R19.8, mutually exclusive, with this precedence: for Cyberstride, "other action kinds before stockoutPeriod" first (and its kinds listed), then "advisory only", then "stockoutRisk only at or after stockoutPeriod", then "nothing"; for the naive tool, "highConsumption only" first, then "lowStock only at or after", then "nothing".** Classes read the Signals of the labelled Series only. (recommended, applied by default)
8. **R14.6 conflicts with a separate naive candidate list.** R14.6 said the naive thresholds use "the same procedure, Seeds and candidate count", and R14.8 applied `tuningCandidateCount` to both tools. A 9-pair naive grid cannot satisfy "same candidate count" with 12 Cyberstride candidates. **Recommendation: amend R14.6 to say the same Tuning_Seeds and the same selection procedure, with each tool using its own candidate list, and amend R14.8 so `tuningCandidateCount` sizes the Cyberstride list only.** The edit is made in requirements.md (R14.3, R14.6, R14.8, R15.6, Decision 8, Decision 25). (recommended, applied by default)
9. **Minimal type change.** **Recommendation: a separate `NaiveCandidate` type and `buildNaiveGrid()`; remove the naive fields from `Candidate`, so it carries only `core`.** Keeping the naive fields on `Candidate` would leave two sources for the naive thresholds, and `report.ts` has to change anyway because it must read the selected naive pair, not a pair attached to the selected Cyberstride candidate. The change in `report.ts` is the new `tunedNaive` parameter and four reads; `scripts/evaluate.script.ts` is updated to match. `Candidate` keeps no naive fields. (recommended, applied by default)
10. **Naive-only evaluation path.** Without it, each of the 9 naive pairs would run the Cyberstride `ingest` and `signalsAt` work, about 190 ms per Seed evaluation, for results that do not depend on Cyberstride (about 34 s extra over 9 × 20 evaluations). **Recommendation: add `evaluateNaiveSeed` and `aggregateNaive`, built on the same internal naive metric builder as `evaluateSeed`, and prove them equal in Property 13. Estimated diagnosis run: about 47 s with the path, about 80 s without it.** (recommended, applied by default)
11. **The existing 12 Cyberstride candidates contain repeats.** The current `buildCandidateGrid` nests alpha, kSigma, persistK and then three naive pairs. With alpha at 0.1, 0.2 and 0.3, kSigma at 2, 3 and 4, and persistK at 2 and 3 (3 is the default), the first 12 entries are four distinct core overrides, each repeated three times with different naive pairs, and all use alpha 0.1. Once the naive pair is removed from `Candidate`, those repeats would be identical Cyberstride candidates, which may explain why the 12 Cyberstride results in the failed run varied so little. **Recommendation: do not change the Cyberstride candidate values or the evaluated set for this diagnosis, so the table is comparable with the failed run. `buildCandidateGrid(12)` returns the same core overrides in the same order, repeats included; a regression unit test pins this. Whether to deduplicate or widen the Cyberstride grid is left for the user to decide after seeing the table.** (recommended, applied by default) **Resolved by user decision after the table: the repeats are removed and the grid becomes 12 distinct candidates, see Resolved Open Question 16 and Decision 33. The recommendation above applied to task 12 only.**
12. **The scripts config picks up the new script in `npm run evaluate`.** `vitest.scripts.config.ts` includes every `scripts/**/*.script.ts`, so `npm run evaluate` would also run the diagnosis script, adding about 47 s. **Recommendation: accept this. The diagnosis script is read-only, `package.json` and the config stay unchanged as instructed, and narrowing the include pattern would stop the filter command in R21.8 from finding the script.** (recommended, applied by default)
13. **Tuning table format and location.** **Recommendation: a pure `formatTuningTable(tuning, maxFalseActionRate)` in a new `src/synth/table.ts`, not in `report.ts`, because `report.ts` is about held-out reports and the table is a tuning artefact. Number format follows Open Question 3: `toFixed(4)` for non-count numbers, plain integers for counts, `n/a` for null, `-0` as 0, `\n` line endings. The `Elapsed:` line is printed by the script, outside the formatter.** (recommended, applied by default)

## Generator and Grid Fixes (task 13)

Task 12.10 read the data behind candidate 9 on the Tuning_Seeds 1 to 20 and found two generator causes of the failed tuning run, plus the repeated candidates. The user approved three fixes (Decisions 31 to 33, R2.7, R6, R9.9, R14.8, R14.11, R14.12) and then a fourth change, the default opening stock `'deliveryTarget'` (Decision 34, R2.7, R3.5, R3.6, R6.7). All four are applied to the Tuning_Seeds only for now:

- At `stockoutPeriod - 1`, all 49 missed stockouts had at least 7.20 periods of cover (median 39.20, `stockOnHand` median 436 against a median `consumed` of 12). Stock then went to 0 in one period, because the Generator forces `consumed` at `stockoutPeriod` to equal the whole prior stock. Cyberstride sees a flat series and then a cliff, which no filter can forecast.
- 81 percent of the 590 false `stockoutRisk` signals on Clean_Series came one period before a delivery, at 4.5 to 7.0 periods of cover, while `safetyPeriods` (7) equals `leadTimePeriods` (7).
- The 12 Cyberstride candidates were 4 distinct core overrides, each repeated 3 times.
- The opening stock of 1,000 units gave 50 to 200 periods of cover at base rates of 20 to 5, which put a natural stockout out of reach for slow Series. Each Series now starts at its delivery target (Decision 34).

The fixes change every Dataset for every Seed, because `safetyPeriods` changes the delivery sizes, the opening stock changes the first deliveries and the stock curve, and the delayed resupply Series are built differently. Numbers from tasks 12.9 and 12.10 are therefore not comparable with the table of task 13.6. The fixes change nothing in `src/core`, nothing in `docs`, and never evaluate a Seed from 101 to 120. Task 11.1 stays blocked.

### Delayed resupply by natural decline (R6.2 to R6.9, R9.9)

The first affected period F and the stockout period S are no longer inputs. A pure planner finds them, and the injector builds the Series from the plan. These are interface sketches, not implementation code.

```ts
export type DelayedResupplyPlan = {
  readonly firstAffectedPeriod: number // F, a Scheduled_Delivery_Period
  readonly stockoutPeriod: number // S
}

// Pure and deterministic. Draws only the candidate order from `rng`. Returns null, and never throws,
// when no Scheduled_Delivery_Period admits an S in range. `opening` is the resolved integer opening
// stock of the Series, never the string 'deliveryTarget'.
export const planDelayedResupply: (
  draft: SeriesDraft,
  opening: number,
  config: SynthConfig,
  rng: Rng,
) => DelayedResupplyPlan | null

// Builds the series and the FaultLabel from a plan. Throws only when an invariant of R6.2, R6.3,
// R6.6, R6.8 or R6.9 does not hold after construction (a defect, not a placement outcome).
export const injectDelayedResupply: (
  draft: SeriesDraft,
  opening: number,
  config: SynthConfig,
  plan: DelayedResupplyPlan,
) => InjectResult

// generate.ts exports the constant used by Property 3 (Open Question 18):
export const MAX_SERIES_DEMAND: number
```

**Algorithm for one candidate Series.**
1. Candidate first affected periods are the Scheduled_Delivery_Periods F with F at most Last_Period - 1, tried in a seeded Fisher-Yates order drawn from `streams.faults`.
2. The prefix, periods 0 to F - 1, is the jitter-free periodic rebalance already used by the injectors: deliveries on the periodic schedule sized for the base rate and `safetyPeriods`, consumption capped so stock stays at least 1. It does not depend on F, so it is computed once per Series. The Normal_Demand of a period p is `draft.consumed[p]`.
3. From p = F, `received` is 0. With prev equal to the stock of p - 1 and d equal to the Normal_Demand of p: when d is less than prev, `consumed` is d and stock is prev - d; otherwise S is p, `consumed` is prev and stock is 0, and the walk stops. When the walk reaches Last_Period without a stockout, the candidate is rejected. Every scheduled delivery from F through S is skipped because `received` is 0 for the whole range, including the delivery at F + interval when S is that late.
4. The candidate is accepted when S is at least `leadTimePeriods` + `warmupReports` and at most Last_Period - 1 (7 + 7 = 14 and 88 under the defaults, 90 periods). The first accepted candidate in the seeded order wins.
5. After S the series follows the existing rule: the postponed delivery at S + 1 is sized like a normal delivery from stock 0, and the periodic schedule resumes at the next positive multiple of the interval greater than S + 1. When S + 1 is itself a multiple of the interval, the postponed and the scheduled delivery are the same delivery. Consumption after S is the Normal_Demand capped at the available stock minus 1.
6. The post-construction checks of the existing injector stay: `received` is 0 from F through S and positive at S + 1, `stockOnHand` is 0 at S, positive before S and in each of the `warmupReports` periods before S (R6.6), no second zero, the schedule is resumed after S + 1 and unchanged before F. The checks now guard against defects, since R6.6 holds by construction.

The previous rule chose S first (uniform in range) and set F to the latest scheduled delivery at or before S. That rule is replaced, because S is now a result of the decline.

**Delay Series selection (R6.7, Decision 34).** `generate` plans each Series of `choice.delay` with `planDelayedResupply`. When a chosen Series has no plan, `generate` throws the R6.7 infeasibility error before any Report is assembled. There is no substitution of another Series: under the defaults every Series stocks out about 10 periods after a skipped delivery (see Feasibility of S in range), so a placement exists for every Series and the error is not expected. Surge, silent and spike Series are chosen before and are never substituted, so Property 4's Clean_Series count formula still holds.

### Feasibility of S in range

The range for S is [`leadTimePeriods` + `warmupReports`, Last_Period - 1] = [14, 88] under the defaults, with 90 periods. Under the defaults each Series starts at its Delivery_Target, 17 × rate (interval 7 plus `safetyPeriods` 10), so the stock curve is in its steady regime from period 0. The derivation is in periods of cover, so it does not depend on the base rate of the Series (5 to 20):

1. A delivery tops stock up to 17 × rate, and 7 periods of demand then take 7 × rate off, so stock just before a scheduled delivery is about 10 × rate.
2. When the delivery at F is skipped, that 10 × rate is all that is left, and stock reaches 0 about 10 periods later, so S ≈ F + 10.
3. S must lie in [14, 88]. With F a positive multiple of 7 and at most Last_Period - 1 = 88, the admissible F range from 7 to 77, which is 11 candidate periods. F = 84 is a candidate that fails, since S ≈ 94 exceeds 88.

| F | S ≈ F + 10 | Inside [14, 88] |
|---|---|---|
| 7 | 17 | yes, 3 above the lower bound |
| 14 to 70 (9 values) | 24 to 80 | yes |
| 77 | 87 | yes, 1 below the upper bound |
| 84 | 94 | no |

Noise moves S by a period or two: the sum of ten demand draws with sd 20 percent of the rate has an sd of about 0.6 periods of cover, and the delivery jitter adds to it. Only F = 7 and F = 77 sit close to a bound, so the planner has about 9 comfortable candidates and needs only one. The R6.7 error needs a Series for which all 11 candidates fail, which is not expected under the defaults. This is a derivation, not a measurement. Task 13.2 confirms it with the default config on the Tuning_Seeds 1 to 20 (each must generate with `delayCount` delay labels).

The earlier scratch Monte Carlo of this section (opening stock 1,000, about 57 percent of Series admitting a placement, about 19 percent of Seeds with 3 admissible delay Series) is superseded by Decision 34 and no longer applies. Its cause was the opening stock, not the interval or `safetyPeriods`, and that cause is removed by the new default.

The opsroom scenario "Delayed resupply" (`delayCount` 1 on the default grid) takes its values from `defaultSynthConfig` with overrides, so it inherits `'deliveryTarget'` and needs no change.

### Property 3 invariant

Property 3 gains, for every `delayedResupply` label with first affected period F and `stockoutPeriod` S, using only the Dataset, the label and `resupplyIntervalPeriods`:

1. F is a positive multiple of `resupplyIntervalPeriods`, and the label's `lastAffectedPeriod` equals S + 1.
2. `received` is 0 in every period from F through S, and positive in S + 1.
3. `stockOnHand` is non-increasing over the periods F - 1 through S.
4. `consumed` at S equals `stockOnHand` at S - 1 and is at most Max_Demand.

Items 1 to 3 are exact. Item 4 is the no-cliff bound. It is exact because S is the first period whose Normal_Demand is at least the previous stock, so the stock at S - 1 is at most the Normal_Demand at S, and every Normal_Demand is at most Max_Demand. Max_Demand follows from the generator's own constants. The normal sample is `baseRate + sd * sqrt(-2 ln u1) * cos(2 pi u2)` with `sd` equal to 20 percent of the base rate and `u1` at least 2^-32 (`u1` is `1 - rng()` and `rng()` has 32 bits), so the normal factor is at most `sqrt(64 ln 2)`, about 6.66. With the highest base rate 20 this gives 20 × (1 + 0.2 × 6.66) = 46.64, which rounds to 47. The old forced drain gave a median `stockOnHand` of 436 at S - 1, which is also the `consumed` at S, and fails item 4. No statistical assertion is used, so the property cannot fail by chance.

### `safetyPeriods` default 10 (R2.7, R4.3)

`defaultSynthConfig.safetyPeriods` becomes 10 and the validator bound `defaultConfig.leadTimePeriods` is unchanged. Deliveries are then sized for `baseRate × interval + 10 × baseRate`, so a Series in the steady regime targets about 10 periods of cover just before a delivery, with the noise of 7 periods of demand (sd about 0.53 periods) as the margin above the lead time of 7. The change affects every Dataset, because delivery sizes change.

### `openingStock` default `'deliveryTarget'` (R2.7, R3.5, R3.6, Decision 34)

`defaultSynthConfig.openingStock` becomes `'deliveryTarget'`, and the type and the validator change as described under `config.ts`. `generate` resolves the value once per Series, right after it draws the base rate (Generation Algorithm, step 3), and passes the resolved integer to the injectors as `opening`. Both places in `generate.ts` that read `openingStock` today (the base draft loop and `openingOf`) use the same resolved values, so a Series cannot be built from one opening stock and labelled from another. A resolved value outside 0 to 999,999,999 is rejected with an error that names `openingStock` and the Series (R3.6); it can only happen with an extreme `safetyPeriods`, since the target is 17 × rate at most 20 × 17 = 340 under the defaults.

### Candidate grid (R14.8, R14.11, R14.12)

`buildCandidateGrid(count)` builds the list `alpha` in 0.1, 0.2, 0.3 (outer), `kSigma` in 2, 3, `persistK` in 2, 3 (inner), which is 12 distinct entries, then returns `count` entries and cycles from the start when `count` exceeds 12. The module constant for `kSigma` loses 4, and the legacy inner loop and `LEGACY_NAIVE_PAIR_COUNT` are removed. The `persistK` filter against `defaultConfig.persistK` stays, so 3 is kept. `buildNaiveGrid()` is unchanged (9 pairs). The order is: (0.1, 2, 2), (0.1, 2, 3), (0.1, 3, 2), (0.1, 3, 3), (0.2, 2, 2), (0.2, 2, 3), (0.2, 3, 2), (0.2, 3, 3), (0.3, 2, 2), (0.3, 2, 3), (0.3, 3, 2), (0.3, 3, 3). The runtime estimate of the diagnosis run is unchanged, because the count is still 12.

### Testing additions

- Property 3 (task 13.2) adds items 1 to 4 above to `checkDataset`, so the helper needs `resupplyIntervalPeriods` and `MAX_SERIES_DEMAND`. A generation call that throws the R6.7 infeasibility error may be accepted as the documented rejection only under the non-vacuity rule of Open Question 19: the test also asserts that a meaningful share of its runs produced Stockout_Labels and checked the invariant. Any other error fails the run. Two example tests keep the property from passing without any delay label: the default config for each Tuning_Seed 1 to 20 must generate with `delayCount` labels, and each label must satisfy items 1 to 4. No Seed from 101 to 120 is used.
- A unit test pins `buildCandidateGrid(12)` to the 12 distinct candidates in the order above and `buildCandidateGrid(13)` to the first one again at index 12, and replaces the regression test of task 12.6 that pinned the repeats, if that test exists.
- A unit test pins `defaultSynthConfig.safetyPeriods` to 10 and `defaultSynthConfig.openingStock` to `'deliveryTarget'`, the validator rejection of a `safetyPeriods` of 6 naming `safetyPeriods`, and the validator rejection of an unknown string such as `'target'` naming `openingStock`. A second unit test checks that, with `'deliveryTarget'`, the sum of `stockOnHand` and `consumed` in period 0 of each Series (which equals its opening stock, since `received` is 0 in period 0) is the target of some integer base rate between the generator's minimum and maximum base rate.
- Properties 4 and 7 to 14 and the opsroom simulation tests are rerun with the new generator. A test whose random grid can reach the R6.7 error is handled as in Open Question 19, and every such change is reported.

### Error Handling additions

- R6.7 stays a plain `Error` whose message names the `delayedResupply` constraints and says they are infeasible, thrown by `generate` before any Report is assembled, so no partial Dataset exists.
- `planDelayedResupply` returns null for a Series with no admissible F, so a placement miss is a normal result of the planner, and `generate` turns a miss for a chosen delay Series into the R6.7 error.
- A violated post-construction check is a defect and throws an error naming the Series, F and S, as today.
- A computed opening stock outside 0 to 999,999,999 throws an error that names `openingStock` and the Series (R3.6).

## Resolved Open Questions: Generator and Grid Fixes (task 13)

14. **Delayed resupply: replace the forced zero.** Resolved by the user. After the skipped delivery, consumption follows the normal noisy demand with no deliveries. Every scheduled delivery from F through S is skipped. S is the first period in which stock reaches 0, with `consumed` capped at the available stock. The postponed delivery arrives at S + 1 and the periodic schedule resumes. The labels keep `firstAffectedPeriod` F, `lastAffectedPeriod` S + 1 and `stockoutPeriod` S. Placement tries seeded candidate Scheduled_Delivery_Periods, simulates the decline, and accepts the first whose S is in range. R6.6 now holds naturally, and the generator still checks it (R6.2 to R6.9, Decision 31).
15. **Raise the default `safetyPeriods` to 10.** Resolved by the user, with the validator rule `safetyPeriods >= defaultConfig.leadTimePeriods` kept (R2.7, Decision 32).
16. **`buildCandidateGrid` returns 12 distinct Cyberstride candidates.** Resolved by the user, which also resolves Open Question 11: the repeats are removed by user decision. `alpha` 0.1, 0.2, 0.3 by `kSigma` 2, 3 by `persistK` 2, 3, nested `alpha`, `kSigma`, `persistK`; `kSigma` 4 is dropped; `persistK` stays within `defaultConfig.persistK`; the naive grid is separate and unchanged; a `count` above 12 cycles (R14.8, R14.11, R14.12, Decision 33).
17. **Feasibility of S in range with `safetyPeriods` 10, 90 periods and interval 7.** Resolved by the user (Decision 34). Each Series starts at its Delivery_Target, `(resupplyIntervalPeriods + safetyPeriods) × baseRate` rounded up, instead of a fixed 1,000 units. With `safetyPeriods` 10 stock runs out about 10 periods after a skipped delivery, whatever the base rate, so a natural stockout is feasible for every Series (see Feasibility of S in range). The substitution rule proposed here earlier, which chose the delay Series among those that admit a placement and used a `spare` pool, is therefore not needed and is removed together with its requirement. `chooseFaultSeries` gains no `spare` field. R6.7 stays: `generate` throws the infeasibility error only when a chosen Series admits no first affected period, which is not expected under the defaults. The representation is in `config.ts`: `openingStock` also accepts `'deliveryTarget'`, and numbers and arrays work as before (R2.7, R3.5, R3.6, R6.7).

## Open Questions: Generator and Grid Fixes (task 13)

Each question carries a recommended answer, applied by default in tasks 13.1 to 13.6 unless the user decides otherwise, and each task's text says so. Open Question 17 was resolved and moved to the list above.

18. **Is an exact no-cliff bound observable for Property 3?** Yes, with one dependency. Items 1 to 3 need nothing but the Dataset and the interval. The bound of item 4 needs Max_Demand, which is not in the Dataset: the base rate is not recoverable exactly from the Reports, and a bound based on the earlier consumption of the same Series could be exceeded by chance, so it is not used. Max_Demand is derived from the generator's constants (highest base rate 20, noise sd 20 percent, 32-bit uniform), which gives 47. **Recommendation: `generate.ts` exports `MAX_SERIES_DEMAND`, computed from `MAX_BASE_RATE`, `NOISE_SD_FRACTION` and the largest normal factor of the 32-bit Box-Muller step, with a comment showing the derivation, and the test imports it instead of hard-coding 47.** The constant is a generator constant, not a tuning constant, so R17.4 is respected. If the demand model changes, the constant changes with it and the property keeps its meaning. An alternative is to hard-code 47 in the test, which is simpler but drifts silently. (recommended, applied by default)
19. **Property tests on random grids can hit R6.7.** With natural decline, a random grid with `delayCount` above 0 can be infeasible: a short `periodCount` (the window for S is 14 to Last_Period - 1, so a 20-period grid leaves S from 14 to 18, and under `'deliveryTarget'` only F = 7, with S about 17, can fit), a pool with few Series, or a numeric `openingStock` that covers more periods than remain. This affects `faults.property.test.ts` (Properties 3 and 4), `naive.property.test.ts`, `evaluate.property.test.ts` and `evaluate-breakdown.property.test.ts` (small grid of 20 to 24 periods with a numeric opening stock of 200 to 1,000), and possibly the opsroom simulation tests that use `synthConfigFor`. R6.7 is the specified outcome, so a rejection is not a counterexample. A helper that catches the error and skips the run is not enough, because a property could then pass with no Stockout_Label ever generated. **Recommendation, as a rule: a property may accept the R6.7 rejection as the documented outcome only if the same test also asserts a non-vacuity counter. The counter counts the runs that generated at least one Stockout_Label and checked the natural-decline invariant (R6.8, R6.9, R9.9), and the test asserts after the run that this count is at least 25 percent of the runs. The helper accepts only an error whose message names the `delayedResupply` infeasibility, and any other error fails. Generators are never narrowed.** The 25 percent minimum is unchanged. To clear it with a wide margin, the test arbitraries (not the generators) include `openingStock` `'deliveryTarget'` (the real default, weight 4 against 1 for a number) and a `delayCount` weighted toward at least 1 (0 with weight 1, at least 1 with weight 3), and small-grid `periodCount` ranges are widened so a stockout window fits. Measured shares in three runs were 60 to 74 percent for Properties 3, 4 and 6 and 10 to 18 of 20 for Properties 10 to 13. Small-grid tests that need Stockout_Labels (Properties 12 and 14, and the missed-class checks) use `openingStock: 'deliveryTarget'`. Tests that pass explicit numbers, such as `openingStock: 400`, keep working, and count toward the share only when they generate labels. Task 13.2 reports every test file it touches with the measured share of runs that reached a delay label. If a share falls below the minimum, the test fails, and the user decides what to change in the test grid, without narrowing generators. (recommended, applied by default)
20. **Will `safetyPeriods` 10 remove the false `stockoutRisk` signals before deliveries?** Not proven. In the steady regime the cover just before a delivery is about 10 periods against a lead time of 7, so the margin is 3 periods with a noise sd of about 0.53, which should keep clean Series above the lead time. Under `'deliveryTarget'` the cover is already in that regime from period 0, so false signals can appear from the first delivery on. Cyberstride's filter also reacts to consumption noise, not only to cover, so the 590 false signals may not all come from the cover margin. **Recommendation: make no further change; task 13.6 prints the table and the user decides after seeing the false action rate and the by-kind breakdown.** The numbers of tasks 12.9 and 12.10 are not comparable with the new table, because every Dataset changes. (recommended, applied by default)
