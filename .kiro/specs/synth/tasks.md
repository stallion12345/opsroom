# Implementation Plan: Synth

## Overview

Synth is implemented in TypeScript. The generator and harness live in `src/synth` and stay pure: no `fs`, no Node APIs, no `Date`, no `Math.random`, no DOM. Anything that touches the file system or runs long lives in `scripts/`, which may use Node APIs. `src/core` is never modified, and Synth imports from it only `emptyState`, `ingest`, `signalsAt`, `buildConfig`, `validateConfig`, `defaultConfig` and the `Config`, `ReportEvent` and `Signal` types (R16.1, R16.2).

Task 1 is a timing run on the default grid. It ends by stopping for the user's review, and no later task starts until the user has seen the measurement. After that the order is: config, validator and rng; roster and base generation; fault injection; label consistency and `generate` wiring; naive dashboard; `evaluateSeed`; tuning; report and `index.ts`; the evaluation script; the final run of `npm run evaluate`; then the tuning diagnosis of task 12, which runs on Tuning_Seeds 1 to 20 only; then the generator and grid fixes of task 13, which also run on Tuning_Seeds 1 to 20 only.

Testing rules: every test file imports `describe`, `it` and `expect` explicitly from `vitest`; property tests use `fast-check` with 100 runs for pure properties and 20 runs for properties that evaluate a full Dataset through Cyberstride; properties that call `evaluateSeed`, `tune` or `report` on real data (Properties 7 and 10, and the valid-input halves of 8 and 9) use a small grid of about 2 facilities × 2 commodities × 20 periods built with `buildSynthConfig`; the default grid is used only by the bench and the evaluation scripts. A failing property is reported with its shrunk counterexample and seed, and generators and assertions are never narrowed to make it pass (R17.5).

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
    - Export `SynthConfig`, `defaultSynthConfig` (12 facilities, 4 commodities, 90 periods, `surgeCount` 2, `delayCount` 3, `silentCount` 1, `spikeCount` 2, `resupplyIntervalPeriods` 7, `safetyPeriods` 10 (7 until task 13.3), `surgeFactor` 2.5, `spikeFactor` 4, `tuningCandidateCount` 12, plus starting values for `naiveStockLevel`, `naiveConsumptionLimit`, `maxFalseActionRate` and `openingStock`), `validateSynthConfig` and `buildSynthConfig(overrides?)`
    - `validateSynthConfig` is the single Config_Validator: it checks every R2.7 range, throws an `Error` naming the first invalid field, and checks `safetyPeriods` against `defaultConfig.leadTimePeriods` imported from `src/core`, not copied as a literal
    - It checks Synth fields only; Cyberstride overrides are validated by `buildConfig` (Decision 22)
    - Superseded by task 13.3 for `openingStock`: its type gains the literal `'deliveryTarget'`, which becomes the default instead of 1,000 (Decision 34). The checkbox of this task is unchanged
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
    - Superseded by task 13.1: the stockout is now reached by natural decline instead of a forced drain, and the first affected period is found by simulation (R6.2 to R6.9). The checkbox of this task is unchanged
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
    - Updated by task 13.2: the test also checks the natural-decline invariant of R6.2, R6.3, R6.8, R6.9 and R9.9. The checkbox of this task is unchanged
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
    - Superseded by tasks 12.3 and 13.4: the naive pairs moved to `buildNaiveGrid`, and the Cyberstride grid is now 12 distinct candidates. The checkbox of this task is unchanged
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

- [x] 12. Tuning diagnosis (Tuning_Seeds 1 to 20 only)
  - [x] 12.1 Add the by-kind breakdowns and the naive-only path to `src/synth/evaluate.ts`
    - Edit files with file editing tools only: no shell writes and no string replacement on files
    - Do not change `src/core`, `defaultSynthConfig` (including `safetyPeriods`), the Cyberstride candidate values, or the name, value or meaning of any existing metric
    - Add the types `SplitCount`, `KindBreakdown` and `MissedClassCount`, and add `falseActionSignalsTotal`, `falseActionByKind` and `missedStockouts` to `ToolMetrics` and `ToolAggregate` (design: Tuning Diagnosis Extension, `evaluate.ts` changes; design Open Questions 6 and 7, recommended, applied by default)
    - In `evaluateSeed`, for Cyberstride count action-tier Signals on Clean_Series and Spike_Series per Signal_Kind (all five kinds, fixed order, zero-filled), split clean versus spike, and count distinct Series per kind with the same split; for the naive tool count flags per Naive_Flag_Type (`lowStock`, `highConsumption`) with the same splits, counting a flag with both conditions once under each type and once in the total
    - Classify each Stockout_Label that is not signalled early with the precedence of R19.7 (Cyberstride: other action kinds before `stockoutPeriod` with the kinds listed, advisory only, `stockoutRisk` only at or after `stockoutPeriod`, nothing) and R19.8 (naive: `highConsumption` only, `lowStock` only at or after, nothing); extend the per-period view to keep per-Series kinds and tiers, and add no `ingest` or `signalsAt` call
    - Make `aggregate` sum every new count across Seeds (R19.10)
    - Add `evaluateNaiveSeed(dataset, synthConfig)` and `aggregateNaive(results)`, built on the same internal naive metric builder as `evaluateSeed`, with no `ingest` and no `signalsAt` call (design Open Question 10, recommended, applied by default)
    - Leave `report.ts` output (`formatReport`, `reportToJson`) unchanged
    - Finish by running `npm run check`; it must pass before moving on
    - _Requirements: R19.1, R19.2, R19.3, R19.7, R19.8, R19.10, R19.11, R20.7_
  - [x] 12.2 Write property tests for the breakdowns and the naive-only path in `src/synth/evaluate-breakdown.property.test.ts`
    - Edit files with file editing tools only: no shell writes and no string replacement on files
    - **Property 11: By-kind false action breakdowns are consistent**: each per-kind distinct-Series count (clean plus spike) is at most `falseActionSeriesCount`; the per-kind Series counts sum to at least it; for Cyberstride the per-kind Signal counts sum to `falseActionSignalsTotal`; for the naive tool each per-kind flag count is at most `falseActionSignalsTotal` and their sum is at least it; `aggregate` sums the per-Seed counts
    - **Property 12: Missed-stockout classes partition the missed stockouts**: the class counts are non-negative integers that sum to `stockoutLabelsTotal` minus `stockoutLabelsSignalledEarly`, per Seed and after `aggregate`; the per-kind counts inside the Cyberstride "other action kinds" class are each at most that class count
    - **Property 13: The naive-only evaluation equals the naive part of the full evaluation**: `evaluateNaiveSeed(...).naive` deeply equals `evaluateSeed(...).naive`, and `aggregateNaive` equals the `naive` field of `aggregate`
    - 20 runs each on the small grid (about 2 facilities × 2 commodities × 20 periods) built with `buildSynthConfig`; never narrow generators or assertions to make a property pass
    - Finish by running `npm run check`; it must pass before moving on
    - **Validates: Requirements R19.4, R19.5, R19.6, R19.7, R19.8, R19.9, R19.10, R20.7**
  - [x] 12.3 Change `tune` to select the naive thresholds separately, and add the naive grid, in `src/synth/tune.ts`
    - Edit files with file editing tools only: no shell writes and no string replacement on files
    - Do not change `src/core`, `defaultSynthConfig`, or the Cyberstride candidate values and their order; `buildCandidateGrid(count)` must return the same core overrides in the same order as before, repeats included (design Open Question 11, recommended, applied by default), and the Cyberstride selection rule stays as it is
    - Superseded by task 13.4: the repeats are removed by user decision (Decision 33, design Resolved Open Question 16), so the grid keeps no repeats after task 13. The checkbox of this task is unchanged
    - Add the `NaiveCandidate` type and `buildNaiveGrid()` returning the 9 pairs, stock levels 30, 60, 90 by consumption limits 15, 30, 60, with the stock level as the outer loop; remove the naive fields from `Candidate` so it carries only `core` (design Open Question 9, recommended, applied by default)
    - Change `tune` to `tune(candidates, naiveCandidates, tuningSeeds, synthConfig)`: validate before generating anything (Cyberstride count against `tuningCandidateCount` only, a non-empty `naiveCandidates` list with finite fields, Seeds 1 to 20); evaluate each Naive_Candidate with `evaluateNaiveSeed` and `aggregateNaive`; select by the naive tool's own recall, false action rate and signals per period with one shared selection function; add `selectedNaive` (null when none qualifies, without throwing), and `perNaiveCandidate`; drop `naive` from the entries of `perCandidate`
    - Amend R14.6 and R14.8 in code comments only as far as needed; the requirement text is already amended (design Open Question 8, recommended, applied by default)
    - Keep `report.ts` and `scripts/evaluate.script.ts` type-correct: change `report` to `report(tuned, tunedNaive, heldOutSeeds, synthConfig)` reading the naive thresholds from `tunedNaive` and rejecting a missing `tunedNaive` with the "tuned values are required" error; update `scripts/evaluate.script.ts` to build `buildNaiveGrid()`, call the new `tune`, call `report` with both selections, and throw a clear message when either selection is null; do not run it
    - Finish by running `npm run check`; it must pass before moving on
    - _Requirements: R14.3, R14.4, R14.5, R14.6, R14.8, R14.10, R15.6, R20.1, R20.2, R20.3, R20.4, R20.5, R20.6, R20.8_
  - [x] 12.4 Write the property test for `selectedNaive` in `src/synth/tune.selected-naive.property.test.ts`
    - Edit files with file editing tools only: no shell writes and no string replacement on files
    - **Property 14: The selected naive candidate satisfies the limit and has the highest recall**: when `selectedNaive` is non-null its entry has a naive false action rate that is non-null and at most `maxFalseActionRate`, its recall is at least that of every other qualifying entry (null ranked lowest), and among qualifying entries with equal recall its `signalsPerPeriodAll` is the lowest; `selectedNaive` is null exactly when no entry qualifies, and `tune` does not throw; two calls return deeply equal results
    - 20 runs on the small grid with 2 Cyberstride candidates (`tuningCandidateCount` 2), 2 to 3 Naive_Candidates, a few Tuning_Seeds within 1 to 20 and a generated `maxFalseActionRate` from 0 to 1; never run the default grid or 12 candidates (R14.9)
    - Finish by running `npm run check`; it must pass before moving on
    - **Validates: Requirements R20.3, R20.4, R20.5, R14.5**
  - [x] 12.5 Create the table formatter in `src/synth/table.ts`
    - Edit files with file editing tools only: no shell writes and no string replacement on files
    - Export the pure `formatTuningTable(tuning, maxFalseActionRate)`: no file I/O, no Node API, no clock, no randomness (design Open Question 13, recommended, applied by default)
    - Output, with `\n` line endings: a "Cyberstride candidates" section with one row per `perCandidate` entry (index, `alpha`, `kSigma`, `persistK`, false action rate, false action Series over eligible Series, recall, early over total, signals per period for action and for all, the by-kind cell and the missed-stockout cell); a "Naive candidates" section with one row per `perNaiveCandidate` entry (index, `naiveStockLevel`, `naiveConsumptionLimit`, and the same metric columns); then a `selected:` line and a `selectedNaive:` line, each with the chosen values or `none` and the `maxFalseActionRate` that was not met
    - Render non-count numbers with `toFixed(4)`, counts as plain integers, null as `n/a`, and `-0` as 0
    - Do not import `report`, `fs` or any `node:` module
    - Finish by running `npm run check`; it must pass before moving on
    - _Requirements: R21.2, R21.3, R21.6, R21.7_
  - [ ]* 12.6 Write unit tests in `src/synth/table.test.ts`, `src/synth/tune.test.ts` and `src/synth/evaluate.test.ts`
    - Edit files with file editing tools only: no shell writes and no string replacement on files
    - `formatTuningTable`: header rows, a null `selected` and a null `selectedNaive` printed as `none`, `n/a` for null, identical text on two calls
    - `buildNaiveGrid()` returns exactly the 9 pairs in order; `buildCandidateGrid(12)` returns the same core overrides in the same order as before this change (superseded by task 13.4, which pins the 12 distinct candidates instead); `report` rejects a missing `tunedNaive`
    - Hand-built tiny Dataset with one Stockout_Label per Missed_Class of R19.7 and R19.8
    - Finish by running `npm run check`; it must pass before moving on
    - _Requirements: R19.7, R19.8, R20.2, R21.6, R21.7, R15.6_
  - [x] 12.7 Create the diagnosis script `scripts/tune-diagnosis.script.ts`
    - Edit files with file editing tools only: no shell writes and no string replacement on files
    - Import `describe` and `it` from `vitest`, `defaultSynthConfig`, `buildCandidateGrid`, `buildNaiveGrid` and `tune` from `src/synth`, and `formatTuningTable` from `src/synth/table`; do not import `report`, `formatReport`, `reportToJson`, `fs`, `path` or any `node:` module
    - One test: `tuningSeeds` is the literal list 1 to 20 with the same length guard as `scripts/evaluate.script.ts`; call `tune(buildCandidateGrid(synth.tuningCandidateCount), buildNaiveGrid(), tuningSeeds, synth)`; print a title line with the Seeds used, then `formatTuningTable(tuning, synth.maxFalseActionRate)` with `console.log`; print an `Elapsed:` line; never throw when `selected` or `selectedNaive` is null
    - Do not evaluate any Seed outside 1 to 20, do not call `report`, and write no file
    - Do not change `package.json` or `vitest.scripts.config.ts` (design Open Question 12, recommended, applied by default)
    - Finish by running `npm run check`; it must pass before moving on
    - _Requirements: R21.1, R21.2, R21.3, R21.4, R21.5, R21.8, R14.9_
  - [x] 12.8 Run `npm run check`
    - All of `npm test`, `npm run build` and `npm run lint` must pass; if a property fails, report the shrunk counterexample and seed and do not narrow generators or assertions
    - Confirm `git status` shows no change under `src/core`, no change to `package.json`, and no change to `defaultSynthConfig`
    - Use file editing tools only for any fix: no shell writes and no string replacement on files
    - _Requirements: R14.7, R16.2, R17.6, R21.8_
  - [x] 12.9 Run the diagnosis script once, report the table, then STOP
    - Run `npx vitest run --config vitest.scripts.config.ts scripts/tune-diagnosis.script.ts` once; the shell is used only to run the script and `npm run check`, and no file is written or modified through the shell (file editing tools only, no string replacement on files)
    - Report the printed Tuning_Table in full, including `selected` and `selectedNaive`, the by-kind breakdowns and the missed-stockout classes, and report the elapsed time against the design's estimate of about 47 s
    - Confirm that no results file was written (`docs/evaluation-results.md` and `src/synth/evaluation-results.json` absent or unchanged) and that no Seed outside 1 to 20 was evaluated
    - Finish by running `npm run check`; it must pass
    - STOP and present the table to the user; task 11.1 stays blocked, and no later task starts, until the user has seen the diagnosis and decided how to proceed
    - _Requirements: R21.1, R21.2, R21.3, R21.4, R21.5_
  - [x] 12.10 Read-only data diagnosis of Cyberstride candidate 9 (Tuning_Seeds 1 to 20 only)
    - No file edits and no file writes of any kind, including temp files; run code only through the shell with the code piped on stdin, and use no string replacement on files
    - With candidate 9 (`alpha` 0.1, `kSigma` 3, `persistK` 3, other fields default), ingest each Tuning_Seed's Dataset period by period as `evaluateSeed` does, and record per Series and period the `stockOnHand`, `consumed`, `received`, `periodsOfStock` and whether an action `stockoutRisk` Signal was raised
    - For 5 missed stockouts, print the 8 periods before `stockoutPeriod` and `stockoutPeriod` itself, plus the nearest delivery periods; summarise stock and `periodsOfStock` one period before the stockout over all missed stockouts
    - For 5 Clean_Series with a false `stockoutRisk`, print the periods around the first signal and the nearest deliveries; summarise the distance from each false signal to the next delivery over all such signals
    - Report only what the numbers show: whether the stockout is a cliff, and whether false signals appear just before deliveries; then STOP
    - Do not evaluate any Seed from 101 to 120, and do not change `safetyPeriods` or task 11.1
    - _Requirements: R21.4, R12.1, R13.1_

- [x] 13. Generator and grid fixes (Tuning_Seeds 1 to 20 only)
  - [x] 13.1 Replace the forced drain of the delayed resupply by a natural decline in `src/synth/faults.ts` and `src/synth/generate.ts`
    - Edit files with file editing tools only: whole-file writes (read the whole file in chunks, write the whole file back, read it back), no string replacement, no shell writes
    - Assumes the defaults of task 13.3 (`safetyPeriods` 10 and `openingStock` `'deliveryTarget'`) for feasibility, so task 13.3 runs before this task. Under those defaults every Series stocks out about 10 periods after a skipped delivery (design: Feasibility of S in range), so `generate` on `defaultSynthConfig` must not reach the R6.7 error. If it does for a Tuning_Seed, report the Seed and the Series, and stop
    - Do not change `src/core`, `package.json`, `defaultSynthConfig` (task 13.3 owns `safetyPeriods` and `openingStock`) or the Cyberstride candidates (task 13.4 owns the grid), and evaluate no Seed from 101 to 120
    - In `faults.ts`, add the pure `planDelayedResupply(draft, opening, config, rng)` that returns `{ firstAffectedPeriod, stockoutPeriod }` or null (design: Generator and Grid Fixes, Delayed resupply by natural decline), where `opening` is the resolved integer opening stock of the Series from task 13.3. It tries the Scheduled_Delivery_Periods F up to Last_Period - 1 in a seeded Fisher-Yates order, takes the jitter-free periodic prefix, walks from F with `received` 0 and the Normal_Demand `draft.consumed[p]`, stops at the first period whose demand is at least the previous stock (that period is S, `consumed` equals the previous stock, stock is 0), rejects a candidate that never stocks out, and accepts the first candidate whose S is from `leadTimePeriods` + `warmupReports` to Last_Period - 1, with both values from `defaultConfig`
    - Change `injectDelayedResupply` to build the series and the label from a plan: `received` 0 from F through S, the postponed delivery at S + 1 sized like a normal delivery, the schedule resumed at the next positive multiple of the interval greater than S + 1, labels F, S + 1 and S. Keep the post-construction checks for R6.2, R6.3, R6.6, R6.8 and R6.9 as defect guards. Remove the forced drain and the old rule that derives F from a uniformly drawn S, and update the doc comments
    - In `generate.ts`, plan each Series of `choice.delay` in order and throw the R6.7 infeasibility error, naming the `delayedResupply` constraints, when a chosen Series has no plan. Do not substitute another Series and add no `spare` field to `chooseFaultSeries`. Surge, silent and spike Series are not substituted (design Decision 34 and resolved Open Question 17)
    - Export `MAX_SERIES_DEMAND` from `generate.ts`, computed from `MAX_BASE_RATE`, `NOISE_SD_FRACTION` and the largest normal factor of the 32-bit Box-Muller step, with a comment that shows the derivation (design Open Question 18, recommended, applied by default)
    - Keep `generate` deterministic: randomness only from the three streams, and no `Math.random`, `Date` or `performance`
    - Finish by running `npm run check`. Failures in property tests whose random grids can reach the R6.7 error are expected at this point and are repaired in task 13.2: list each failing test with its counterexample, and do not edit tests in this sub-task. Any other failure must be fixed before moving on
    - _Requirements: R6.2, R6.3, R6.4, R6.5, R6.6, R6.7, R6.8, R6.9, R9.9, R1.1, R1.3, R1.7_
  - [x] 13.2 Update the Property 3 test to the natural-decline invariant and recheck the other property tests
    - Edit files with file editing tools only: whole-file writes (read the whole file in chunks, write the whole file back, read it back), no string replacement, no shell writes
    - **Property 3: Fault labels are consistent with the data**: in `src/synth/faults.property.test.ts`, extend `checkDataset` (it also needs `resupplyIntervalPeriods` and `MAX_SERIES_DEMAND` from `generate.ts`) so that, for every `delayedResupply` label with first affected period F and `stockoutPeriod` S, it checks with plain boolean checks collected per check name, as the file does now: F is a positive multiple of `resupplyIntervalPeriods` and `lastAffectedPeriod` equals S + 1; `received` is 0 in every period from F through S and positive at S + 1; `stockOnHand` is non-increasing over the periods F - 1 through S; `consumed` at S equals `stockOnHand` at S - 1 and is at most `MAX_SERIES_DEMAND`. Keep the existing R9.3 to R9.6 checks. Add no statistical assertion
    - Apply the non-vacuity rule of design Open Question 19 wherever a property runs `generate` on a random grid that can reach R6.7. The helper may treat only an error whose message names the `delayedResupply` infeasibility as the documented rejection, and any other error fails. A test that uses the helper must also assert a non-vacuity counter: it counts the runs that generated at least one Stockout_Label and checked the natural-decline invariant, and asserts after the run that the count is at least 25 percent of the runs (the minimum stays 25 percent). The random-grid arbitraries of Properties 3, 4, 6, 10, 11, 12 and 13 draw `openingStock` as the literal `'deliveryTarget'` (the real default, weight 4) or a number (weight 1), and draw `delayCount` as 0 (weight 1) or at least 1 (weight 3), so the expected share is well above the minimum. Small-grid `periodCount` ranges were widened, not narrowed. Do not narrow the arbitraries, and do not use a helper that only catches the error and skips the run
    - Add two example tests: the default config for each Tuning_Seed 1 to 20 generates without error, has exactly `delayCount` delay labels, and passes `checkDataset`. Use no Seed from 101 to 120
    - Check that Property 4 (`faults.property.test.ts`), the other synth property tests (`generate`, `naive`, `evaluate`, `evaluate-breakdown`, `tune`, `config`, `report`) and the opsroom property tests still hold with the new generator. Small-grid tests that need Stockout_Labels (Properties 12 and 14 and the missed-class checks) use `openingStock: 'deliveryTarget'`. Tests that pass explicit numbers, such as `openingStock: 400`, keep working. Report for each touched test file what changed and the measured share of random runs that reached a delay label. If a share falls below the minimum, report it and stop for the user. If a property fails for another reason, report the shrunk counterexample and the seed, and do not narrow generators or assertions (R17.5)
    - Finish by running `npm run check`; it must pass before moving on
    - **Validates: Requirements R6.2, R6.3, R6.8, R6.9, R9.3, R9.4, R9.5, R9.6, R9.9**
  - [x] 13.3 Defaults: `safetyPeriods` 10 and `openingStock` 'deliveryTarget' in `src/synth/config.ts` and `src/synth/generate.ts`
    - Edit files with file editing tools only: whole-file writes (read the whole file in chunks, write the whole file back, read it back), no string replacement, no shell writes
    - This sub-task runs first among the code sub-tasks of task 13, before 13.1, although it is numbered third (see the dependency graph), because the feasibility of the natural decline in 13.1 assumes these defaults. The old forced-drain generator is still in place at this point and does not depend on the opening stock level for its stockout, so `npm run check` is expected to stay green. If it does not, report the failing test and stop
    - Set `defaultSynthConfig.safetyPeriods` to 10 and update the comment above it, which says `safetyPeriods` equals `defaultConfig.leadTimePeriods`, the lowest value R2.7 allows, so that it says the default is 10, 3 above the lowest allowed value, and why (Decision 32). Keep the validator rule `safetyPeriods` >= `defaultConfig.leadTimePeriods`, read from `src/core`, unchanged
    - Change the type of `openingStock` to `ReadonlyArray<number> | number | 'deliveryTarget'` and set the default to `'deliveryTarget'` (Decision 34, design: Representation of the opening-stock default). Update the comments of `openingStock` in `config.ts`, which say it is a large starting value
    - In `validateSynthConfig`, accept the literal `'deliveryTarget'`, reject any other string with an error that names `openingStock`, and leave the checks of a number (an integer from 0 to 999,999,999) and of an array (length `facilityCount` × `commodityCount`, each entry an integer from 0 to 999,999,999) unchanged
    - In `generate.ts`, resolve the opening stock of each Series once, right after its base rate is drawn: for `'deliveryTarget'` use `Math.ceil(baseRate * resupplyIntervalPeriods + safetyPeriods * baseRate)`, the same expression as the delivery target already used for deliveries, which is an integer; for a number use that number; for an array use the entry at the Series index. Use the resolved values in both places that read `openingStock` today (the base draft loop and `openingOf`), so a Series is never built from one value and labelled from another. Resolving the value must not draw any random number, so base rates and noise stay as they are. Reject a resolved value that is not an integer from 0 to 999,999,999 with an error that names `openingStock` and the Series (R3.6). Export `MIN_BASE_RATE` and `MAX_BASE_RATE` from `generate.ts` if they are not exported yet, for the test below
    - Update any test or comment in `src/synth` or `src/opsroom` that states the default `safetyPeriods` is 7 or the default `openingStock` is 1,000. Leave tests that pass explicit numbers, such as `openingStock: 400`, unchanged. The opsroom "Delayed resupply" scenario applies overrides on top of `defaultSynthConfig`, so it inherits `'deliveryTarget'`; do not change the scenarios
    - Add or update unit tests: the defaults are `safetyPeriods` 10 and `openingStock` `'deliveryTarget'`; the validator rejects a `safetyPeriods` below `defaultConfig.leadTimePeriods` with an error naming `safetyPeriods`; it rejects an unknown string such as `'target'` with an error naming `openingStock`; it still accepts a number and an array of the right length; with `'deliveryTarget'`, the sum of `stockOnHand` and `consumed` in period 0 of each Series equals the target of some integer base rate from `MIN_BASE_RATE` to `MAX_BASE_RATE`
    - Do not change `src/core`, `package.json` or any other default
    - Finish by running `npm run check`; it must pass before moving on
    - _Requirements: R2.7, R3.5, R3.6, R4.3_
  - [x] 13.4 Make `buildCandidateGrid` return 12 distinct candidates in `src/synth/tune.ts`
    - Edit files with file editing tools only: whole-file writes (read the whole file in chunks, write the whole file back, read it back), no string replacement, no shell writes
    - Change the `kSigma` values to 2 and 3, remove `LEGACY_NAIVE_PAIR_COUNT` and the inner repeat loop, and update the comments that mention the repeats and Open Question 11. `buildCandidateGrid(12)` then returns the 12 distinct core overrides `alpha` 0.1, 0.2, 0.3 by `kSigma` 2, 3 by `persistK` 2, 3, in the nested order `alpha`, `kSigma`, `persistK`, with every `persistK` at most `defaultConfig.persistK`. A `count` above 12 cycles. `buildNaiveGrid()` stays unchanged
    - Update the unit test of task 12.6 that pins the repeated grid, if it exists, and any test that assumes the first candidates. Add a unit test that pins the 12 candidates in order, the cycle at `count` 13, and the 9 pairs of `buildNaiveGrid()`
    - Check that the callers still type-check (`scripts/evaluate.script.ts`, `scripts/tune-diagnosis.script.ts`, `src/synth/tune.selected-naive.property.test.ts`); change nothing else
    - Finish by running `npm run check`; it must pass before moving on
    - _Requirements: R14.8, R14.11, R14.12, R20.2_
  - [x] 13.5 Run `npm run check`
    - No file is edited in this sub-task, and the shell is used only to run the command. If a fix is needed, use file editing tools only: whole-file writes, no string replacement, no shell writes
    - `npm test`, `npm run build` and `npm run lint` must all pass; if a property fails, report the shrunk counterexample and the seed and do not narrow generators or assertions
    - Confirm `git status` shows no change under `src/core` and no change to `package.json`, and that `docs/evaluation-results.md` and `src/synth/evaluation-results.json` are still absent or unchanged
    - _Requirements: R14.7, R16.2, R17.6_
  - [x] 13.6 Run the diagnosis script once, print the table in full, then STOP
    - No file is edited in this sub-task, and the shell is used only to run the command (no shell writes, no string replacement). Run `npx vitest run --config vitest.scripts.config.ts scripts/tune-diagnosis.script.ts --disableConsoleIntercept` once
    - Print the Tuning_Table in full, including `selected` and `selectedNaive`, the by-kind breakdowns and the missed-stockout classes, and report the elapsed time against the estimate of about 47 s
    - Confirm that no results file was written (`docs/evaluation-results.md` and `src/synth/evaluation-results.json` absent or unchanged) and that no Seed from 101 to 120 was evaluated
    - If the run throws, for example the R6.7 error, report the error and the Seed and STOP without changing code
    - STOP and present the table to the user. Task 11.1 stays blocked, and no later task starts, until the user has seen the table and decided how to proceed
    - _Requirements: R21.1, R21.2, R21.3, R21.4, R21.5_

- [x] 14. Re-evaluate after the Cyberstride forecast amendment (cyberstride R14)

  - [x] 14.1 Preserve the first results and add the re-evaluation disclosure
    - Copy the current `docs/evaluation-results.md` byte for byte to `docs/evaluation-results-v1.md` before any re-run; verify with matching SHA-256 hashes; never edit either results file by hand
    - Make the generated statement in both `docs/evaluation-results.md` and `src/synth/evaluation-results.json` end with: "Held-out seeds 101 to 120 were evaluated once before the Cyberstride forecast rule was changed (see docs/evaluation-results-v1.md), so this run is not an untouched held-out test." The sentence comes from `scripts/evaluate.script.ts` / `src/synth/report.ts` code, not from hand edits
    - Tool rule: rewrite source files whole; no string replacement on source; no shell file writes
    - _Requirements: R18_

  - [x] 14.2 Run `npm run evaluate` exactly once (tune on Tuning_Seeds 1 to 20, report on Held_Out_Seeds 101 to 120) and read both results files; never tune afterwards
    - _Requirements: R14, R15, R18_

  - [x] 14.3 Run `npm run check`; tests, build and lint must pass; then STOP
    - _Requirements: R17_

## Notes

- Tasks marked with `*` are optional unit-test sub-tasks and can be skipped for a faster MVP. Property-test sub-tasks, the timing task 1 and the final run are required.
- No task after task 1.5 starts until the user has seen the timing measurement and said to continue.
- The design's five new open questions are not yet confirmed by the user. Tasks that depend on one follow the design's recommended answer and say so in their text: Open Question 1 and 2 (scripts type-check and lint, tasks 1.3 and 10.3), 3 (fixed decimal formatting, task 9.1), 4 (candidate list length, task 8.1) and 5 (which Cyberstride fields the grid varies, task 8.1).
- Task 11.1 failed: `npm run evaluate` threw "No candidate satisfied maxFalseActionRate (0.05)" and wrote no results files. Task 11.1 stays blocked, and tasks 11.2 and 11.3 do not start, until the user has seen the output of task 12.9 and decided how to proceed. Existing task checkboxes are not changed by task 12.
- Task 12 is the approved diagnosis step. It follows the recommended answers to design Open Questions 6 to 13 (marked "recommended, applied by default") unless the user decides otherwise. It does not change `safetyPeriods`, any other default in `defaultSynthConfig`, the Cyberstride candidate values, `package.json` or `src/core`. It does not touch the Held_Out_Seeds 101 to 120 and does not write results files.
- Every sub-task of task 12 uses file editing tools only: no shell writes and no string replacement on files.
- `npm run evaluate` uses `vitest.scripts.config.ts`, which includes every `scripts/**/*.script.ts`, so it also runs `scripts/tune-diagnosis.script.ts` (design Open Question 12).
- Task 13 holds the three fixes the user approved after the data diagnosis of task 12.10 (Decisions 31 to 33): delayed resupply by natural decline, the default `safetyPeriods` 10, and 12 distinct Cyberstride candidates. It also holds the opening-stock default `'deliveryTarget'` (Decision 34), which replaces the earlier proposal to choose the delay Series among those that admit a stockout. It supersedes the statements of task 12 that `safetyPeriods` and the Cyberstride candidate values stay unchanged, and the notes added to tasks 2.1, 4.3, 5.1, 8.1 and 12.3 point to it. The checkboxes of tasks 1 to 12 are unchanged.
- Task 13 evaluates the Tuning_Seeds 1 to 20 only. Task 11.1 stays blocked, tasks 11.2 and 11.3 do not start, and the Seeds 101 to 120 are not touched, until the user has seen the table of task 13.6 and decided how to proceed.
- Task 13 follows the recommended answers to design Open Questions 18 to 20 (marked "recommended, applied by default") unless the user decides otherwise. Open Question 17 is resolved by Decision 34: every Series starts at its delivery target, so a natural stockout is feasible for every Series and `generate` throws the R6.7 error only when a chosen Series admits no first affected period, which is not expected under the defaults. Open Question 19 sets the rule for property tests on random grids: a test may accept the R6.7 rejection only if it also asserts a non-vacuity counter.
- Order inside task 13: the sub-tasks keep their numbers, but 13.3 runs before 13.1 in the dependency graph, because the feasibility of the natural decline assumes the defaults of 13.3. This keeps every `npm run check` green: the old generator that still runs when 13.3 finishes does not depend on the opening stock level. The wave order is 13.3, 13.1, 13.2, 13.4, 13.5, 13.6.
- The opsroom "Delayed resupply" scenario applies overrides on top of `defaultSynthConfig`, so it inherits `openingStock` `'deliveryTarget'` and `safetyPeriods` 10 without a change to the scenarios.
- Every Dataset changes under task 13, so the numbers of tasks 12.9 and 12.10 are not comparable with the table of task 13.6.
- Every sub-task of task 13 uses file editing tools only (whole-file writes, no string replacement, no shell writes) for any edit, and the shell only runs commands. Every code sub-task ends with `npm run check`, and the property-test sub-task 13.2 is required.
- Each task references specific requirements for traceability.
- Property tests validate the fourteen universal properties in design.md; unit tests cover worked examples and edge cases.
- Tuning and the held-out report run only from `npm run evaluate` and the diagnosis script, never from `npm test`.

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
    { "id": 48, "tasks": ["11.3"] },
    { "id": 49, "tasks": ["12.1"] },
    { "id": 50, "tasks": ["12.2"] },
    { "id": 51, "tasks": ["12.3"] },
    { "id": 52, "tasks": ["12.4"] },
    { "id": 53, "tasks": ["12.5"] },
    { "id": 54, "tasks": ["12.6"] },
    { "id": 55, "tasks": ["12.7"] },
    { "id": 56, "tasks": ["12.8"] },
    { "id": 57, "tasks": ["12.9"] },
    { "id": 58, "tasks": ["12.10"] },
    { "id": 59, "tasks": ["13.3"] },
    { "id": 60, "tasks": ["13.1"] },
    { "id": 61, "tasks": ["13.2"] },
    { "id": 62, "tasks": ["13.4"] },
    { "id": 63, "tasks": ["13.5"] },
    { "id": 64, "tasks": ["13.6"] },
    { "id": 65, "tasks": ["14.1"] },
    { "id": 66, "tasks": ["14.2"] },
    { "id": 67, "tasks": ["14.3"] }
  ]
}
```

