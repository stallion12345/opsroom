# Implementation Plan: Synth

## Overview

Synth is implemented in TypeScript. The generator and harness live in `src/synth` and stay pure: no `fs`, no Node APIs, no `Date`, no `Math.random`, no DOM. Anything that touches the file system or runs long lives in `scripts/`, which may use Node APIs. `src/core` is never modified, and Synth imports from it only `emptyState`, `ingest`, `signalsAt`, `buildConfig`, `validateConfig`, `defaultConfig` and the `Config`, `ReportEvent` and `Signal` types (R16.1, R16.2).

Task 1 is a timing run on the default grid. It ends by stopping for the user's review, and no later task starts until the user has seen the measurement. After that the order is: config, validator and rng; roster and base generation; fault injection; label consistency and `generate` wiring; naive dashboard; `evaluateSeed`; tuning; report and `index.ts`; the evaluation script; the final run of `npm run evaluate`.

Testing rules: every test file imports `describe`, `it` and `expect` explicitly from `vitest`; property tests use `fast-check` with 100 runs for pure properties and 20 runs for properties that evaluate a full Dataset through Cyberstride; properties that call `evaluateSeed`, `tune` or `report` on real data (Properties 7 and 10, and the valid-input halves of 8 and 9) use a small grid of about 2 facilities × 2 commodities × 20 periods built with `buildSynthConfig`; the default grid is used only by the bench and the evaluation script. A failing property is reported with its shrunk counterexample and seed, and generators and assertions are never narrowed to make it pass (R17.5).

Requirement N is written RN. Property N refers to the numbered properties in design.md. Every top-level task ends with a required step that runs `npm test`, `npm run build` and `npm run lint`; all three must pass. Tuning and the held-out report are never run by `npm test` (R14.9).

## Tasks

- [x] 1. Timing run of one seed evaluation on the default grid (stop for user review)
  - [x] 1.1 Create `scripts/time-one-seed.bench.ts`
    - Import `bench` and `describe` explicitly from `vitest`, and `emptyState`, `ingest`, `signalsAt` and `defaultConfig` from `src/core` only
    - Build in the script, with no randomness, 48 series (12 facilities × 4 commodities) × 90 periods of balanced Reports from a deterministic pattern (for example `consumed` from a fixed arithmetic cycle, `received` at every 7th period sized to keep `stockOnHand` above 0, `stockOnHand` = previous + `received` - `consumed`)
    - One benchmark iteration ingests all 4,320 Reports with `defaultConfig`, then calls `signalsAt` at every period 0..89
    - Do not edit `src/core`, `package.json` or any config file in this task
    - _Requirements: R16.1, R16.2, R16.5_
  - [x] 1.2 Run `npx vitest bench --run scripts/time-one-seed.bench.ts` and record the result
    - If the bench file is not picked up by the default vitest config, report that and the exact command that worked, without adding dependencies
    - Report the measured time per seed evaluation
    - Report the revised tuning-loop estimate for `tuningCandidateCount` 12: 12 candidates × 20 Tuning_Seeds × measured time per seed, plus the held-out report estimate of 20 × measured time per seed, next to the design's Runtime Estimate figures (0.59 s to 2.37 s per seed)
    - _Requirements: R14.8, R14.9_
  - [x] 1.3 Check `npm run lint` and `npm run build` with the new `scripts/` file, and report (design Open Questions 1 and 2)
    - Report whether `eslint .` passes on `scripts/time-one-seed.bench.ts`, and whether `tsc -b` type-checks it at all (`tsconfig.app.json` includes only `src`, so it probably does not)
    - Do not fix anything beyond the new bench file in this task. A `scripts/**` block in `eslint.config.js` and a `tsconfig.scripts.json` are decided after the user has seen the report
    - _Requirements: R16.5_
  - [x] 1.4 Run `npm test`, `npm run build` and `npm run lint`; all three must pass, or any failure caused by the `scripts/` file must be reported in the measurement report
  - [x] 1.5 STOP and present the measurement report to the user
    - Present the time per seed evaluation, the revised tuning-loop and held-out estimates, and the lint and build findings
    - State plainly that no later task starts until the user has seen the measurement and said to continue
    - Do not begin task 2 in the same turn

- [x] 2. Synth config, validator and rng
  - [x] 2.1 Create `src/synth/config.ts`
    - Export `SynthConfig`, `defaultSynthConfig` (12 facilities, 4 commodities, 90 periods, `surgeCount` 2, `delayCount` 3, `silentCount` 1, `spikeCount` 2, `resupplyIntervalPeriods` 7, `safetyPeriods` 7, `surgeFactor` 2.5, `spikeFactor` 4, `tuningCandidateCount` 12, plus starting values for `naiveStockLevel`, `naiveConsumptionLimit`, `maxFalseActionRate` and `openingStock`), `validateSynthConfig` and `buildSynthConfig(overrides?)`
    - `validateSynthConfig` is the single Config_Validator: it checks every R2.7 range, throws an `Error` naming the first invalid field, and checks `safetyPeriods` against `defaultConfig.leadTimePeriods` imported from `src/core`, not copied as a literal
    - It checks Synth fields only; Cyberstride overrides are validated by `buildConfig` (Decision 22)
    - _Requirements: R2.1, R2.3, R2.4, R2.7, R3.6, R14.8, R16.1_
  - [x] 2.2 Create `src/synth/rng.ts`
    - Implement `mulberry32(seed)` returning a function in [0, 1), and `makeStreams(seed)` returning separate `grid`, `noise` and `faults` streams derived from one Seed
    - Use no `Math.random`, `Date` or `performance`
    - _Requirements: R1.3, R1.1_
  - [ ]* 2.3 Write unit tests in `src/synth/config.test.ts` and `src/synth/rng.test.ts`
    - Defaults pass the validator; each R2.7 field rejected with its name in the message; `safetyPeriods` below `defaultConfig.leadTimePeriods` rejected naming `safetyPeriods`; same Seed gives the same stream; the three streams differ
    - _Requirements: R2.7, R1.3_
  - [x] 2.4 Run `npm test`, `npm run build` and `npm run lint`; all three must pass before moving on

- [x] 3. Roster and base generation (noise, periodic resupply, balance)
  - [x] 3.1 Create `src/synth/validate.ts` and the first version of `src/synth/generate.ts` (no faults yet)
    - `validate.ts` checks identifiers: 1 to 64 characters of letters, digits, hyphens and underscores, unique within a roster, and accepted by Cyberstride's report validation
    - `generate(seed, config?)` validates the Seed (integer 0 to 4,294,967,295, error message contains the invalid value) and the config before drawing any randomness, then builds the roster from `streams.grid` with the illustrative-placeholder commodity label
    - Draw a per-series base rate and noisy integer `consumed` (rounded, clamped at 0, sd about 20 percent of the base rate) from `streams.noise`
    - Apply the periodic resupply baseline: `received` > 0 at every positive multiple of `resupplyIntervalPeriods`, sized so post-delivery stock covers `baseRate × resupplyIntervalPeriods` plus `safetyPeriods × baseRate`; `received` 0 elsewhere; add seeded jitter to quantity only
    - Balance period by period: `stockOnHand` = previous + `received` - `consumed`, previous taken from the opening stock for a Series' first period, cap `consumed` at `stockOnHand` minus 1 so stock stays above 0, and cap `received` so no value exceeds 999,999,999
    - Emit Reports in non-decreasing period order, at most one per Series per period; never mutate the config or any input
    - _Requirements: R1.1, R1.3, R1.4, R1.5, R1.6, R2.1, R2.2, R2.3, R2.5, R2.6, R3.1, R3.2, R3.3, R3.4, R3.5, R3.7, R3.8, R4.1, R4.2, R4.3, R4.4, R4.5, R4.6_
  - [x] 3.2 Write property test for determinism and distinctness in `src/synth/generate.property.test.ts`
    - **Property 1: Determinism and distinctness**
    - 100 runs on the default grid (generation only, no `signalsAt`); include Seed 0 and 4,294,967,295 as explicit cases; also assert invalid Seeds (NaN, Infinity, negative, non-integer, non-number) are rejected with the value in the message and that the config is unchanged after the call
    - **Validates: Requirements R1.1, R1.2, R1.4, R1.5, R1.6**
  - [x] 3.3 Write property test for valid and balanced reports in `src/synth/generate.property.test.ts`
    - **Property 2: Reports are valid and balanced**
    - 100 runs; random small valid grids and Seeds; checks ranges, ordering, one Report per Series per period and balance difference 0 for consecutive periods
    - **Validates: Requirements R3.1, R3.2, R3.3, R3.4**
  - [ ]* 3.4 Write unit tests in `src/synth/generate.test.ts`
    - Default grid has 48 Series and 4,320 Reports with no faults configured; resupply periods are exactly the positive multiples of the interval; opening stock is used for the first period; an invalid opening stock names the Series; out-of-range grid sizes are rejected
    - _Requirements: R2.1, R2.4, R3.5, R3.6, R4.2_
  - [x] 3.5 Run `npm test`, `npm run build` and `npm run lint`; all three must pass before moving on

- [x] 4. Fault injection
  - [x] 4.1 Create `src/synth/faults.ts` with `chooseFaultSeries`
    - Return a disjoint partition of Series into surge, delay, silent (whole facilities, one Series per commodity) and spike sets from `streams.faults`; a silent facility must carry no other Fault
    - Reject, before producing anything, when `surgeCount + delayCount + spikeCount + commodityCount × silentCount` exceeds Series_Count, when `silentCount` exceeds `facilityCount`, and when `spikeCount` exceeds the eligible Series (none when `periodCount` < `warmupReports` + 1), each with an error stating the cause
    - _Requirements: R5.1, R6.1, R7.1, R7.5, R7.6, R8.1, R8.6, R8.7, R9.1, R9.8_
  - [x] 4.2 Implement `injectSurge` and `injectSpike` in `src/synth/faults.ts`
    - Surge: multiply the base rate by `surgeFactor` from a first affected period `p` with `warmupReports` <= `p` <= Last_Period - `persistK` + 1 (both from `defaultConfig`) through Last_Period; size stock for the surged demand so the Series never reaches 0; keep the periodic delivery schedule; label first period and Last_Period
    - Spike: multiply `consumed` by `spikeFactor` in exactly one period between `warmupReports` and Last_Period; keep stock above 0 and at least the spiked `consumed` in the spike period; keep the periodic schedule; label with first and last period equal
    - Each function takes a balanced fault-free draft, returns a new draft and the label, and never mutates its input
    - _Requirements: R5.2, R5.3, R5.4, R5.5, R5.6, R8.2, R8.3, R8.4, R8.5, R8.8, R1.7_
  - [x] 4.3 Implement `injectDelayedResupply` and `injectSilentFacility` in `src/synth/faults.ts`
    - Delay: choose `stockoutPeriod` between `leadTimePeriods` + `warmupReports` (from `defaultConfig`) and Last_Period - 1; set `received` to 0 from the first affected period through `stockoutPeriod`; deliver the postponed resupply at `stockoutPeriod` + 1 (the last affected period); resume the periodic schedule at the next positive multiple of the interval after that; guarantee `stockOnHand` > 0 in each of `warmupReports` periods before `stockoutPeriod`; label first, last and `stockoutPeriod` (the lowest period with `stockOnHand` 0)
    - Reject with an infeasibility error naming the `delayedResupply` constraints when `delayCount` Series cannot be placed, and produce no Dataset
    - Silent: choose a first affected period between `warmupReports` and Last_Period, omit every Report of every Series of the facility from then through Last_Period, leave earlier Reports unchanged, and emit one label per affected Series
    - _Requirements: R6.2, R6.3, R6.4, R6.5, R6.6, R6.7, R7.2, R7.3, R7.4, R1.7_
  - [x] 4.4 Wire the four injectors and `chooseFaultSeries` into `generate` in `src/synth/generate.ts`
    - Apply faults to the base drafts, then rebalance and cap exactly as in task 3.1 (allowing the deliberate 0 only in a delayed Series' stockout period), and return `faultLabels` sorted ascending by kind, then `facilityId`, then `commodityId`
    - Take `warmupReports`, `persistK` and `leadTimePeriods` only from `defaultConfig`, never from a tuning candidate
    - _Requirements: R1.7, R9.1, R9.2, R9.7, R3.3, R3.4, R3.7_
  - [ ]* 4.5 Write unit tests in `src/synth/faults.test.ts`
    - Default Dataset has 11 faulted Series and 37 Clean_Series; each fault kind has the expected label shape; infeasible `delayCount`, `silentCount` > `facilityCount`, oversized `spikeCount` and over-allocated counts are each rejected with a clear message; `spikeCount` at the eligibility boundary; `periodCount` < `warmupReports` + 1 selects no spike Series
    - _Requirements: R6.7, R7.5, R8.6, R8.7, R9.2, R9.8_
  - [x] 4.6 Run `npm test`, `npm run build` and `npm run lint`; all three must pass before moving on

- [x] 5. Label consistency and Cyberstride acceptance
  - [x] 5.1 Write property test for fault label consistency in `src/synth/faults.property.test.ts`
    - **Property 3: Fault labels are consistent with the data**
    - 100 runs on randomly sized valid grids and Seeds; checks R9.3 to R9.6 for every Dataset
    - **Validates: Requirements R9.3, R9.4, R9.5, R9.6**
  - [x] 5.2 Write property test for clean and spike series and the fault partition in `src/synth/faults.property.test.ts`
    - **Property 4: Clean and spike series never stock out, and fault counts partition the grid**
    - 100 runs; includes the Clean_Series count formula and the stable label order of R9.7
    - **Validates: Requirements R4.4, R9.1, R9.2**
  - [x] 5.3 Write property test that Cyberstride accepts every Report in `src/synth/generate.property.test.ts`
    - **Property 5: Every generated Report is accepted by Cyberstride**
    - 20 runs; ingest each Dataset's Reports one at a time into `emptyState()` with `defaultConfig`, and assert `ingest` never returns the same State reference; ingestion only, no `signalsAt`
    - **Validates: Requirements R16.3, R16.4**
  - [x] 5.4 Run `npm test`, `npm run build` and `npm run lint`; all three must pass before moving on

- [x] 6. Naive dashboard
  - [x] 6.1 Create `src/synth/naive.ts` with `naiveFlagsAt(dataset, period, config)`
    - Call `validateSynthConfig` first; read `naiveStockLevel` and `naiveConsumptionLimit` only from the config
    - For each Series use only its latest Report at or before the period; flag when `stockOnHand` is strictly below `naiveStockLevel` or `consumed` is strictly above `naiveConsumptionLimit`; return exactly one `NaiveFlag` per flagged Series with `lowStock` and `highConsumption` booleans; omit a Series with no Report without error; equality on both thresholds gives no flag
    - _Requirements: R10.1, R10.2, R10.3, R10.4, R10.5, R10.6, R10.7_
  - [x] 6.2 Write property test for past-only reading in `src/synth/naive.property.test.ts`
    - **Property 6: Naive dashboard reads only past reports**
    - 100 runs on small generated Datasets; removing every Report after the Reading_Period leaves the output deeply equal
    - **Validates: Requirements R10.1, R10.2, R10.5**
  - [ ]* 6.3 Write unit tests in `src/synth/naive.test.ts`
    - Both conditions give one flag with both booleans true; equality on both thresholds gives no flag; a Series with no Report is not flagged; a non-finite threshold is rejected naming the field
    - _Requirements: R10.3, R10.5, R10.6, R10.7_
  - [x] 6.4 Run `npm test`, `npm run build` and `npm run lint`; all three must pass before moving on

- [x] 7. Evaluate one seed
  - [x] 7.1 Create `src/synth/evaluate.ts` with `evaluateSeed(dataset, coreConfig, synthConfig)`
    - Call `validateSynthConfig`; ingest every Report exactly once in generation order into `emptyState()` with `coreConfig`; if `ingest` returns the same State reference, throw an error identifying the Report and stating the Generator produced an invalid Report, keeping the earlier State
    - Read `signalsAt(state, p, coreConfig)` and `naiveFlagsAt` at every Reading_Period 0..Last_Period, ingesting only Reports up to and including p before reading p (ingest incrementally by period)
    - Return per-Seed raw totals for both tools: signals counts (action and all), Stockout_Label totals and early-signalled counts with lead times (a `stockoutRisk` Signal, or a low-stock flag for the naive tool, at an integer p < `stockoutPeriod`), false-action Series counts over Clean_Series and Spike_Series (any Action_Signal, or any naive flag), per-period false-action counts of length `periodCount`, and the spike `consumptionShift` false-alert count
    - Add a pure aggregation helper in the same file that sums totals across Seeds for recall (null when there are no Stockout_Labels), mean lead time (null when none signalled early), false action rate (null when no eligible Series) and the per-Seed means of signals per period and per-period false-action counts
    - _Requirements: R11.1, R11.2, R11.3, R11.4, R11.5, R11.6, R12.1, R12.2, R12.3, R12.4, R12.5, R12.6, R12.7, R12.8, R13.1, R13.2, R13.3, R13.4, R13.5, R13.6, R16.1, R16.3, R16.4, R16.6_
  - [ ]* 7.2 Write unit tests in `src/synth/evaluate.test.ts`
    - Hand-built tiny Dataset: a stockout signalled before `stockoutPeriod` counts and one signalled only at or after it does not; lead time equals `stockoutPeriod` minus the earliest early signal; zero Stockout_Labels gives null recall; a rejected Report throws naming it
    - _Requirements: R12.1, R12.3, R12.5, R12.7, R16.4_
  - [x] 7.3 Write property test for harness purity and reproducibility in `src/synth/evaluate.property.test.ts`
    - **Property 10: Harness purity and reproducibility**
    - 20 runs on a small grid of about 2 facilities × 2 commodities × 20 periods built with `buildSynthConfig`; `evaluateSeed` twice gives deeply equal results, and deep copies of the Dataset and both configs taken before the call equal the inputs after it
    - **Validates: Requirements R15.5, R16.3**
  - [-] 7.4 Run `npm test`, `npm run build` and `npm run lint`; all three must pass before moving on

- [ ] 8. Tune and candidate grid
  - [x] 8.1 Create `src/synth/tune.ts` with `buildCandidateGrid` and `tune`
    - `buildCandidateGrid(count)` returns exactly `count` candidates, each pairing one Cyberstride override with one pair of naive thresholds; `leadTimePeriods` and `minSd` stay fixed at the defaults, and the grid varies only `alpha`, `kSigma` and `persistK` (with `persistK` no greater than the default) (pending user confirmation of design Open Question 5)
    - `tune(candidates, tuningSeeds, synthConfig)` rejects a `candidates` list whose length differs from `tuningCandidateCount` (pending user confirmation of design Open Question 4), and rejects any Seed outside 1 to 20 with an error naming it before generating or evaluating anything
    - Generate each Tuning_Seed's Dataset once and reuse it for every candidate; build each Cyberstride override with `buildConfig(candidate.core)` and pass it to `evaluateSeed`; apply the same procedure, Seeds and candidate count to the naive thresholds
    - Select the candidate with the highest recall among those with false action rate (Clean_Series and Spike_Series) at most `maxFalseActionRate`, ties broken by lower signals per period; when none qualifies return `selected: null` and `satisfiedMaxFalseActionRate: false` without throwing
    - Write tuned values only to the result object; never touch `src/core/config.ts`
    - _Requirements: R14.1, R14.2, R14.3, R14.4, R14.5, R14.6, R14.7, R14.8, R14.10, R16.6, R2.7_
  - [ ]* 8.2 Write unit tests in `src/synth/tune.test.ts`
    - Small grid with `tuningCandidateCount` 2: an out-of-range Seed is rejected naming it with no candidate evaluated; a candidate-count mismatch is rejected; the no-qualifying-candidate case returns `selected: null`; two calls give deeply equal results
    - The test never runs the default grid or 12 candidates (R14.9)
    - _Requirements: R14.2, R14.4, R14.5, R14.9_
  - [ ] 8.3 Run `npm test`, `npm run build` and `npm run lint`; all three must pass before moving on

- [ ] 9. Report, formatting, public API and the remaining properties
  - [x] 9.1 Create `src/synth/report.ts` with `report` and `formatReport`
    - `report(tuned, heldOutSeeds, synthConfig)` rejects missing tuned values with an error saying tuned values are required, and any Seed outside 101 to 120 with an error naming it, producing no report and leaving stored values unchanged; it evaluates only the Held_Out_Seeds with the tuned values and returns the Seeds used, tuned values, signals per period (action and all), recall, mean lead time, false action rate, per-period mean false-action counts and spike false alerts for each tool, and the statement "Synthetic data. Not clinical advice. Real reporting is usually slower than one report per period."
    - `formatReport(report, tuningSeeds)` returns pure Markdown in a fixed order (Seeds used, chosen Cyberstride overrides and naive thresholds, metrics for both tools, statement); every number is rendered with `toFixed(4)`, `null` as `n/a`, `-0` normalised to 0, lists sorted explicitly, `\n` line endings, and no timestamp (pending user confirmation of design Open Question 3); the per-period false-action means are summarised as mean, max and the period of the max; all numbers are reported as computed, including results that favour the Naive_Dashboard
    - _Requirements: R15.1, R15.2, R15.3, R15.4, R15.5, R15.6, R15.7, R18.1, R18.2, R18.3, R18.4, R18.6_
  - [ ] 9.2 Create `src/synth/index.ts` re-exporting the public API
    - Export `generate`, the types, `buildSynthConfig`, `defaultSynthConfig`, `validateSynthConfig`, `naiveFlagsAt`, `evaluateSeed`, `buildCandidateGrid`, `tune`, `report` and `formatReport`
    - _Requirements: R16.1_
  - [ ] 9.3 Write property test for well-formed metrics in `src/synth/report.property.test.ts`
    - **Property 7: Metrics are well-formed**
    - 20 runs on the small grid (about 2 × 2 series, 20 periods) with explicit lists of Seeds; recall is null or within 0 and 1, signals per period, false action rate and per-period means are finite and at least 0, mean lead time is null exactly when no Stockout_Label was signalled early; use the aggregation helper from task 7.1 for arbitrary Seed lists, since `report` accepts only Seeds 101 to 120
    - **Validates: Requirements R11.5, R12.5, R12.6, R12.8, R13.2, R13.4, R13.5**
  - [ ] 9.4 Write property test for invalid SynthConfig rejection in `src/synth/config.property.test.ts`
    - **Property 8: Invalid SynthConfig is rejected everywhere by the one validator**
    - 100 runs for the invalid-input half (one field mutated to an out-of-range or wrong-type value, each of `generate`, `naiveFlagsAt`, `evaluateSeed`, `tune` and `report` throws an error naming that field and returns no result); 20 runs on the small grid for the valid-input half (the unmutated config is accepted by all five)
    - **Validates: Requirements R2.7**
  - [ ] 9.5 Write property test for Seed-range rejection in `src/synth/tune.property.test.ts`
    - **Property 9: Seed-range rejection for tuning and reporting**
    - 100 runs for the rejection half (any integer outside 1 to 20 given to `tune`, any integer outside 101 to 120 given to `report`: error names the Seed, no Dataset produced); 20 runs on the small grid for the valid-input half (in-range Seeds accepted)
    - **Validates: Requirements R14.1, R14.2, R15.1, R15.2**
  - [ ]* 9.6 Write unit tests in `src/synth/report.test.ts` and `src/synth/index.test.ts`
    - The exact statement text; every R15.3 field present; `formatReport` output has the Seeds, overrides, thresholds, both tools' metrics and the statement; `null` renders as `n/a`; two calls give identical strings; missing tuned values rejected; index exports exist
    - _Requirements: R15.3, R15.4, R15.5, R15.6, R18.1, R18.2, R18.4_
  - [ ]* 9.7 Write a source-scan test in `src/synth/purity.test.ts`
    - Scan non-test files in `src/synth` and assert none references `Math.random`, `Date`, `performance`, `window`, `document`, `setTimeout`, `setInterval`, `node:` imports or `fs`, and that every import from `src/core` is one of the allowed symbols
    - _Requirements: R1.3, R16.1, R16.5, R18.5_
  - [ ] 9.8 Run `npm test`, `npm run build` and `npm run lint`; all three must pass, and the full single-run suite must finish within 60 seconds (R17.6)
    - If a property fails, report the shrunk counterexample and seed and do not narrow generators or assertions

- [ ] 10. Evaluation script and `npm run evaluate`
  - [x] 10.1 Create `scripts/evaluate.script.ts`
    - Import `describe`, `it` explicitly from `vitest`, Node `fs` and `path` for file writing, and the Synth public API from `src/synth`
    - One test: build the default `SynthConfig`, `buildCandidateGrid(tuningCandidateCount)`, run `tune` on Seeds 1 to 20, fail with a clear message if `selected` is null, run `report` with the selected candidate on Seeds 101 to 120, and write `formatReport(report, tuningSeeds)` to `docs/evaluation-results.md`
    - Perform all file writing here; no timestamp or other run-dependent value
    - _Requirements: R14.9, R18.1, R18.2, R18.3, R18.4, R18.5, R18.6_
  - [x] 10.2 Create `vitest.scripts.config.ts` and add the `evaluate` script to `package.json`
    - The config includes only `scripts/**/*.script.ts` and sets `testTimeout` and `hookTimeout` to 0
    - Add `"evaluate": "vitest run --config vitest.scripts.config.ts"` to `package.json` scripts; add no dependency
    - Confirm the default `npm test` still picks up no `*.script.ts` or `*.bench.ts` file
    - _Requirements: R14.9, R17.6_
  - [ ] 10.3 Cover `scripts/` and `vitest.scripts.config.ts` in type-check and lint, following the task 1.3 findings (pending user confirmation of design Open Questions 1 and 2)
    - Add `tsconfig.scripts.json` including `scripts` and `vitest.scripts.config.ts`, with the strict flags of `tsconfig.node.json`, `types` set to `["node"]` and `moduleResolution` `"bundler"`, and reference it from `tsconfig.json`
    - Add a `scripts/**` block with `globals.node` to `eslint.config.js` only if lint on `scripts/` failed in task 1.3 or fails now
    - Do not touch `src/core`
    - _Requirements: R16.5, R18.5_
  - [ ] 10.4 Run `npm test`, `npm run build` and `npm run lint`; all three must pass before moving on

- [ ] 11. Final run: write and verify `docs/evaluation-results.md`
  - [x] 11.1 Run `npm run evaluate` once and read `docs/evaluation-results.md`
    - Check it contains: the Seeds used (Held_Out_Seeds 101 to 120 and the Tuning_Seeds 1 to 20); the chosen Cyberstride Config overrides and the chosen naive thresholds; for the Naive_Dashboard and for Cyberstride on Seeds 101 to 120, signals per period, recall, mean lead time, false action rate, the per-period false-action summary and the spike false-alert count; and the synthetic-data statement including that real reporting is usually slower than one report per period
    - Check every number is reported as computed, including any that favour the Naive_Dashboard, and report the elapsed time against the task 1 estimate
    - _Requirements: R18.1, R18.2, R18.3, R18.4, R15.4_
  - [ ] 11.2 Run `npm run evaluate` a second time and compare
    - Confirm the second run produces byte-identical `docs/evaluation-results.md` content (for example by comparing file hashes before and after); if it differs, fix the non-determinism in `src/synth` or the script, never by editing the document by hand
    - _Requirements: R18.6, R15.5, R14.5_
  - [ ] 11.3 Confirm `src/core` is unchanged and the suite is green
    - Confirm `git status` shows no change under `src/core` and `src/core/config.ts` is byte-for-byte unchanged; leave adoption of the tuned values to the user
    - Run `npm test`, `npm run build` and `npm run lint`; all three must pass
    - _Requirements: R14.7, R16.2_

## Notes

- Tasks marked with `*` are optional unit-test sub-tasks and can be skipped for a faster MVP. Property-test sub-tasks, the timing task 1 and the final run are required.
- No task after task 1.5 starts until the user has seen the timing measurement and said to continue.
- The design's five new open questions are not yet confirmed by the user. Tasks that depend on one follow the design's recommended answer and say so in their text: Open Question 1 and 2 (scripts type-check and lint, tasks 1.3 and 10.3), 3 (fixed decimal formatting, task 9.1), 4 (candidate list length, task 8.1) and 5 (which Cyberstride fields the grid varies, task 8.1).
- Each task references specific requirements for traceability.
- Property tests validate the ten universal properties in design.md; unit tests cover worked examples and edge cases.
- Tuning and the held-out report run only from `npm run evaluate`, never from `npm test`.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3"] },
    { "id": 3, "tasks": ["1.4"] },
    { "id": 4, "tasks": ["1.5"] },
    { "id": 5, "tasks": ["2.1", "2.2"] },
    { "id": 6, "tasks": ["2.3"] },
    { "id": 7, "tasks": ["2.4"] },
    { "id": 8, "tasks": ["3.1"] },
    { "id": 9, "tasks": ["3.2"] },
    { "id": 10, "tasks": ["3.3"] },
    { "id": 11, "tasks": ["3.4"] },
    { "id": 12, "tasks": ["3.5"] },
    { "id": 13, "tasks": ["4.1"] },
    { "id": 14, "tasks": ["4.2"] },
    { "id": 15, "tasks": ["4.3"] },
    { "id": 16, "tasks": ["4.4"] },
    { "id": 17, "tasks": ["4.5"] },
    { "id": 18, "tasks": ["4.6"] },
    { "id": 19, "tasks": ["5.1"] },
    { "id": 20, "tasks": ["5.2"] },
    { "id": 21, "tasks": ["5.3"] },
    { "id": 22, "tasks": ["5.4"] },
    { "id": 23, "tasks": ["6.1"] },
    { "id": 24, "tasks": ["6.2"] },
    { "id": 25, "tasks": ["6.3"] },
    { "id": 26, "tasks": ["6.4"] },
    { "id": 27, "tasks": ["7.1"] },
    { "id": 28, "tasks": ["7.2"] },
    { "id": 29, "tasks": ["7.3"] },
    { "id": 30, "tasks": ["7.4"] },
    { "id": 31, "tasks": ["8.1"] },
    { "id": 32, "tasks": ["8.2"] },
    { "id": 33, "tasks": ["8.3"] },
    { "id": 34, "tasks": ["9.1"] },
    { "id": 35, "tasks": ["9.2"] },
    { "id": 36, "tasks": ["9.3"] },
    { "id": 37, "tasks": ["9.4"] },
    { "id": 38, "tasks": ["9.5"] },
    { "id": 39, "tasks": ["9.6"] },
    { "id": 40, "tasks": ["9.7"] },
    { "id": 41, "tasks": ["9.8"] },
    { "id": 42, "tasks": ["10.1"] },
    { "id": 43, "tasks": ["10.2"] },
    { "id": 44, "tasks": ["10.3"] },
    { "id": 45, "tasks": ["10.4"] },
    { "id": 46, "tasks": ["11.1"] },
    { "id": 47, "tasks": ["11.2"] },
    { "id": 48, "tasks": ["11.3"] }
  ]
}
```
