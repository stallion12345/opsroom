# Implementation Plan: Escalation

## Overview

Implement Escalation as one new pure TypeScript module, `src/core/escalation.ts`, in three top-level tasks: types and `signalKey`, the `escalate` pipeline (design steps 1 to 10), and the acknowledgement-focused properties. Every property in design.md (Properties 1 to 11) is a required sub-task with its own test file. The only optional sub-task is the plain unit test file. Each top-level task ends with a verify sub-task that runs `npm run check`.

Constraints for every task:

- The only new files are `src/core/escalation.ts` and its test files (`src/core/escalation-<name>.property.test.ts` and `src/core/escalation.test.ts`).
- No other `src/core` file changes. `types.ts`, `config.ts`, `filter.ts`, `signals.ts`, `index.ts` and the existing tests stay as they are.
- No changes under `src/opsroom` or `src/synth`, and none to `package.json`, `tsconfig*`, `vite.config.ts` or `eslint.config.js`. No new dependencies.
- `escalate` never calls `validateConfig` or `buildConfig`. It re-checks `escalateAfterPeriods` and `ackGracePeriods` inline and returns `[]` on failure.
- Imports in `escalation.ts` are limited to `import type { Config, Signal } from './types'` and `import { defaultConfig } from './config'`.
- Conventions: strict TypeScript, no `any`, no semicolons, single quotes, 2-space indent, `import type` for types, explicit `describe`, `it`, `expect` imports from vitest, and no `Date`, timers or `Math.random`.
- Run one command at a time in PowerShell 5.1. `&&` is invalid there.
- Generators reuse `configArb` from `src/core/arbitraries.ts`. Property 7 additionally restricts to `ackGracePeriods >= escalateAfterPeriods`. Observations and raw acks use small local arbitraries (3 to 4 recurring keys, and `unknown` ack values that include malformed ones).
- Every property test runs at least 100 runs (`numRuns: 100` or more), carries the tag `Feature: escalation, Property N: title`, and asserts only invariants and ordering relations.
- Never weaken a property or narrow its generators. If fast-check shrinks to a counterexample, stop and report the counterexample and seed.
- The amendments to R9.8 and R10.7 are applied in requirements.md. The implementation and tests follow the amended wording.

## Tasks

- [x] 1. Types and `signalKey`
  - [x] 1.1 Create `src/core/escalation.ts` with exported types and `signalKey`
    - Export `Observation`, `AckEvent`, `LifecycleState`, `Level`, `EscalationResult` as declared in design.md
    - Export `signalKey` returning `JSON.stringify([facilityId, commodityId, kind])`
    - Use only the two permitted imports
    - _Requirements: 2.1, 2.2, 2.3, 9.8_

  - [x] 1.2 Write property test for `signalKey` in `src/core/escalation-signal-key.property.test.ts`
    - **Property 1: Signal_Key is an injective function of facilityId, commodityId, and kind**
    - Tag: `Feature: escalation, Property 1: Signal_Key is an injective function of facilityId, commodityId, and kind`
    - Generate ids from strings that include comma, quote, bracket, backslash, colon, pipe, whitespace and the empty string
    - **Validates: Requirements 2.1, 2.2, 2.3**

  - [x] 1.3 Verify the task
    - Run `npm run check` and confirm test, build and lint pass
    - _Requirements: 2.1, 2.2, 2.3_

- [x] 2. Implement the `escalate` pipeline
  - [x] 2.1 Add `escalate` validation, History cleaning and episode building (design steps 1 to 4)
    - Return `[]` when `currentPeriod` is not a safe integer `>= 0`, or when `escalateAfterPeriods` or `ackGracePeriods` is not an integer `>= 0`
    - Drop Observations with an invalid `period` or a `period` above `currentPeriod`, then drop every Observation whose `period` is shared, then sort ascending by `period`
    - Collapse each Observation to a set of Signal_Keys
    - Walk the kept Observations once to find the latest Episode per key (`openedPeriod`, `endPeriod`, `lastPresentPeriod`), tolerating gaps in sampled periods
    - Export `escalate` with `config` defaulting to `defaultConfig`, and return results sorted ascending by `signalKey` in UTF-16 code-unit order
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 8.1, 8.2, 8.3, 8.5, 9.5, 9.6, 9.7_

  - [x] 2.2 Add acknowledgement filtering, state, level, overdue and result building (design steps 5 to 10)
    - Accept `acks` as `ReadonlyArray<unknown>` and filter with an inline type guard, then drop acks that match no Episode, precede `openedPeriod`, are at or after `endPeriod`, or exceed `currentPeriod`
    - Keep the smallest valid ack `period` per Episode as `ackPeriod`
    - Set `state`: `resolved` when `endPeriod !== null`, else `acknowledged` when `ackPeriod !== null`, else `open`
    - Evaluate the level once at `E` (`currentPeriod`, or `lastPresentPeriod` when resolved), using the open rule or the ack rule from design step 8
    - Add a short code comment justifying the single evaluation: the level at any earlier period `p <= E` is never higher than at `E`, so no running maximum is needed
    - Set `overdue` to `false` when resolved, otherwise `level === 1`
    - Build one `EscalationResult` per key with `facilityId`, `commodityId`, `kind` read from a Signal carrying that key
    - Do not call `validateConfig` or `buildConfig`
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 5.1, 5.2, 5.3, 5.4, 6.1, 6.2, 6.3, 6.4, 6.5, 7.1, 7.2, 7.3, 7.4, 7.5, 8.4, 9.8_

  - [x] 2.3 Write property test for one result per key in `src/core/escalation-one-per-key.property.test.ts`
    - **Property 2: Exactly one result per key, describing only the latest episode**
    - Tag: `Feature: escalation, Property 2: Exactly one result per key, describing only the latest episode`
    - **Validates: Requirements 1.5**

  - [x] 2.4 Write property test for level range and termination in `src/core/escalation-level-range.property.test.ts`
    - **Property 3: Level is always 0 or 1, and eventually resolved-or-overdue**
    - Tag: `Feature: escalation, Property 3: Level is always 0 or 1, and eventually resolved-or-overdue`
    - Use `configArb` for the Config
    - **Validates: Requirements 7.4, 10.3, 10.4**

  - [x] 2.5 Write property test for determinism and non-mutation in `src/core/escalation-determinism.property.test.ts`
    - **Property 4: Determinism and non-mutation**
    - Tag: `Feature: escalation, Property 4: Determinism and non-mutation`
    - Compare against a deep copy snapshot of History, acks and Config, and check the output shares no references with the inputs
    - **Validates: Requirements 9.1, 9.2, 9.3, 10.5**

  - [x] 2.6 Write property test for resolved keys in `src/core/escalation-resolved.property.test.ts`
    - **Property 8: A key absent from the latest kept Observation is resolved and not overdue**
    - Tag: `Feature: escalation, Property 8: A key absent from the latest kept Observation is resolved and not overdue`
    - **Validates: Requirements 3.3, 7.3, 10.8**

  - [x] 2.7 Write property test for duplicate periods in `src/core/escalation-duplicate-period.property.test.ts`
    - **Property 10: Duplicate periods are removed, not merely re-ordered**
    - Tag: `Feature: escalation, Property 10: Duplicate periods are removed, not merely re-ordered`
    - **Validates: Requirements 1.8, 10.13**

  - [x] 2.8 Write property test for output order in `src/core/escalation-order.property.test.ts`
    - **Property 11: Output is sorted ascending by Signal_Key**
    - Tag: `Feature: escalation, Property 11: Output is sorted ascending by Signal_Key`
    - **Validates: Requirements 8.5**

  - [x] 2.9 Verify the task
    - Run `npm run check` and confirm test, build and lint pass
    - _Requirements: 1.1, 1.8, 3.3, 7.4, 8.5, 9.1, 10.2_

- [x] 3. Acknowledgement properties
  - [x] 3.1 Write property test for disqualified acks in `src/core/escalation-disqualified-ack.property.test.ts`
    - **Property 5: Disqualified acks never change the result**
    - Tag: `Feature: escalation, Property 5: Disqualified acks never change the result`
    - Add one ack with an unknown key, a `period` before opening, at or after the end, or after `currentPeriod`, and expect deeply equal output
    - **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 10.6**

  - [x] 3.2 Write property test for permutation invariance in `src/core/escalation-permutation.property.test.ts`
    - **Property 6: Permutation invariance**
    - Tag: `Feature: escalation, Property 6: Permutation invariance`
    - Permute both the History and the ack list, including Histories with shared periods
    - **Validates: Requirements 1.1, 9.4, 10.10**

  - [x] 3.3 Write property test for acknowledging in `src/core/escalation-ack-monotone.property.test.ts`
    - **Property 7: Acknowledging never lowers an already-reached level or raises one earlier**
    - Tag: `Feature: escalation, Property 7: Acknowledging never lowers an already-reached level or raises one earlier`
    - Follow the amended R10.7 and design Property 7 with both clauses
    - Clause 1: the level with one added valid ack at `a`, read at Current_Period C, is `>=` the level of the same Episode without the ack, read at `m`, where `m = a` when the Episode is unresolved at C and `m = min(a, lastPresentPeriod)` when it is resolved at C
    - Clause 2: restrict the Config generator to `ackGracePeriods >= escalateAfterPeriods`, allow any base ack list, and assert that a level of 1 with the added ack implies `E - Opened_Period > escalateAfterPeriods`, where `E` is C if unresolved and `lastPresentPeriod` if resolved
    - **Validates: Requirements 10.7**

  - [x] 3.4 Write property test for level monotonicity in `src/core/escalation-level-monotone.property.test.ts`
    - **Property 9: Level is non-decreasing in Current_Period for an unresolved Episode**
    - Tag: `Feature: escalation, Property 9: Level is non-decreasing in Current_Period for an unresolved Episode`
    - Use a History whose latest Observation is at or before `N`, so the key stays unresolved at both `N` and `N + 1`
    - **Validates: Requirements 10.9**

  - [ ]* 3.5 Write unit tests in `src/core/escalation.test.ts`
    - Worked timeline: open at 0, escalates at `escalateAfterPeriods + 1`, acknowledged in time stays at 0, acknowledged after the open deadline is level 1 (R6.2)
    - One gap-tolerant Episode example (R1.3)
    - One input-cleaning example (R1.7, R1.8)
    - One `signalKey` example with special characters
    - Invalid-input cases returning `[]` (R8.1 to R8.4)
    - If run on its own, finish with `npm run check`
    - _Requirements: 1.3, 1.7, 1.8, 2.3, 5.1, 6.2, 8.1, 8.2, 8.3, 8.4_

  - [x] 3.6 Verify the task
    - Run `npm run check` and confirm test, build and lint pass
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 9.4, 10.6, 10.7, 10.9, 10.10_

## Notes

- Tasks marked with `*` are optional. Only the plain unit tests (3.5) are optional. All eleven property tests are required.
- The amendments to R9.8 (design Open Question 1) and R10.7 (Open Questions 2 and 11) are applied in requirements.md. The tasks follow the amended wording.
- Property 7 follows the amended R10.7, with the two clauses explained in design Open Questions 2 and 11.
- Run commands one at a time in PowerShell 5.1.
- This plan stops at task creation. No task has been run.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3"] },
    { "id": 3, "tasks": ["2.1"] },
    { "id": 4, "tasks": ["2.2"] },
    { "id": 5, "tasks": ["2.3", "2.4", "2.5", "2.6", "2.7", "2.8"] },
    { "id": 6, "tasks": ["2.9"] },
    { "id": 7, "tasks": ["3.1", "3.2", "3.3", "3.4"] },
    { "id": 8, "tasks": ["3.5", "3.6"] }
  ]
}
```
