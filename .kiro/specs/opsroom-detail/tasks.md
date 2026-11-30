# Implementation Plan: Opsroom Detail

## Overview

Five steps: the approved Core export, pure selectors with evaluation parsing, selection state and the evaluation source, components and styles, then App wiring and final verification. Language is TypeScript. Follow the open-question recommendations in design.md. The only allowed Core edits are `controlBand` and its use in `stepSeries` in `src/core/filter.ts`, plus one new Core test file; do not edit existing tests. Do not change `src/synth`, `package.json`, `tsconfig*.json`, `vite.config.ts` or `eslint.config.js`, and add no dependencies. Conventions: strict TypeScript, no `any`, no semicolons, single quotes, 2-space indent, extensionless relative imports, `import type` for types, explicit `vitest` imports, and `.tsx` files export components only. Components compute nothing. Selectors use `defaultConfig` and exported Core functions only. Each top-level task ends with `npm run check` passing. Run one command at a time in PowerShell 5.1 (`&&` is invalid).

## Tasks

- [x] 1. Core control band export
  - [x] 1.1 Add `controlBand` to `src/core/filter.ts` and use it in `stepSeries`
    - Export `controlBand(baseline, config)` returning a new `{ lower, upper }`; `upper = mean + kSigma * max(sqrt(variance), minSd)`, `lower = max(0, mean - kSigma * effectiveSd)`; add a short comment saying lower is display only and clamped because consumption cannot be negative
    - Change the breach test in `stepSeries` to `report.consumed > controlBand(baseline, config).upper`; change nothing else in Core
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.6, 13.5_

  - [x] 1.2 Write property test for the control band
    - **Property 1: Control band bounds**
    - New file `src/core/filter-band.property.test.ts`; 100 runs; use `configArb` and generated baselines; compare with a relative tolerance of 1e-9; check inputs are unchanged by deep-comparing a clone
    - **Validates: Requirements 1.1, 1.2, 1.4**

  - [x] 1.3 Verify the task
    - Run `npm run check`; confirm every existing Core test passes unchanged and the new test passes
    - _Requirements: 1.5, 13.6_

- [x] 2. Pure selectors and evaluation parsing
  - [x] 2.1 Implement `src/opsroom/trace.ts`
    - `TracePoint`, `Trace` and `seriesTrace` as in design.md: one pass of `emptySeries` and `stepSeries` over reports with period at most the Current_Period; band only when the baseline before the report is non-null and `nonCensoredCount >= warmupReports`
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 13.2, 13.3_

  - [x] 2.2 Write property test for trace versus replay
    - **Property 2: Trace matches replay**
    - New file `src/opsroom/trace.property.test.ts`; 100 runs with `seriesArb` and periods up to last report period plus 2
    - **Validates: Requirements 2.1, 2.2, 2.4, 2.5, 2.6, 2.7**

  - [x] 2.3 Write property test for band and filter agreement
    - **Property 3: Band agrees with the filter**
    - New file `src/opsroom/trace-band.property.test.ts`; 100 runs with `seriesArb`
    - **Validates: Requirements 1.3, 2.3**

  - [x] 2.4 Implement `src/opsroom/chart.ts`
    - `CONSUMPTION_VIEW`, `STOCK_VIEW`, `ChartModel`, `chartModel` and `textAlternative` as in design.md; spike markers only for non-censored `transientSpike` points and shift markers for non-censored `structuralShift` points
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 6.7, 6.8, 6.9_

  - [x] 2.5 Write property test for chart geometry and markers
    - **Property 4: Chart model geometry and markers**
    - New file `src/opsroom/chart.property.test.ts`; 100 runs; build traces with `seriesTrace` over `seriesArb`
    - **Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7**

  - [x] 2.6 Write property test for the text alternative
    - **Property 5: Text alternative describes the chart**
    - New file `src/opsroom/chart-alt.property.test.ts`; 100 runs
    - **Validates: Requirements 6.7, 6.8, 6.9**

  - [x] 2.7 Implement `src/opsroom/detail.ts`
    - `Selection`, `ResolvedSelection`, `resolveSelection`, `signalSelectedFlags`, `facilitySelectedFlags`, `toggleSelection`, `whyLines`, `stockFacts`, `DetailContent`, `detailContent`, `summaryCounts` and `summaryText` as in design.md, with the fixed sentences and the exact "Watched quietly" rule; none of the forbidden words in any text
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 4.3, 4.4, 4.5, 4.8, 4.9, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 8.1, 8.2, 8.3, 8.4, 8.5, 9.1, 9.2, 9.3, 9.4, 13.2, 13.3_

  - [x] 2.8 Write property test for selection resolution
    - **Property 6: Selection resolution and flags**
    - New file `src/opsroom/detail-selection.property.test.ts`; 100 runs; small id pools so keys collide
    - **Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 4.3, 4.4, 4.5**

  - [x] 2.9 Write property test for why text
    - **Property 7: Why text rules**
    - New file `src/opsroom/detail-why.property.test.ts`; 100 runs with `seriesArb` traces and generated signals for the same series
    - **Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8**

  - [x] 2.10 Write property test for summary counts
    - **Property 8: Summary counts**
    - New file `src/opsroom/detail-summary.property.test.ts`; 100 runs with `stateArb`, generated signals and periods
    - **Validates: Requirements 9.1, 9.2, 9.3, 9.4**

  - [x] 2.11 Implement `src/opsroom/evaluation.ts`
    - `parseEvaluation` (guards only, never throws), `evaluationRows`, `seedsText`, `MISSING_EVALUATION_TEXT` ("No stored evaluation results yet. Run npm run evaluate.") and `MISSING_SEEDS_TEXT` ("Held-out seeds: 101 to 120"), following the shape of `reportToJson` in `src/synth/report.ts` without importing it
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 11.3, 13.2_

  - [x] 2.12 Write property test for the evaluation round trip
    - **Property 9: Evaluation parse round trip**
    - New file `src/opsroom/evaluation.property.test.ts`; 100 runs with a local arbitrary for valid objects
    - **Validates: Requirements 10.1, 10.7, 10.8**

  - [x] 2.13 Write property test for evaluation rejection
    - **Property 10: Evaluation parse rejects invalid input**
    - New file `src/opsroom/evaluation-reject.property.test.ts`; 100 runs with `fc.jsonValue()` and mutated valid objects
    - **Validates: Requirements 10.2, 10.3, 10.4, 10.5, 10.6**

  - [ ]* 2.14 Write unit tests for the new selectors
    - Fixed why sentences, stock fact texts, summary text singular and plural, row formatting, missing-file text, and the One-off spike scenario showing a Quiet_Line and no consumptionShift line, in `detail.test.ts`, `chart.test.ts` and `evaluation.test.ts`
    - _Requirements: 7.9, 8.1, 8.2, 8.3, 8.4, 8.5, 9.4, 10.7, 10.8, 11.3_

  - [x] 2.15 Verify the task
    - Run `npm run check` and confirm test, build and lint pass
    - _Requirements: 13.6_

- [x] 3. Selection state and evaluation source
  - [x] 3.1 Extend `src/opsroom/useSimulation.ts`
    - Return `state`, `selection` and `select(next)` (applies `toggleSelection`); set the selection to null in `setScenario` and `setSeed`; keep it on period moves
    - _Requirements: 4.5, 4.6, 4.7, 13.1_

  - [x] 3.2 Implement `src/opsroom/evaluationSource.ts`
    - `import.meta.glob<unknown>('../synth/evaluation-results.json', { eager: true, import: 'default' })` and `loadEvaluationRaw` returning the first value or `undefined`; confirm `tsc -b` accepts it with the existing `vite/client` types and no tsconfig change
    - _Requirements: 11.1, 13.4_

  - [x] 3.3 Verify the task
    - Run `npm run check` and confirm test, build and lint pass while `src/synth/evaluation-results.json` is missing
    - _Requirements: 11.1, 13.6_

- [x] 4. Components and styles
  - [x] 4.1 Make cards and hexes selectable
    - `SignalQueue`: add props `selected` and `onSelect(index)`, wrap card contents in a native `button` with `aria-pressed`; `FacilityGrid`: add the same props, `aria-pressed` and `onClick`
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 13.1_

  - [x] 4.2 Implement `ConsumptionChart.tsx`
    - Render the `ChartModel` as two inline SVGs inside a `role="img"` wrapper with `aria-label`; solid consumption line, dashed band edges, dotted stock line, open-circle spike markers, filled-diamond shift markers, text legend, theme tokens only
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 13.1_

  - [x] 4.3 Implement `DetailPanel.tsx` and `QuietSummary.tsx`
    - `DetailPanel` renders `DetailContent` (chart, visible alt text, why lines with the Quiet_Line in muted style, stock facts as a `dl`, optional "No active signal for this series.") or the empty prompt "Select a signal or a facility to see its detail."; `QuietSummary` renders the summary text in muted style
    - _Requirements: 4.8, 4.9, 6.6, 7.9, 9.5, 12.5, 13.1_

  - [x] 4.4 Implement `EvaluationPanel.tsx`
    - Heading, a table with column headers (Metric, Naive dashboard, Opsroom), the seeds text and statement, or the missing-file text with seeds and "Synthetic data. Not clinical advice."
    - _Requirements: 11.2, 11.3, 11.4, 11.5, 13.1_

  - [x] 4.5 Add styles to `src/App.css`
    - Selected card and hex styles that do not rely on color alone, button reset inside cards with 44 px targets, chart lines (solid, dashed, dotted), band fill, markers, detail layout, summary strip and evaluation table; theme tokens only
    - _Requirements: 4.3, 4.4, 6.2, 6.4, 9.5, 12.2, 12.3_

  - [x] 4.6 Verify the task
    - Run `npm run check` and confirm test, build and lint pass
    - _Requirements: 13.6_

- [x] 5. Wire the Shell and verify
  - [x] 5.1 Update `src/App.tsx`
    - Build all props with `useMemo` from the selectors and the hook (`detailContent`, `signalSelectedFlags`, `facilitySelectedFlags`, `summaryText(summaryCounts(...))`, `parseEvaluation(loadEvaluationRaw())`, `evaluationRows`); replace the Detail placeholder with `DetailPanel`; render `QuietSummary` and `EvaluationPanel` below `main`
    - _Requirements: 4.1, 4.2, 4.6, 12.1, 12.2, 12.3, 12.4, 13.1_

  - [x] 5.2 Final verification
    - Run `npm run check` and confirm test, build and lint pass; run `git status` and confirm changes are limited to `src/opsroom/**`, `src/App.tsx`, `src/App.css`, `src/core/filter.ts`, `src/core/filter-band.property.test.ts` and `.kiro/specs/opsroom-detail/`
    - _Requirements: 13.4, 13.5, 13.6_

## Notes

- Tasks marked with `*` are optional unit tests. Property test tasks are required.
- The optional task 2.14 sits in the last wave with 5.2. If it is run, rerun `npm run check` afterward.
- `src/synth/evaluation-results.json` is missing today, so the Evaluation_Panel shows the missing-file message until `npm run evaluate` succeeds.
- No DOM test environment exists; components are verified by build, lint, types and review.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "2.1", "2.11", "3.2"] },
    { "id": 2, "tasks": ["2.2", "2.3", "2.4", "2.7", "2.12", "2.13"] },
    { "id": 3, "tasks": ["2.5", "2.6", "2.8", "2.9", "2.10", "3.1", "4.1", "4.2", "4.4"] },
    { "id": 4, "tasks": ["1.3", "4.3", "4.5"] },
    { "id": 5, "tasks": ["2.15", "3.3", "4.6", "5.1"] },
    { "id": 6, "tasks": ["2.14", "5.2"] }
  ]
}
```
