# Implementation Plan: Cyberstride

## Overview

Cyberstride is implemented in TypeScript in `src/core`, following `steering/opsroom-kiro-steering.md`: pure functions, no `Date`, `Math.random`, DOM, React or timers, `period` (never `day`), explicit `describe`/`it`/`expect` imports from `vitest`, and `fast-check` for property tests. The order is: types, config defaults and validation; `ingest`; the filter; signals; `signalsAt`; `buildConfig`; then property tests. Each top-level task ends with a required step that runs `npm test`, `npm run build` and `npm run lint` and fixes any failure.

Requirement N is written RN. Property N refers to the numbered properties in design.md.

## Tasks

- [x] 1. Types, config defaults and report validation
  - [x] 1.1 Create `src/core/types.ts`
    - Define `ReportEvent`, `Baseline`, `SeriesClass`, `Series`, `State`, `SignalKind`, `Tier`, `Signal` and `Config` exactly as in the design data models
    - Use readonly fields throughout
    - _Requirements: R3.1, R16.1, R16.2, R16.3, R24.2_
  - [x] 1.2 Create `src/core/config.ts` with the default `Config`
    - Export a `defaultConfig` holding every threshold (`alpha`, `kSigma`, `persistK` = 3, `warmupReports` = 7, `minSd`, `minConsumption` = 0.5, `leadTimePeriods`, `silencePeriods` = 2, `balanceTolerance`, plus the two escalation fields)
    - All numeric thresholds live only in this file (design guideline, enforced by code review)
    - _Requirements: R24.5_
  - [x] 1.3 Create `src/core/validate.ts`
    - Implement `validateReport`: integer `period` in 0..`Number.MAX_SAFE_INTEGER`; finite `stockOnHand`, `consumed`, `received` >= 0; `facilityId` and `commodityId` non-blank strings
    - Never throw, whatever the input type
    - _Requirements: R1.1, R1.2, R1.3, R1.4_
  - [x] 1.4 Add `validateConfig(config)` to `src/core/config.ts`
    - Check all eleven fields with the R24.5 ranges: `alpha` in (0, 1]; `minSd` >= 0; `minConsumption` > 0; `kSigma`, `warmupReports`, `leadTimePeriods`, `silencePeriods`, `balanceTolerance` finite numbers >= 0; `persistK` an integer >= 1; `escalateAfterPeriods` and `ackGracePeriods` integers >= 0
    - A missing or non-number field is invalid
    - Throw an `Error` whose message names the first invalid field
    - _Requirements: R24.5_
  - [x] 1.5 Write `src/core/config.test.ts`
    - One test file that imports `describe`, `it`, `expect` explicitly from `vitest`
    - Check that `defaultConfig` has exactly the eleven fields and passes `validateConfig` without throwing
    - Check that setting a field to NaN, and separately to a negative value, makes `validateConfig` throw with that field's name in the message; cover each of the eleven fields for both NaN and a negative value
    - Check that `validateReport` accepts one valid report and rejects a report with a NaN or negative `stockOnHand`
    - _Requirements: R1.2, R24.5_
  - [x] 1.6 Run `npm test`, `npm run build` and `npm run lint`; all three must pass before moving on

- [x] 2. Implement `ingest`
  - [x] 2.1 Create `src/core/index.ts` with `ingest(state, report, config?)` and an empty-state helper
    - Reject invalid reports by returning the input `State`
    - Key Series by facility id and commodity id joined with a NUL separator
    - Ignore reports whose `period` is not greater than the Series' last accepted period, including an equal `period` with different values
    - Otherwise append the report to a new Series and return a new `State`, leaving other Series untouched and never mutating the inputs
    - Baseline, breach run and class stay at their initial values until task 3 wires in the filter
    - _Requirements: R1.4, R1.5, R2.1, R2.2, R2.3, R2.4, R3.1, R3.2, R3.3, R3.4, R24.2_
  - [x]* 2.2 Write unit tests in `src/core/index.test.ts`
    - Examples: invalid report leaves the state unchanged, duplicate period ignored, a new Series created, other Series unchanged, input not mutated
    - _Requirements: R1.5, R2.1, R2.2, R2.4, R3.2, R3.3, R24.2_
  - [x] 2.3 Run `npm test`, `npm run build` and `npm run lint`; all three must pass before moving on

- [x] 3. Implement the filter in `src/core/filter.ts`
  - [x] 3.1 Implement `emptySeries` and `stepSeries`
    - First non-censored report seeds the Baseline (mean = `consumed`, variance = 0)
    - EWMA update: `delta = consumed - mean`, `mean += alpha * delta`, `variance = (1 - alpha) * (variance + alpha * delta^2)`
    - Test the breach against the pre-report Baseline using Effective_Sd = max(sd, `minSd`), from `consumed` only
    - Warm-up counts non-censored reports only and suppresses breaches
    - Zero stock is censored: it leaves the Baseline, breach run, warm-up count and class unchanged
    - Breach run and class transitions, with a frozen Baseline while the run is at least 1
    - On reaching `persistK`: reset the Baseline mean to the run mean, variance to 0, then clear `breachRun`, and emit a shift event
    - _Requirements: R4.1, R4.2, R4.3, R4.4, R5.1, R5.2, R5.3, R5.4, R6.1, R6.2, R6.3, R6.4, R6.5, R7.1, R7.2, R7.3, R7.4, R7.5, R7.6, R8.1, R8.2, R8.3, R9.1, R9.2, R9.3, R10.1, R10.2, R10.3, R10.4, R10.5, R10.6, R11.1, R11.2, R11.3, R11.4, R11.5, R11.6, R12.1, R12.2, R12.3, R13.1, R13.2, R13.3, R13.4_
  - [x] 3.2 Implement `replaySeriesAt`, `forecastConsumption` and `periodsOfStock`
    - `replaySeriesAt` folds `stepSeries` over the stored reports at or before a period
    - Forecast is max of Baseline mean and `minConsumption` for every breach run value (amended R14); `minConsumption` when there is no Baseline
    - `periodsOfStock` is `stockOnHand` divided by forecast, with no rounding, exactly 0 at zero stock, and null with no report
    - _Requirements: R14.1, R14.2, R14.3, R14.4, R15.1, R15.2, R15.3, R15.4, R15.5, R15.6, R23.1_
  - [x] 3.3 Wire `stepSeries` into `ingest` in `src/core/index.ts`
    - Accepted reports now update the Baseline, breach run, class and shift bookkeeping
    - _Requirements: R3.2, R3.4, R19.5, R24.4_
  - [ ]* 3.4 Write unit tests in `src/core/filter.test.ts`
    - Worked examples: first report seeds the Baseline; flat series floored by `minSd`; one breach then a non-breach returns to `normal`; `persistK` breaches confirm `structuralShift` and reset the Baseline; a censored report mid-run changes nothing; forecast and `periodsOfStock` values
    - _Requirements: R4, R6, R7, R9, R11, R13, R14, R15_
  - [x] 3.5 Write the worked-example unit test in `src/core/filter.test.ts`
    - Default config, one Series, `received` 0 in every report, balanced stock, reports 1 to 10 at periods 1 to 10
    - `consumed`: 10, 10, 10, 10, 10, 10, 10, 14, 15, 16; `stockOnHand`: 195, 185, 175, 165, 155, 145, 135, 121, 106, 90
    - Reports 1 to 7: warm-up, no breach, `breachRun` 0
    - Reports 8 and 9: Breach, `breachRun` 1 then 2, Series_Class `transientSpike`, no shift event
    - Report 10: confirms `structuralShift` (shift event at period 10), Baseline mean reset to 15 and variance 0, Forecast_Consumption 15, Periods_Of_Stock 6, which is below `leadTimePeriods` (the stockoutRisk condition)
    - The signal-level checks (no signal for reports 1 to 9, a `consumptionShift` Signal and a `stockoutRisk` Signal raised at period 10) are added to this test in task 5, once `signalsAt` exists
    - If the filter gives a different result, report the difference and do not change the test to match
    - _Requirements: R4.1, R4.2, R5.2, R6.1, R7.1, R10.1, R11.2, R13.1, R13.2, R13.3, R14.2, R15.1, R17.2, R19.1_
  - [x] 3.6 Run `npm test`, `npm run build` and `npm run lint`; all three must pass before moving on

- [x] 4. Implement signals in `src/core/signals.ts`
  - [x] 4.1 Implement `stockSignals` for `stockout` and `stockoutRisk`
    - Evaluate from the latest accepted report at or before the Reading_Period, however old
    - `stockout` `raisedPeriod`: start of the latest unbroken run of zero-stock reports; suppresses `stockoutRisk`
    - `stockoutRisk` `raisedPeriod` (R17.2): replay the filter forward over the reports, recording `periodsOfStock` after each one, and take the earliest report of the latest unbroken run ending at the latest report where stock > 0 and `periodsOfStock` < `leadTimePeriods`. Never derive it from `stockOnHand` alone
    - _Requirements: R17.1, R17.2, R17.3, R17.4, R17.5, R17.6, R16.4_
  - [x] 4.2 Implement `silentSignal`
    - Raise when the Reading_Period minus the latest accepted period >= `silencePeriods`; `raisedPeriod` = latest period + `silencePeriods`; `periodsOfStock` null; none when there is no accepted report
    - _Requirements: R18.1, R18.2, R18.3, R18.4, R18.5, R18.6, R21.2, R21.3, R21.4, R16.5_
  - [x] 4.3 Implement `consumptionShiftSignal`
    - Raised by the confirming report, with `raisedPeriod` = that report's `period`; active until the next accepted report of the Series; none during warm-up; `periodsOfStock` numeric
    - _Requirements: R19.1, R19.2, R19.3, R19.4, R19.5, R11.6_
  - [x] 4.4 Implement `dataQualitySignal`
    - Compare the latest report with the one for the immediately preceding period; unbalanced when |stock - (prev stock + received - consumed)| > `balanceTolerance` (equal counts as balanced); skip when there is no preceding period; `raisedPeriod` is the latest report's `period`; `periodsOfStock` null
    - _Requirements: R20.1, R20.2, R20.3, R20.4, R20.5, R20.6, R20.7_
  - [x] 4.5 Implement `orderByUrgency`
    - Sort by kind rank, then ascending `periodsOfStock` (null last), then `facilityId`, then `commodityId` by UTF-16 code-unit order, without locale comparison
    - _Requirements: R16.6, R21.1, R22.1, R22.2, R22.3, R22.4, R22.5_
  - [x]* 4.6 Write unit tests in `src/core/signals.test.ts`
    - One raised and one absent example per kind, and the stockout over stockoutRisk case
    - Fixed example for R17.2: a series whose baseline changes during a low-stock run, where a stock-only scan gives a different `raisedPeriod` than the filter replay
    - _Requirements: R17.2, R17.4, R18, R19, R20, R22_
  - [x] 4.7 Run `npm test`, `npm run build` and `npm run lint`; all three must pass before moving on

- [x] 5. Implement `signalsAt`
  - [x] 5.1 Add `signalsAt(state, period, config?)` to `src/core/index.ts`
    - Return `[]` for a Reading_Period that is not an integer in 0..`Number.MAX_SAFE_INTEGER`
    - For each Series, replay to the period, skip Series with no report at or before it, gather the signals from task 4, then call `orderByUrgency` once
    - Never mutate `State`; leave stored reports unchanged
    - _Requirements: R16.1, R16.6, R21.1, R22.5, R23.1, R23.2, R23.3, R23.4, R23.5, R24.1, R24.2_
  - [x] 5.2 Write integration tests in `src/core/index.test.ts`
    - A short multi-period scenario wiring `ingest` and `signalsAt`, an invalid Reading_Period, and a Reading_Period before any report
    - Extend the task 3.5 worked example with the signal-level checks: no Signal at periods 1 to 9; at period 10 a `consumptionShift` Signal and a `stockoutRisk` Signal, each with `raisedPeriod` 10 and `periodsOfStock` 6
    - Note: these values hold under amended R14 (forecast = max(Baseline mean, `minConsumption`)). Periods 8 and 9 give `periodsOfStock` 12.1 and 10.6 (both at least 7, so no `stockoutRisk`), and period 10 gives 90/15 = 6 after the shift reset
    - _Requirements: R23.3, R23.4, R23.5_
  - [x] 5.3 Run `npm test`, `npm run build` and `npm run lint`; all three must pass before moving on

- [x] 6. Implement `buildConfig`
  - [x] 6.1 Add `buildConfig(overrides)` to `src/core/config.ts`
    - Merge overrides over `defaultConfig`, then call `validateConfig` from task 1.4 on the result (no second copy of the range rules)
    - _Requirements: R24.5_
  - [x] 6.2 Make `ingest` and `signalsAt` default their `config` argument to `defaultConfig`
    - Neither function validates the config or throws
    - _Requirements: R24.5_
  - [ ]* 6.3 Extend `src/core/config.test.ts` with `buildConfig` merge tests
    - Valid overrides merge over the defaults, and an invalid override throws; the per-field validation examples are already covered by task 1.5
    - _Requirements: R24.5_
  - [x] 6.4 Run `npm test`, `npm run build` and `npm run lint`; all three must pass before moving on

- [x] 7. Property tests: validation, ingest and purity
  - [x] 7.1 Create `src/core/arbitraries.ts` (test-only helper)
    - `fast-check` arbitraries for valid and invalid `ReportEvent`s, a Series built by folding valid reports through `stepSeries`, valid `Config`s, and a series whose baseline changes during a low-stock run
    - _Requirements: R25.1, R25.2_
  - [x] 7.2 Write property test for invalid reports
    - **Property 1: Invalid reports never change the state**
    - **Validates: Requirements R1.1, R1.2, R1.3, R1.4, R1.5**
  - [x] 7.3 Write property test for duplicates and out-of-order reports
    - **Property 2: Duplicate and out-of-order reports are ignored**
    - **Validates: Requirements R2.1, R2.3, R2.4**
  - [x] 7.4 Write property test for append and independence
    - **Property 3: Accepted reports append exactly one, and series stay independent**
    - **Validates: Requirements R2.2, R3.1, R3.2, R3.3, R3.4**
  - [x] 7.5 Write property test for purity
    - **Property 21: `ingest` and `signalsAt` are pure and deterministic**
    - **Validates: Requirements R24.1, R24.2**
  - [x] 7.6 Run `npm test`, `npm run build` and `npm run lint`; all three must pass before moving on

- [x] 8. Property tests: filter
  - [x] 8.1 Write property test for baseline updates
    - **Property 4: Baseline changes only on a non-censored, non-breach-run report**
    - **Validates: Requirements R4.1, R4.2, R4.3, R7.3, R9.1, R12.1, R12.2, R12.3**
  - [x] 8.2 Write property test for `consumed`-only behaviour
    - **Property 5: Baseline and breach test depend only on `consumed`**
    - **Validates: Requirements R4.4, R8.1, R8.2, R8.3**
  - [x] 8.3 Write property test for warm-up
    - **Property 6: Warm-up suppresses breach and consumptionShift, not other signals**
    - **Validates: Requirements R6.1, R6.2, R6.3, R6.4, R6.5, R19.4**
  - [x] 8.4 Write property test for the breach test
    - **Property 7: Breach is `consumed` above the floored band, tested against the prior baseline**
    - **Validates: Requirements R5.1, R5.2, R5.3, R5.4, R7.1, R7.2, R7.4, R7.5, R7.6**
  - [x] 8.5 Write property test for censored reports
    - **Property 8: Censored reports leave the filter's bookkeeping untouched**
    - **Validates: Requirements R9.1, R9.2, R9.3, R10.4**
  - [x] 8.6 Write property test for breach run and classification
    - **Property 9: Breach run drives classification, and only `persistK` consecutive breaches confirm a shift**
    - **Validates: Requirements R10.1, R10.2, R10.3, R10.5, R10.6, R11.1, R11.2, R11.3, R11.4, R11.5**
  - [x] 8.7 Write property test for transient spikes
    - **Property 10: `transientSpike` raises no consumptionShift and no class-driven action signal**
    - **Validates: Requirements R11.6**
  - [x] 8.8 Write property test for the shift reset
    - **Property 11: Structural shift resets the baseline to the run's mean**
    - **Validates: Requirements R13.1, R13.2, R13.3, R13.4**
  - [x] 8.9 Write property test for the forecast
    - **Property 12: Forecast consumption is the floored baseline mean**
    - **Validates: Requirements R14.1, R14.2, R14.3, R14.4**
  - [x] 8.10 Write property test for periods of stock
    - **Property 13: Periods of stock is stock divided by forecast, never negative, monotone in stock**
    - **Validates: Requirements R15.1, R15.2, R15.3, R15.4, R15.5, R15.6, R22.6**
  - [x] 8.11 Run `npm test`, `npm run build` and `npm run lint`; all three must pass before moving on

- [x] 9. Property tests: signals and `signalsAt`
  - [x] 9.1 Write property test for signal shape and unique keys
    - **Property 14: Signals have a valid kind/tier/periodsOfStock shape with no duplicate keys**
    - **Validates: Requirements R16.1, R16.2, R16.3, R16.4, R16.5, R16.6, R21.1**
  - [x] 9.2 Write property test for stockout and stockoutRisk, with a changing baseline
    - **Property 15: Stockout and stockout-risk are raised from the latest report and are mutually exclusive**
    - The generator must produce a series whose baseline changes during the low-stock run (rising baseline or confirmed structural shift), and the test must assert that `raisedPeriod` equals the filter-replay result, not a stock-only scan
    - **Validates: Requirements R17.1, R17.2, R17.3, R17.4, R17.5, R17.6**
  - [x] 9.3 Write property test for silence
    - **Property 16: Silence is raised exactly once per stretch with a stable `raisedPeriod`**
    - **Validates: Requirements R18.1, R18.2, R18.3, R18.4, R18.5, R18.6, R21.2, R21.3, R21.4**
  - [x] 9.4 Write property test for consumption shift
    - **Property 17: Consumption shift is raised once per confirmed structural shift and stays active until the next report**
    - **Validates: Requirements R19.1, R19.2, R19.3, R19.5**
  - [x] 9.5 Write property test for data quality
    - **Property 18: Data quality is raised exactly when consecutive-period stock is unbalanced**
    - **Validates: Requirements R20.1, R20.2, R20.3, R20.4, R20.5, R20.6, R20.7**
  - [x] 9.6 Write property test for ordering
    - **Property 19: Signals are totally ordered, deterministically, independent of input order**
    - **Validates: Requirements R22.1, R22.2, R22.3, R22.4, R22.5**
  - [x] 9.7 Write property test for reading a past period
    - **Property 20: Reading a past period uses only reports at or before it**
    - **Validates: Requirements R23.1, R23.2, R23.3, R23.4, R23.5**
  - [x] 9.8 Write property test for replay equivalence
    - **Property 22: Ingesting a sequence once equals replaying only its accepted reports in order**
    - Sequences of 0 to 1,000 reports
    - **Validates: Requirements R24.4**
  - [x] 9.9 Run `npm test`, `npm run build` and `npm run lint`; all three must pass before moving on

- [x] 10. Property tests: config, source constraints, suite limits
  - [x] 10.1 Write property test for `buildConfig`
    - **Property 23: `buildConfig` validates every field once and never lets `ingest`/`signalsAt` throw**
    - Cover all eleven fields, including `escalateAfterPeriods` and `ackGracePeriods` (integer >= 0)
    - **Validates: Requirements R24.5**
  - [x] 10.2 Write a source-scan test in `src/core/purity.test.ts`
    - Scan `src/core` non-test source files only, and assert none references `Date`, `Math.random`, `window`, `document`, `setTimeout`, `setInterval` or `requestAnimationFrame`
    - _Requirements: R24.3_
  - [ ]* 10.3 Check suite conventions
    - Every test file imports `describe`, `it`, `expect` from `vitest`; every property test runs at least 100 cases; every function exported from `src/core` has a property test; no assertion depends on an exact tuned constant; the full single-run suite finishes in 60 seconds or less
    - _Requirements: R25.1, R25.2, R25.3, R25.4, R25.6_
  - [x] 10.4 Final check: run `npm test`, `npm run build` and `npm run lint`; all three must pass
    - If a property test fails, report the shrunk counterexample and seed, and do not narrow generators or assertions to make it pass (R25.5)

- [x] 11. Amend forecast consumption (R14)
  - [x] 11.1 Remove the breach-run mean from `forecastConsumption` in `src/core/filter.ts` and update the dependent tests
    - `forecastConsumption` returns `minConsumption` with no Baseline, otherwise max(Baseline mean, `minConsumption`) for every breachRun
    - `src/core/filter-forecast.property.test.ts` (Property 12): assert exact equality to max(mean, minConsumption) for every breachRun, and add a check that changing `consumed` of reports inside an open breach run leaves the forecast unchanged; ≥ 100 runs
    - `src/core/signals.test.ts` R17.2 fixed example: replay start becomes 9 (p8 70/10 = 7 not < 7; p9 50/10 = 5), naive scan still 3, forecast at p10 still 20; update the comments and the test name
    - Property 13 and Property 15 tests: statements unchanged; keep the Property 15 `differing > 0` assertion; if it fails, stop and report, do not relax it
    - Worked example (filter.test.ts) and 5.2 (index.test.ts): values unchanged; update comments only if they state the old rule
    - Tool rule: rewrite source and test files whole; no string replacement; no shell file writes
    - _Requirements: R14.1, R14.2, R14.3, R14.4, R15.1, R17.2_
  - [x] 11.2 Run `npm run check`; all tests, build and lint must pass
    - _Requirements: R14.1_
  - [x] 11.3 Run the synth diagnosis on Tuning_Seeds 1 to 20 only, print the table in full, then STOP
    - Command: `npx vitest run --config vitest.diagnosis.config.ts --disableConsoleIntercept`; never touch Held_Out_Seeds 101 to 120; do not run `npm run evaluate`; write no files
    - _Requirements: R14.1_

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP. Task 1 has no optional sub-tasks. The optional ones are the unit and integration test sub-tasks in tasks 2 to 6 except 5.2, the `*` sub-task 10.3, and nothing else. Sub-tasks 5.2 and 10.2 are required. All property-test sub-tasks (7.1 to 7.5, 8.1 to 8.10, 9.1 to 9.8 and 10.1) are required.
- The final `npm test`, `npm run build` and `npm run lint` step in each top-level task is required.
- Each task references specific requirements for traceability.
- Property tests validate the universal properties in design.md; unit tests cover worked examples and wiring.
- The `stockoutRisk` `raisedPeriod` must come from replaying the filter (R17.2), never from a stock-only scan.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["1.3"] },
    { "id": 2, "tasks": ["1.4"] },
    { "id": 3, "tasks": ["1.5"] },
    { "id": 4, "tasks": ["1.6"] },
    { "id": 5, "tasks": ["2.1"] },
    { "id": 6, "tasks": ["2.2"] },
    { "id": 7, "tasks": ["2.3"] },
    { "id": 8, "tasks": ["3.1"] },
    { "id": 9, "tasks": ["3.2"] },
    { "id": 10, "tasks": ["3.3"] },
    { "id": 11, "tasks": ["3.4"] },
    { "id": 12, "tasks": ["3.5"] },
    { "id": 13, "tasks": ["3.6"] },
    { "id": 14, "tasks": ["4.1"] },
    { "id": 15, "tasks": ["4.2"] },
    { "id": 16, "tasks": ["4.3"] },
    { "id": 17, "tasks": ["4.4"] },
    { "id": 18, "tasks": ["4.5"] },
    { "id": 19, "tasks": ["4.6"] },
    { "id": 20, "tasks": ["4.7"] },
    { "id": 21, "tasks": ["5.1"] },
    { "id": 22, "tasks": ["5.2"] },
    { "id": 23, "tasks": ["5.3"] },
    { "id": 24, "tasks": ["6.1"] },
    { "id": 25, "tasks": ["6.2"] },
    { "id": 26, "tasks": ["6.3"] },
    { "id": 27, "tasks": ["6.4"] },
    { "id": 28, "tasks": ["7.1"] },
    { "id": 29, "tasks": ["7.2"] },
    { "id": 30, "tasks": ["7.3"] },
    { "id": 31, "tasks": ["7.4"] },
    { "id": 32, "tasks": ["7.5"] },
    { "id": 33, "tasks": ["7.6"] },
    { "id": 34, "tasks": ["8.1"] },
    { "id": 35, "tasks": ["8.2"] },
    { "id": 36, "tasks": ["8.3"] },
    { "id": 37, "tasks": ["8.4"] },
    { "id": 38, "tasks": ["8.5"] },
    { "id": 39, "tasks": ["8.6"] },
    { "id": 40, "tasks": ["8.7"] },
    { "id": 41, "tasks": ["8.8"] },
    { "id": 42, "tasks": ["8.9"] },
    { "id": 43, "tasks": ["8.10"] },
    { "id": 44, "tasks": ["8.11"] },
    { "id": 45, "tasks": ["9.1"] },
    { "id": 46, "tasks": ["9.2"] },
    { "id": 47, "tasks": ["9.3"] },
    { "id": 48, "tasks": ["9.4"] },
    { "id": 49, "tasks": ["9.5"] },
    { "id": 50, "tasks": ["9.6"] },
    { "id": 51, "tasks": ["9.7"] },
    { "id": 52, "tasks": ["9.8"] },
    { "id": 53, "tasks": ["9.9"] },
    { "id": 54, "tasks": ["10.1"] },
    { "id": 55, "tasks": ["10.2"] },
    { "id": 56, "tasks": ["10.3"] },
    { "id": 57, "tasks": ["10.4"] },
    { "id": 58, "tasks": ["11.1"] },
    { "id": 59, "tasks": ["11.2"] },
    { "id": 60, "tasks": ["11.3"] }
  ]
}
```
