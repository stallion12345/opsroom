# Implementation Plan: Opsroom Theme

## Overview

Three steps: theme tokens and base styles, component framing and labels, then a final check with a file audit. Language is TypeScript with CSS. Styling only: change only `src/App.css`, `src/index.css`, and markup, class names and visible label text in `src/App.tsx` and in `Header.tsx`, `SignalQueue.tsx`, `FacilityGrid.tsx`, `DetailPanel.tsx`, `ConsumptionChart.tsx`, `QuietSummary.tsx`, `EvaluationPanel.tsx` and `Announcer.tsx` under `src/opsroom/`. Do not change prop types, hooks, selectors, tests, `src/core`, `src/synth`, `scripts`, `package.json` or configs. Tool rule for every sub-task: write files with whole-file writes (fs_write or create) only, never str_replace or any string replacement, and never write files through the shell. `npm run check` currently reports 7 known failures from the paused synth task 13.2. They are unrelated to this spec: report them and do not fix them. Any other failure must be fixed.

## Tasks

- [x] 1. Theme tokens and base styles
  - [x] 1.1 Rewrite `src/index.css` with the CRT theme tokens
    - Define the tokens and values listed in design.md (background, panel, border, control, text, muted, action, advisory, calm, and the Naive_Card tokens); system monospace stack only; keep the 44 px minimum sizes, the visible focus ring and the reduced-motion rule; no gradient, no external font
    - Tool rule: whole-file write only, no str_replace or string replacement, no shell file writes
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 2.1, 2.2, 2.5, 2.6, 3.1, 3.2_

  - [x] 1.2 Rewrite `src/App.css` with the CRT component styles
    - Restyle header, hexes, panels, Detail_Panel, chart, Quiet_Summary and layout with the tokens; add styles for the teletype log cards, the Play_Toggle track and knob, the hardware select and Step button, and the two evaluation cards (side by side, one column under 720 px); calm green status when no signal is active; static treatment under `prefers-reduced-motion: reduce`; keep every existing class that markup still uses
    - Tool rule: whole-file write only, no str_replace or string replacement, no shell file writes
    - _Requirements: 1.6, 2.2, 2.3, 2.4, 2.5, 3.1, 3.2, 5.1, 6.1, 6.4, 7.8_

  - [x] 1.3 Verify the task
    - Run `npm run check`; confirm only the 7 known failures from synth task 13.2 remain and report them without fixing them
    - _Requirements: 8.5, 8.6, 8.7_

- [x] 2. Component framing and labels
  - [x] 2.1 Update `src/opsroom/Header.tsx`
    - Add the visible text "Inspired by Project Cybersyn", keep the Synthetic_Label always visible, and render the Play_Toggle with a track span and a knob span (aria-hidden) beside the visible Play or Pause text; keep the native `button`, `aria-pressed`, `disabled` logic, handlers and props unchanged; add hardware classes to Step and the selects
    - Tool rule: whole-file write only, no str_replace or string replacement, no shell file writes
    - _Requirements: 3.4, 4.1, 4.2, 4.3, 6.1, 6.2, 6.3, 6.4, 6.5_

  - [x] 2.2 Update `src/opsroom/SignalQueue.tsx`
    - Change class names and wrapper markup so each card reads as a teletype log block; keep the same fields in the same order, the shape, the kind and tier text labels, the `button` with `aria-pressed`, the `cards` order and the `emptyText` in the log frame
    - Tool rule: whole-file write only, no str_replace or string replacement, no shell file writes
    - _Requirements: 2.3, 5.1, 5.2, 5.3, 5.4, 5.5_

  - [x] 2.3 Update `src/opsroom/EvaluationPanel.tsx`
    - Render two cards from the same `rows` prop: the Opsroom_Card in CRT style and the Naive_Card titled "Naive threshold dashboard" in the modern neutral style, with one row per Metric_Row in order; keep `seedsText` and `statement` visible, and show `missingText` with them inside the frame when it is not null; keep the props type unchanged
    - Tool rule: whole-file write only, no str_replace or string replacement, no shell file writes
    - _Requirements: 4.2, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 8.3, 8.4_

  - [x] 2.4 Update frame classes and labels in `src/App.tsx` and the remaining components
    - In `App.tsx`, `FacilityGrid.tsx`, `DetailPanel.tsx`, `ConsumptionChart.tsx`, `QuietSummary.tsx` and `Announcer.tsx`, change only class names, wrapper markup and visible labels needed by the new styles; no logic, prop or import changes beyond what the markup needs; no year, city or historical claim in any label; no emoji
    - Tool rule: whole-file write only, no str_replace or string replacement, no shell file writes
    - _Requirements: 2.4, 3.4, 4.2, 8.1, 8.3, 8.4_

  - [x] 2.5 Verify the task
    - Run `npm run check`; confirm only the 7 known failures from synth task 13.2 remain and report them without fixing them
    - _Requirements: 8.5, 8.6, 8.7_

- [x] 3. Final check and audit
  - [x] 3.1 Audit changed files and forbidden content
    - Run `git status` and `git diff --stat` and confirm only Allowed_Files changed; search changed files for "1973", "Santiago", "gradient", `@import`, `blink` and `flicker`; compare final CSS colour values with the contrast table in design.md and fix any mismatch
    - Tool rule: any fix is a whole-file write only, no str_replace or string replacement, no shell file writes
    - _Requirements: 1.5, 2.1, 3.2, 3.3, 4.2, 8.1, 8.2_

  - [x] 3.2 Final verification
    - Run `npm run check`; confirm only the 7 known failures from synth task 13.2 remain, and report them in the final message without fixing them
    - _Requirements: 8.5, 8.6, 8.7_

## Notes

- There are no optional tasks. The repository has no DOM test environment and the change adds no logic, so no new tests are written.
- The 7 known `npm run check` failures come from the paused synth task 13.2 and are out of scope.
- Because only whole-file writes are allowed, read each file in full before rewriting it and keep unchanged parts byte for byte.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3"] },
    { "id": 3, "tasks": ["2.1", "2.2", "2.3", "2.4"] },
    { "id": 4, "tasks": ["2.5"] },
    { "id": 5, "tasks": ["3.1"] },
    { "id": 6, "tasks": ["3.2"] }
  ]
}
```
