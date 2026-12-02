# Implementation Plan: opsroom-escalation

## Overview

Convert the feature design into a series of prompts for a code-generation LLM that will implement each step with incremental progress. Make sure that each prompt builds on the previous prompts, and ends with wiring things together. There should be no hanging or orphaned code that isn't integrated into a previous step. Focus ONLY on tasks that involve writing, modifying, or testing code.

**Tool rule (applies to every task below):** Rewrite each source and test file WHOLE using the file-write tool. Never use `str_replace` or any other string-replacement edit on these files. Never write a file's contents through a shell command (no heredocs, `echo >`, `Set-Content`, etc.). The shell (PowerShell 5.1, one command per line, no `&&`) may only be used to run `npm test`, `npm run build`, `npm run lint`, or `npm run check`.

**Scope guard:** No file under `src/core`, `src/synth`, `package.json`, any `tsconfig*.json`, `vite.config.ts`, or `eslint.config.js` is modified by any task below.

## Tasks

- [x] 1. Simulation hook: history and ack accumulation
  - [x] 1.1 Extend `simulation.ts` with an internal helper that yields newly ingested simulation states
    - Add a non-exported helper (e.g. `statesThrough`) inside `src/opsroom/simulation.ts` that, given a `Simulation` and a target period, returns the ordered list of `Simulation` snapshots for each period in `(sim.ingestedThrough, clampedTarget]`, reusing the existing `byPeriod` / `ingestAll` logic already in the file. Do not change `advanceTo`'s existing exported behavior or signature.
    - Export this helper (or a thin wrapper) so `useSimulation.ts` can build one `Observation` per newly ingested period without re-deriving ingestion logic.
    - Rewrite `src/opsroom/simulation.ts` whole.
    - _Requirements: 1.1, 1.2_

  - [x] 1.2 Add `escalationHistory` and `ackList` to the simulation hook's state and reducer
    - In `src/opsroom/useSimulation.ts`, import `Observation` and `AckEvent` as types from `../core/escalation`.
    - Add `escalationHistory: ReadonlyArray<Observation>` and `ackList: ReadonlyArray<AckEvent>` to `HookState`, seeded in `init()` with one Observation for period 0 and an empty ack list.
    - Add an `acknowledge` action and reducer case that appends `{ type: 'ack', signalKey, period: state.sim.period }` to `ackList` without mutating or reordering existing entries.
    - Extend `moveTo` to append one Observation per newly ingested period (using the task 1.1 helper), without appending a duplicate entry for an already-ingested period.
    - Update the `setScenario` and `setSeed` reducer cases to reset `escalationHistory` to a single period-0 Observation and `ackList` to `[]`, alongside the existing resets of `previousSim` and `selection`.
    - Add `escalationHistory`, `ackList`, and `acknowledge` to the `UseSimulation` return type and to the object returned by `useSimulation`, with `acknowledge` built via `useCallback` like the existing `select`.
    - Rewrite `src/opsroom/useSimulation.ts` whole.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 2.1, 2.2, 2.3_

  - [x] 1.3 Write property test for history growth and no-duplicate invariant
    - **Property 1: History has one entry per ingested period, strictly increasing, no duplicates**
    - **Validates: Requirements 1.3, 1.4, 4.2**
    - Add to a new `src/opsroom/useSimulation.property.test.ts`, reusing the `actionArb` pattern from `simulation.property.test.ts`, extended with an `acknowledge` action. Minimum 100 runs.

  - [x] 1.4 Write property test for scrub-backward-then-forward prefix preservation
    - **Property 3: Scrubbing backward then forward preserves history and ack prefixes**
    - **Validates: Requirements 1.3, 4.2, 4.3**
    - Add to `src/opsroom/useSimulation.property.test.ts`. Minimum 100 runs.

  - [x] 1.5 Write property test for acknowledge append behavior
    - **Property 4: Acknowledging appends exactly one well-formed ack and preserves prior acks**
    - **Validates: Requirements 2.1, 2.2**
    - Add to `src/opsroom/useSimulation.property.test.ts`. Minimum 100 runs.

  - [x] 1.6 Write property test for reset-on-scenario/seed-change
    - **Property 5: Reset clears history and acks**
    - **Validates: Requirements 1.5, 2.3**
    - Add to `src/opsroom/useSimulation.property.test.ts`. Minimum 100 runs.

- [x] 2. Checkpoint — ensure history/ack reducer tests pass
  - Run `npm test` and confirm the new `useSimulation.property.test.ts` cases pass alongside all existing tests. Ask the user if questions arise.

- [ ] 3. Selectors: call `escalate` and resolve the selected result
  - [x] 3.1 Add `escalationView` and `selectedEscalation` to `selectors.ts`
    - In `src/opsroom/selectors.ts`, import `escalate` and the `signalKey` helper (type-only imports for `AckEvent`, `EscalationResult`, `Observation`) from `../core/escalation`, and `defaultConfig` from `../core/config`.
    - Add `escalationView(history, acks, period)` that filters both inputs to `period <= period` before calling `escalate(..., period, defaultConfig)`, as the sole call site of `escalate` under `src/opsroom`.
    - Add `selectedEscalation(view, resolved)` that returns the view entry whose `signalKey` matches the resolved signal's key (via the imported `signalKey` helper), or `null` when there is no resolved signal or no match. Import `ResolvedSelection` as a type from `./detail`.
    - Rewrite `src/opsroom/selectors.ts` whole.
    - _Requirements: 3.1, 3.2, 3.3, 3.4_

  - [x] 3.2 Write property test for scrub consistency
    - **Property 2: Scrub consistency (selector matches filtered escalate)**
    - **Validates: Requirements 3.2, 4.1**
    - Add to `src/opsroom/selectors.property.test.ts`. Minimum 100 runs.

  - [x] 3.3 Write property test for selector purity
    - **Property 6: Selector purity**
    - **Validates: Requirements 3.1, 3.2**
    - Add to `src/opsroom/selectors.property.test.ts`. Minimum 100 runs.

  - [x] 3.4 Write property test for selected-escalation matching
    - **Property 7: Selected escalation matches by signal key or is null**
    - **Validates: Requirements 3.3, 3.4**
    - Add to `src/opsroom/selectors.property.test.ts`. Minimum 100 runs.

  - [x] 3.5 Write unit tests for `selectedEscalation` null cases
    - Cover a `null` resolved selection and a resolved selection whose `signal` is `null`.
    - Add to `src/opsroom/selectors.test.ts`.
    - _Requirements: 3.4_

- [x] 4. Checkpoint — ensure selector tests pass
  - Run `npm test` and confirm the new `selectors.property.test.ts` and updated `selectors.test.ts` cases pass alongside all existing tests. Ask the user if questions arise.

- [x] 5. Detail view model
  - [x] 5.1 Add the escalation view model to `detail.ts`
    - In `src/opsroom/detail.ts`, import `EscalationResult`, `LifecycleState`, and `Level` as types from `../core/escalation`.
    - Add the `EscalationViewModel` type and `escalationViewModel(result)` function exactly as designed (`stateLabel`, `levelLabel`, `overdueLabel`, `canAcknowledge`), returning `null` for a `null` input.
    - Extend `DetailContent` with `escalation: EscalationViewModel | null` and `signalKey: string | null` (the Signal_Key of the resolved signal, or `null` when there is none).
    - Extend `detailContent(...)` to accept the `EscalationResult | null` for the resolved signal (computed by the caller via `selectedEscalation`) and populate the two new fields.
    - Remove the `{ label: 'Escalation', value: 'not built yet' }` row from `stockFacts`.
    - Rewrite `src/opsroom/detail.ts` whole.
    - _Requirements: 3.3, 3.4, 5.1, 5.2, 5.3, 5.4, 6.1, 6.3, 6.4_

  - [x] 5.2 Write unit tests for `escalationViewModel`
    - Cover each `(state, level, overdue)` combination that can arise from `escalate`'s contract (open/level0/false, open/level1/true, acknowledged/level0/false, acknowledged/level1/true, resolved/level0/false, resolved/level1/false), asserting `stateLabel`, `levelLabel`, `overdueLabel`, and `canAcknowledge`.
    - Cover the `null` input case.
    - Add to `src/opsroom/detail-escalation.test.ts`.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 6.1, 6.3_

- [x] 6. Checkpoint — ensure detail view-model tests pass
  - Run `npm test` and confirm the new `detail-escalation.test.ts` cases pass alongside all existing tests. Ask the user if questions arise.

- [x] 7. Detail panel rendering and styling
  - [x] 7.1 Render escalation state and the Acknowledge button in `DetailPanel.tsx`
    - Add `onAcknowledge: (signalKey: string) => void` to `DetailPanelProps`.
    - When `content.escalation !== null`, render the state label, the level label, and (when `overdueLabel !== null`) the overdue label as visible text, plus a native `button` with `type="button"`, class `ack-button`, `disabled={!content.escalation.canAcknowledge}`, label `"Acknowledge"` when enabled and `content.escalation.stateLabel` when disabled, calling `onAcknowledge(content.signalKey)` on click (guard against `content.signalKey === null`, which should not occur when `escalation !== null`, by not rendering the button in that defensive case).
    - Do not render the escalation section or the button when `content.escalation === null`.
    - Rewrite `src/opsroom/DetailPanel.tsx` whole.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 6.1, 6.2, 6.3, 6.4, 6.5_

  - [x] 7.2 Add CSS for the Acknowledge button and overdue label
    - In `src/App.css`, add a `.ack-button` rule matching the existing `.hw`/`.toggle` button pattern (`min-height: 44px`, `min-width: 44px`, visible border, CRT monospace font, disabled-state styling) and a `.ack-button:focus-visible` rule matching the existing `.hex:focus-visible` pattern (`outline: 2px dashed var(--calm); outline-offset: 3px;`).
    - Add a `.detail-overdue` rule using bold weight plus the existing `--action` color variable, so the word "Overdue" is never the only cue.
    - Rewrite `src/App.css` whole.
    - _Requirements: 5.3, 6.5_

- [x] 8. Wire-up and final checkpoint
  - [x] 8.1 Wire `App.tsx` to pass escalation data and the acknowledge callback
    - Import `escalationView` and `selectedEscalation` from `./opsroom/selectors`.
    - Compute `escalationView(sim.escalationHistory, sim.ackList, period)` and pass the result of `selectedEscalation(view, resolved)` into `detailContent(...)`.
    - Pass `sim.acknowledge` to `DetailPanel` as `onAcknowledge`.
    - Confirm the existing synthetic-data disclosure text and any "inspired by" wording elsewhere in the rendered tree are left unchanged.
    - Rewrite `src/App.tsx` whole.
    - _Requirements: 3.3, 6.2, 7.1, 7.2, 7.3_

  - [x] 8.2 Final checkpoint — run `npm run check`
    - Run `npm run check` (runs `npm test`, then `npm run build`, then `npm run lint`). All three must pass. Report the real counts.
    - STOP after this task. Do not proceed further.
    - _Requirements: All_

## Notes

- No task is optional. All property and unit test sub-tasks are required, with ≥ 100 runs per property. If a property fails, report the shrunk counterexample and seed, and do not narrow generators or assertions.
- Checkpoints ensure incremental validation before moving to the next layer (hook → selectors → view model → component → CSS → wiring → final check).
- Property tests validate the seven correctness properties in `design.md`; unit tests cover the finite, enumerable view-model and null-case behavior that property tests are not suited for.
- No file under `src/core` or `src/synth` is touched by any task.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3", "1.4", "1.5", "1.6", "3.1"] },
    { "id": 3, "tasks": ["2", "3.2", "3.3", "3.4", "3.5", "5.1"] },
    { "id": 4, "tasks": ["4", "5.2", "7.1", "7.2"] },
    { "id": 5, "tasks": ["6", "8.1"] },
    { "id": 6, "tasks": ["8.2"] }
  ]
}
```
