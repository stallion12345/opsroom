# Implementation Plan: opsroom-ticker

## Overview

Convert the feature design into a series of prompts for a code-generation LLM that will implement each step with incremental progress. Make sure that each prompt builds on the previous prompts, and ends with wiring things together. There should be no hanging or orphaned code that isn't integrated into a previous step. Focus ONLY on tasks that involve writing, modifying, or testing code.

Language: TypeScript, matching the existing `src/opsroom` conventions (strict mode, no `any`, no semicolons, single quotes, 2-space indent, extensionless relative imports, `import type` for types, `describe`/`it`/`expect` imported explicitly from `vitest`, `fast-check` for property tests).

**File rewrite rule (applies to every task below):** every source and test file created or modified in this plan MUST be written WHOLE using the file-write tool (full file content), never via string replacement and never via shell redirection. The shell may only be used to run `npm test`, `npm run build`, `npm run lint`, or `npm run check`.

**Protected files (never touched by any task below):** anything under `src/core/`, anything under `src/synth/` (including `evaluation-results.json`), `package.json`, `tsconfig*.json`, `vite.config.ts`, `eslint.config.js`. Exports from `src/core` and `src/synth` are imported read-only.

No task in this plan is marked optional (`*`); every task, including test tasks, must be implemented.

## Tasks

- [x] 1. Create the pure helper `src/opsroom/ticker.ts`
  - Export `TICKER_EMPTY_TEXT`, `TICKER_LEGEND`, `tickerLabel(period)` and `tickerLines(dataset, period)` as in the design
  - Format `F<nn> C<n> P<ppp> S<ssss> C<ccc> R<rrr>` with `padStart` (reuse `pad3` from `./simulation`); never truncate wider values
  - Derive facility and commodity numbers from roster position; filter `dataset.reports` by period; sort a copy by facility then commodity; skip Reports with unknown ids
  - Do not call `ingest`, `signalsAt` or the generator; do not mutate input
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 2.1, 2.2, 2.3, 2.4, 3.1, 3.2, 4.1_

- [x] 2. Write property tests for `tickerLines`
  - File: `src/opsroom/ticker.property.test.ts` (new)
  - [x] 2.1 Write property test for the line format
    - **Property 1: Every line matches the format**
    - **Validates: Requirements 1.1, 1.2, 1.3**
  - [x] 2.2 Write property test for one line per report at the period
    - **Property 2: One line per report at the period**
    - **Validates: Requirements 2.1, 2.3, 3.1**
  - [x] 2.3 Write property test for stable order
    - **Property 3: Stable order**
    - **Validates: Requirements 2.2, 3.2**
  - [x] 2.4 Write property test for padding round-trip
    - **Property 4: Padding round-trips the numbers**
    - **Validates: Requirements 1.1, 1.2, 1.3, 1.4**
  - [x] 2.5 Write property test for input immutability
    - **Property 5: Input is not mutated**
    - **Validates: Requirements 2.4**
  - Each test runs at least 100 iterations over small generated `Dataset` objects, including values wider than the pad

- [x] 3. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 4. Create `src/opsroom/TelexTicker.tsx`
  - Presentational component with props `{ period, lines }`
  - Render a `section.ticker` with a visible label from `tickerLabel`, the `TICKER_LEGEND` line, and either `TICKER_EMPTY_TEXT` or a focusable `div.ticker-scroll` (`tabIndex={0}`) holding one `pre.ticker-lines` with the lines joined by newlines
  - No `aria-live`, no JS timers, no duplicated copy of the lines
  - _Requirements: 1.5, 4.1, 4.2, 4.3, 5.3, 5.4, 5.5_

- [x] 5. Add ticker styling to `src/App.css`
  - Rewrite `src/App.css` whole with additive rules scoped under `.ticker`, reusing `var(--mono)`, `var(--text)`, `var(--muted)`, `var(--panel)`, `var(--border)`
  - Add a CSS-only `@keyframes` scroll on `.ticker-lines`, `:hover` and `:focus-within` rules setting `animation-play-state: paused`, and a `@media (prefers-reduced-motion: reduce)` rule setting `animation: none`
  - Visible focus ring on `.ticker-scroll`; do not alter any existing rule
  - _Requirements: 4.3, 5.1, 5.2, 5.3, 5.6_

- [x] 6. Wire the ticker into `src/App.tsx`
  - Rewrite `src/App.tsx` whole: import `Ticker` and `tickerLines`; compute `lines` with `useMemo` over `[dataset, period]`; render `<Ticker period={period} lines={lines} />` immediately after `<QuietSummary text={summary} />`
  - _Requirements: 3.1, 4.4_

- [x] 7. Write unit and CSS tests for the component and styling
  - [x] 7.1 Write unit tests for `Ticker` with `renderToStaticMarkup`
    - File: `src/opsroom/TelexTicker.test.tsx` (new)
    - Check the label text, the legend text, the empty-period message, a single copy of each line, and that the markup contains no `aria-live`
    - _Requirements: 1.5, 4.1, 4.2, 5.4, 5.5_
  - [x] 7.2 Write a CSS check for reduced motion and pausing
    - File: `src/opsroom/ticker-css.test.ts` (new)
    - Read `src/App.css` and assert a `prefers-reduced-motion: reduce` block sets `animation: none` for the ticker, and that `:hover` and `:focus-within` rules pause it
    - _Requirements: 5.1, 5.2, 5.3_

- [x] 8. Run `npm run check`; tests, build and lint must pass; then STOP
  - Run `npm run check` (runs `npm test`, `npm run build`, `npm run lint` in sequence)
  - Report the real pass/fail counts; do not mark this task done while any gate fails
  - Do not proceed to any further implementation after this task

## Notes

- No task above is marked optional; every test task must be implemented.
- Every source and test file is written WHOLE; no partial edits and no shell-based file writes.
- Protected files listed above are never modified.
- Tasks 5 and 6 edit different files but both depend on the component from task 4.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "2.2", "2.3", "2.4", "2.5", "4"] },
    { "id": 2, "tasks": ["5", "6"] },
    { "id": 3, "tasks": ["7.1", "7.2"] }
  ]
}
```
