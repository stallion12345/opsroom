# Implementation Plan: opsroom-comparison

## Overview

Convert the feature design into a series of prompts for a code-generation LLM that will implement each step with incremental progress. Make sure that each prompt builds on the previous prompts, and ends with wiring things together. There should be no hanging or orphaned code that isn't integrated into a previous step. Focus ONLY on tasks that involve writing, modifying, or testing code.

Language: TypeScript, matching the existing `src/opsroom` and `src/synth` conventions (strict mode, no `any`, no semicolons, single quotes, 2-space indent, extensionless relative imports, `import type`/`export type` for types, `describe`/`it`/`expect` imported explicitly from `vitest`, `fast-check` for property tests).

**File rewrite rule (applies to every task below):** every source and test file created or modified in this plan MUST be written WHOLE using the file-write tool (full file content), never via string replacement (`str_replace` or equivalent) and never via shell redirection. The shell may only be used to run `npm test`, `npm run build`, `npm run lint`, or `npm run check`.

**Protected files (never touched by any task below):** anything under `src/core/`, anything under `src/synth/` (including `evaluation-results.json`), `package.json`, `tsconfig*.json`, `vite.config.ts`, `eslint.config.js`. All `src/synth` and `src/core` exports used here are imported read-only.

No task in this plan is marked optional (`*`); every task, including test tasks, must be implemented.

## Tasks

- [x] 1. Create naive-threshold parsing and naive-config helpers in `src/opsroom/comparison.ts`
  - Create the file with `NaiveThresholds`, `parseNaiveThresholds`, `NAIVE_UNAVAILABLE_TEXT`, `FALSE_ACTION_LABEL`, and `naiveConfigFor`, following the `isRecord`/own-property `field` pattern already used in `src/opsroom/evaluation.ts`
  - `parseNaiveThresholds` reads only `chosen.naiveThresholds.{naiveStockLevel,naiveConsumptionLimit}`, returns `null` on any missing/non-finite value, and never references `defaultSynthConfig`
  - `naiveConfigFor(overrides, thresholds)` calls `buildSynthConfig` from `../synth/config` with `naiveStockLevel`/`naiveConsumptionLimit` overridden by `thresholds`
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 7.2, 7.3_

- [x] 2. Write property tests for threshold parsing and naive config
  - File: `src/opsroom/comparison.property.test.ts` (new)
  - [x] 2.1 Write property test for threshold parsing
    - **Property 1: Threshold parsing accepts only valid shapes**
    - **Validates: Requirements 1.1, 1.2, 1.3**
    - Minimum 100 runs; generator covers valid shapes, missing `chosen`, missing `naiveThresholds`, non-finite/NaN/string values, and non-object roots
  - [x] 2.2 Write property test for naive config field overriding
    - **Property 2: Naive config overrides only the two threshold fields**
    - **Validates: Requirements 1.4**
    - Minimum 100 runs over arbitrary valid scenario-like overrides and arbitrary finite threshold pairs

- [x] 3. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 4. Add Opsroom and naive per-series presence helpers to `src/opsroom/comparison.ts`
  - Add `SeriesPresence`, `opsroomPresenceBySeries` (derived from `escalationHistory` entries with `period <= currentPeriod`, grouping `tier === 'action'` signals by `(facilityId, commodityId)`), `NaiveSweep`, `computeNaiveSweep` (thin passthrough to `naiveFlagSweep` from `../synth/naive`), and `naivePresenceBySeries` (derived from a `NaiveSweep` for periods `0..currentPeriod`, one `true` per series per period regardless of how many flag conditions fired)
  - _Requirements: 2.1, 2.2, 2.3, 3.1, 3.2, 3.3, 3.4, 5.2, 7.2, 7.3_

- [x] 5. Write property tests for presence derivation and naive sweep slicing
  - [x] 5.1 Write property test for prefix-consistency of Opsroom and naive presence
    - File: `src/opsroom/comparison.property.test.ts`
    - **Property 3: Opsroom and naive presence are prefix-consistent in the period**
    - **Validates: Requirements 2.1, 2.3, 3.1**
    - Minimum 100 runs using small arbitrary `Observation`-like histories and arbitrary `NaiveSweep`-like arrays
  - [x] 5.2 Write property test for naive sweep slice matching `naiveFlagSweep`
    - File: `src/opsroom/comparison-sweep.property.test.ts` (new)
    - **Property 10: Naive sweep slice matches naiveFlagSweep's own period index**
    - **Validates: Requirements 3.1, 3.2**
    - Uses one real `Dataset` from `generate()` with a small `periodCount`; checks equality for every period of that one dataset (states the reduced iteration count: one generated dataset, every period checked, not 100 distinct datasets, per the design's Testing Strategy)
  - [x] 5.3 Write unit test for naive-sweep memoisation
    - File: `src/opsroom/comparison.test.ts` (new)
    - Calling the naive-sweep computation twice with the same `(dataset, config)` inputs returns the same array reference
    - _Requirements: 3.3, 3.4_

- [x] 6. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 7. Add first-action-period and eligible-series helpers to `src/opsroom/comparison.ts`
  - Add `firstActionPeriod(presence, currentPeriod)` (minimum `p` in `[0, currentPeriod]` with `presence.byPeriod[p] === true`, else `null`) and `EligibleSets`, `eligibleSeriesOf(dataset)` (mirrors `evaluate.ts`'s `seriesSetsOf`: Clean_Series union Spike_Series)
  - _Requirements: 4.2, 4.3, 5.1, 7.2_

- [x] 8. Write property tests for first-action-period behaviour
  - File: `src/opsroom/comparison.property.test.ts`
  - [x] 8.1 Write property test for first-action-period correctness
    - **Property 4: First action period is the minimum true period, or null**
    - **Validates: Requirements 4.2, 4.3**
    - Minimum 100 runs over arbitrary boolean-array presence histories and arbitrary `currentPeriod` values
  - [x] 8.2 Write property test for first-action-period monotonicity
    - **Property 5: First action period is monotone and stable as the period advances**
    - **Validates: Requirements 4.4**
    - Minimum 100 runs over arbitrary presence histories and arbitrary period pairs `p1 <= p2`

- [x] 9. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 10. Add running false-action count and fault-label row builders to `src/opsroom/comparison.ts`
  - Add `runningFalseActionCount(presenceBySeries, eligible, currentPeriod)` (sum over eligible series and periods `0..currentPeriod` of 1-if-present-else-0, at most one per series per period) and `FaultLabelRow`, `faultLabelRows(dataset, opsroomPresence, naivePresence, currentPeriod)`
  - _Requirements: 4.1, 4.5, 5.1, 5.2, 5.5, 7.2_

- [x] 11. Write property tests for running false-action counts and fault-label rows
  - File: `src/opsroom/comparison.property.test.ts`
  - [x] 11.1 Write property test for running false-action count correctness
    - **Property 6: Running false-action count equals an independent recount**
    - **Validates: Requirements 5.1**
    - Minimum 100 runs over arbitrary eligible-series sets and arbitrary per-series presence histories
  - [x] 11.2 Write property test for double-condition naive flags counting once
    - **Property 7: A double-condition naive flag counts once per series per period**
    - **Validates: Requirements 5.2**
    - Minimum 100 runs over arbitrary series/period placements of a double-condition `NaiveFlag`
  - [x] 11.3 Write property test for running false-action count monotonicity
    - **Property 8: Running false-action count is non-decreasing in the period**
    - **Validates: Requirements 5.3**
    - Minimum 100 runs over arbitrary presence histories and arbitrary period pairs `p1 <= p2`
  - [x] 11.4 Write property test for fault-label row field carry-over
    - **Property 9: Fault-label rows carry over label fields exactly, with stockoutPeriod only on delayedResupply**
    - **Validates: Requirements 4.1**
    - Minimum 100 runs over arbitrary `FaultLabel`-like records across all four `FaultKind` values
  - [x] 11.5 Write unit tests for unavailable-naive propagation in fault-label rows
    - File: `src/opsroom/comparison.test.ts`
    - When naive presence is `null` (thresholds unavailable), every row's naive first-action-period is the `'unavailable'` marker
    - _Requirements: 4.5, 5.5_

- [x] 12. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 13. Add top-level `comparisonView` assembly function to `src/opsroom/comparison.ts`
  - Add `ComparisonView` and `comparisonView(dataset, escalationHistory, naiveSweep, currentPeriod)`, composing the helpers from tasks 1, 4, 7, and 10; `naiveSweep === null` produces `naiveAvailable: false`, `naiveFalseActionCount: null`, and `'unavailable'` naive first-action-periods for every row
  - _Requirements: 1.2, 1.3, 2.1, 3.1, 4.5, 5.1, 5.5_

- [x] 14. Write a cross-check property test against `evaluate.ts`'s own false-action definition
  - File: `src/opsroom/comparison-crosscheck.test.ts` (new)
  - **Property 11: Running false-action counts agree with evaluate.ts's own per-period definition**
  - **Validates: Requirements 5.1, 5.2**
  - Single fixed check (not iterated 100 times): one held-out seed (101), one real `generate()` call, one `evaluateSeed()` call; compares `runningFalseActionCount` at the final period against the sum of `ToolMetrics.falseActionPerPeriod` from `evaluateSeed` for both `cyberstride` and `naive`, for the same `Dataset` and naive thresholds, per Decision D5
  - Imports `evaluateSeed` from `../synth/evaluate` read-only

- [x] 15. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 16. Create `src/opsroom/ComparisonStrip.tsx`
  - Pure presentational component taking `{ view: ComparisonView }`, rendering: a status line (thresholds values or `NAIVE_UNAVAILABLE_TEXT`), an accessible table of `FaultLabelRow`s with `scope="col"`/`scope="row"` headers, "none yet" for null first-action-periods, and the running false-action counts using `FALSE_ACTION_LABEL` (naive side showing the unavailable message when `naiveFalseActionCount` is `null`)
  - Neutral, "observed" wording only; no comparative claims; no "false alarm" wording; no sound or animation
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 5.4, 5.5, 6.1, 6.2, 6.5, 7.4_

- [x] 17. Write unit tests for `ComparisonStrip`
  - File: `src/opsroom/ComparisonStrip.test.tsx` (new)
  - [x] 17.1 Write unit test for false-action label wording
    - Rendered output contains `FALSE_ACTION_LABEL` text and never contains the string "false alarm"
    - _Requirements: 5.4_
  - [x] 17.2 Write unit test for unavailable-naive rendering
    - When `view.naiveAvailable` is `false`, the rendered output shows `NAIVE_UNAVAILABLE_TEXT` and no naive numeric cells
    - _Requirements: 1.2, 4.5, 5.5_
  - [x] 17.3 Write unit test for empty fault-label list
    - When `view.rows` is empty (calm scenario), the component renders without error
    - _Requirements: 4.1_

- [x] 18. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 19. Add comparison-strip styling to `src/App.css`
  - Add additive rules scoped under a `.comparison-strip` prefix reusing existing CRT theme variables (`var(--mono)`, `var(--muted)`, `var(--border)`), a `@media (max-width: 719px)` rule collapsing the fault-label table to one column, no gradients, no new `@keyframes`, no colour-only distinctions
  - Rewrite `src/App.css` whole with the new rules appended; do not alter any existing rule
  - _Requirements: 6.2, 6.4, 6.5_

- [x] 20. Wire `ComparisonStrip` into `src/App.tsx`
  - Rewrite `src/App.tsx` whole: import `ComparisonStrip` and the needed functions from `./opsroom/comparison`, compute `naiveThresholds` once (module scope, same pattern as `evaluationProps`), compute `naiveSweep` and `comparison` via `useMemo` inside `App()`, and render `<ComparisonStrip view={comparison} />` immediately after `<Header ... />` and before `<main className="panels">`
  - _Requirements: 2.1, 2.3, 3.1, 3.4, 6.3, 6.6, 6.7, 7.4_

- [x] 21. Final checkpoint - Run `npm run check`; tests, build and lint must pass; then STOP
  - Run `npm run check` (runs `npm test`, `npm run build`, `npm run lint` in sequence)
  - Report the real pass/fail counts; do not mark this task done while any gate fails
  - Do not proceed to any further implementation after this task

## Notes

- No task above is marked optional (`*`); every test task listed must be implemented, per the user's instruction for this feature.
- Every source and test file is rewritten WHOLE on each edit; no `str_replace`-style partial edits and no shell-based file writes.
- `src/core/`, `src/synth/` (including `evaluation-results.json`), `package.json`, `tsconfig*.json`, `vite.config.ts`, and `eslint.config.js` are never modified by any task.
- Tasks 2, 5, 8, 11 all append to the same file `src/opsroom/comparison.property.test.ts`; they are sequenced into different waves below so no two tasks in the same wave write that file concurrently.
- The shell is used only to run `npm test`, `npm run build`, `npm run lint`, and `npm run check`.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "2.2"] },
    { "id": 2, "tasks": ["4"] },
    { "id": 3, "tasks": ["5.1", "5.2", "5.3"] },
    { "id": 4, "tasks": ["7"] },
    { "id": 5, "tasks": ["8.1", "8.2"] },
    { "id": 6, "tasks": ["10"] },
    { "id": 7, "tasks": ["11.1", "11.2", "11.3", "11.4", "11.5"] },
    { "id": 8, "tasks": ["13"] },
    { "id": 9, "tasks": ["14"] },
    { "id": 10, "tasks": ["16"] },
    { "id": 11, "tasks": ["17.1", "17.2", "17.3"] },
    { "id": 12, "tasks": ["19"] },
    { "id": 13, "tasks": ["20"] }
  ]
}
```
