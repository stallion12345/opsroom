# Implementation Plan: opsroom-readme

## Overview

Convert the feature design into a series of prompts for a code-generation LLM that will implement each step with incremental progress. Make sure that each prompt builds on the previous prompts, and ends with wiring things together. There should be no hanging or orphaned code that isn't integrated into a previous step. Focus ONLY on tasks that involve writing, modifying, or testing code.

Language: Markdown. This plan writes documentation only and no source code.

**File rewrite rule (applies to every task below):** every file created or modified in this plan MUST be written WHOLE using the file-write tool (full file content), never via string replacement and never via shell redirection. The shell may only be used to run `npm test`, `npm run build`, `npm run lint`, or `npm run check`.

**Protected files (never touched by any task below):** anything under `src/`, anything under `src/core/`, anything under `src/synth/` (including `evaluation-results.json`), `package.json`, `tsconfig*.json`, `vite.config.ts`, `eslint.config.js`. The only file this plan changes is `README.md`.

No task in this plan is marked optional (`*`); every task must be implemented.

## Tasks

- [x] 1. Write README.md
  - Rewrite `README.md` whole (it currently holds only the line "OPSROOM") using only the Verified Facts in `design.md`
  - Sections in order: title with "Synthetic data. Not clinical advice." near the top, what Opsroom is, running it, synthetic data, evaluation (v1 table, v2 table, verbatim disclosure, what the numbers support), how Kiro was used, inspiration, pre-existing work
  - Copy every number from the design tables; invent no numbers or claims
  - No emoji, no marketing language, no superlatives, no licence claim, no beats/outperforms/quieter claim, no vibe coding comparison, no on-save hook, no list of specific copied files
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 2.1, 2.2, 2.3, 2.4, 3.1, 3.2, 3.3, 4.1, 4.2, 4.3_

- [x] 2. Run `npm run check`; tests, build and lint must pass; then STOP
  - Run `npm run check` (runs `npm test`, `npm run build`, `npm run lint` in sequence)
  - Report the real pass/fail counts; do not mark this task done while any gate fails
  - Do not proceed to any further implementation after this task

## Notes

- No task above is marked optional.
- `README.md` is written WHOLE; no partial edits and no shell-based file writes.
- Protected files listed above are never modified.
- Task 2 depends on task 1.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2"] }
  ]
}
```
