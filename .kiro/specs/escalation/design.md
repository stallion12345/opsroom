# Design Document

## Overview

Escalation is one new pure module, `src/core/escalation.ts`. It takes the History of Cyberstride Signal snapshots (one Observation per period the caller chose to sample), a list of acknowledgement events, a Current_Period, and a Config, and returns one `EscalationResult` per Signal_Key that has appeared in the evaluated History: its lifecycle state, its escalation level, and whether it is overdue. It holds no state of its own and calls nothing in Cyberstride; the caller builds the History by calling `signalsAt` itself. No code is written in this spec stage.

## Architecture

```mermaid
flowchart LR
    CALLER["caller: signalsAt(state, p) per period"] --> HIST[History: Observation[]]
    HIST --> CLEAN["clean: drop invalid/duplicate periods, filter <= current, sort"]
    CLEAN --> EP["episodes: latest Episode per Signal_Key"]
    ACKS[AckEvent list] --> VA["validAck: earliest Valid_Ack per Episode"]
    EP --> VA
    VA --> LVL["level at evaluation period (open/ack/resolved rules)"]
    LVL --> RES["EscalationResult per key"]
    RES --> SORT["sort ascending by signalKey"]
    SORT --> OUT[EscalationResult list]
```

`escalate` is the only exported entry point beyond `signalKey`. It is a straight pipeline with no mutation and no recursion into Cyberstride beyond the `Signal` type.

## Components and Interfaces

```ts
// src/core/escalation.ts
import type { Config, Signal } from './types'
import { defaultConfig } from './config'

export type Observation = {
  readonly period: number
  readonly signals: ReadonlyArray<Signal>
}

export type AckEvent = {
  readonly type: 'ack'
  readonly signalKey: string
  readonly period: number
}

export type LifecycleState = 'open' | 'acknowledged' | 'resolved'
export type Level = 0 | 1

export type EscalationResult = {
  readonly signalKey: string
  readonly facilityId: string
  readonly commodityId: string
  readonly kind: Signal['kind']
  readonly state: LifecycleState
  readonly level: Level
  readonly overdue: boolean
  readonly openedPeriod: number
  readonly ackPeriod: number | null
}

export const signalKey: (signal: Signal) => string

export const escalate: (
  history: ReadonlyArray<Observation>,
  acks: ReadonlyArray<unknown>,
  currentPeriod: number,
  config?: Config,
) => ReadonlyArray<EscalationResult>
```

- `signalKey` returns `JSON.stringify([signal.facilityId, signal.commodityId, signal.kind])` (R2.1). Equality and distinctness follow from `JSON.stringify` on an array of strings: it escapes quotes, backslashes, and control characters, so two distinct triples of strings never produce the same output (R2.2, R2.3).
- `acks` is typed `ReadonlyArray<unknown>` and filtered with a type guard, because R4.5 requires silently ignoring entries that are not `{ type: 'ack', signalKey: string, period: integer >= 0 }` (Open Question 9).
- `config` defaults to `defaultConfig`, imported as a value from `./config`, matching how `index.ts` defaults `signalsAt`'s `config` parameter.

### Internal steps (not exported)

1. **Validate scalars.** If `currentPeriod` is not `Number.isSafeInteger` and `>= 0` (Open Question 10), or `config.escalateAfterPeriods` / `config.ackGracePeriods` is not an integer `>= 0`, return `[]` immediately (R8.1, R8.2).
2. **Clean the History.** Keep Observations whose `period` is a safe integer `>= 0` and `<= currentPeriod` (R1.7). Among the survivors, drop every `period` value that occurs more than once, keeping none of the copies (R1.8). Sort what remains ascending by `period`. This sort is stable on `period` alone, which with the drop-all-duplicates step means no two kept Observations ever share a `period`, so stability has nothing left to break ties on (Open Question 5).
3. **Collapse each Observation's Signals to a set of keys** via `signalKey`, so repeats inside one Observation count once (R1.6).
4. **Walk the cleaned, sorted Observations once** to find every Episode per Signal_Key: a key starts an Episode when it is present and was absent from (or is not in) the previous kept Observation (R1.2); it continues an Episode across any gap in sampled periods, since "consecutive" means consecutive *kept Observations*, not consecutive integers (R1.3, Decision 3); it ends when the key is absent from a kept Observation that follows one where it was present (R1.4). Only the Episode with the greatest `openedPeriod` per key is kept (R1.5). Each Episode records `openedPeriod`, `endPeriod` (the `period` of the first kept Observation after it where the key is absent, or `null` if the key is still present in the last kept Observation), and `lastPresentPeriod` (the `period` of the latest kept Observation containing the key).
5. **Filter and validate Ack_Events.** Keep only values matching the `AckEvent` shape with an integer `period >= 0` (R4.5). For each, find the Episode whose `signalKey` matches; drop the ack if there is no such Episode (R4.1), if `ack.period < openedPeriod` (R4.2), if `endPeriod !== null && ack.period >= endPeriod` (R4.3), or if `ack.period > currentPeriod` (R4.4). Group survivors by Episode and keep only the smallest `period` (R3.5, R4.6); that is the Episode's `ackPeriod`, or `null` if none survive.
6. **Determine `state`.** `resolved` when `endPeriod !== null` (R3.3); otherwise `acknowledged` when `ackPeriod !== null` (R3.2); otherwise `open` (R3.1).
7. **Determine the evaluation period `E`** used for the level rules: `currentPeriod` when `state !== 'resolved'`, else `lastPresentPeriod` (R7.5). Acks are already filtered to `period <= currentPeriod`, but for a resolved Episode an ack may fall after `lastPresentPeriod` and before `endPeriod` (Open Question 3), so it can exceed `E`; step 8 handles that with its `ackPeriod > E` check.
8. **Determine `level`** by evaluating the rule once, at `E`:
   - If `state` reached `open` at `E` (no ack counts by `E`, i.e. `ackPeriod === null || ackPeriod > E`): level is 1 when `E - openedPeriod > config.escalateAfterPeriods`, else 0 (R5.1, R5.2, R5.4).
   - If acknowledged by `E` (`ackPeriod !== null && ackPeriod <= E`): level is 1 when `E - ackPeriod > config.ackGracePeriods` **or** `ackPeriod - openedPeriod > config.escalateAfterPeriods`, else 0 (R6.1, R6.2, R6.3).
   - No running maximum is computed (R5.3, R6.4, R6.5). Justification for a code comment: the level at any earlier period `p <= E` is never higher than the level at `E`. Open rule at `p`: both open-rule conditions grow with `p`. If the open rule gives 1 at some `p < ackPeriod`, then `ackPeriod - openedPeriod > escalateAfterPeriods`, so the ack rule gives 1 at `E`. The ack rule's two conditions are likewise non-decreasing in the evaluation period. Evaluating once at `E` therefore equals the running maximum.
9. **Determine `overdue`.** `false` when `state === 'resolved'` (R7.3); otherwise `true` exactly when `level === 1` (R7.1, R7.2).
10. **Build one `EscalationResult` per remaining key** (`facilityId`, `commodityId`, `kind` read from any Signal carrying that key) and sort ascending by `signalKey` in UTF-16 code-unit order (R8.5).

No step uses a numeric literal as a threshold; the only literals are `0` and `1` used for level values and array/string bounds checks, which are not tunables (R9.6).

## Data Models

`Observation`, `AckEvent`, `LifecycleState`, `Level`, `EscalationResult` as declared above. No change to any type in `src/core/types.ts`, `config.ts`, `filter.ts`, `signals.ts`, or `index.ts`. `Config.escalateAfterPeriods` and `Config.ackGracePeriods` are read, never written.

An internal (unexported) `Episode` shape carries `signalKey`, `facilityId`, `commodityId`, `kind`, `openedPeriod`, `endPeriod: number | null`, `lastPresentPeriod`, and `ackPeriod: number | null`, used only inside step 4 through 9.

## Error Handling

- `escalate` never throws. Every malformed input described by R8.1–R8.4 and R4.5 is handled by filtering it out or returning `[]`, not by raising an exception.
- Escalation does **not** call `validateConfig`, even though it is already imported by the sibling Cyberstride module, because `validateConfig` throws on an invalid field and R8.2 requires `escalate` to return `[]` instead. Escalation re-checks only the two fields it reads (`escalateAfterPeriods`, `ackGracePeriods`) with the same "integer >= 0" rule, inline, and returns `[]` on failure.
- An empty History or an empty Ack_Event list is not an error; both are handled by the same cleaning and filtering steps as any other list, falling through to `[]` naturally when the History is empty (R8.3, R8.4).
- A malformed Ack_Event (not an object, wrong `type`, non-string `signalKey`, or non-integer `period`) is dropped during ack filtering (step 5), the same code path as an ack with a bad `signalKey`.

## Open Questions

1. **R9.8 and the real module boundaries. Resolved.** The original R9.8 said Escalation imports from Cyberstride "only through `import type { Signal }`." The real `Signal` and `Config` types both live in `types.ts`, and `defaultConfig` is a value export of `config.ts`. Resolution: R9.8 now allows `import type { Config, Signal } from './types'` and `import { defaultConfig } from './config'`, and forbids imports from `filter.ts`, `signals.ts`, `index.ts`, or any other Cyberstride module, because the two permitted files hold Cyberstride's data shapes and defaults, not its behavior. The amendment is applied in requirements.md (R9.8, Decision 11, Config glossary entry).
2. **R10.7 (no-lower, no-earlier-raise under adding an ack) is false for some valid configs. Resolved.** With `escalateAfterPeriods = 2` and `ackGracePeriods = 0`, an ack at `openedPeriod` raises the level at `openedPeriod + 1` (R6.1), earlier than the `open` rule would at `openedPeriod + 3` (R5.1). Resolution: the second clause of R10.7 and Property 7 is restricted to configs where `ackGracePeriods >= escalateAfterPeriods`, which holds for the defaults (4 and 2) and is the common case; the restriction is documented in the property and the test generator. The alternative, redefining R6.1's deadline as `max(ackGracePeriods, escalateAfterPeriods - (ackPeriod - openedPeriod))`, would change R6 as written and was not adopted. The amendment is applied in requirements.md (R10.7, Decision 14).
3. **Ack validity across a History gap.** Between two present Observations of the same Episode there may be sampled periods missing from the History (R1.3). Recommended: an ack is valid when `openedPeriod <= ack.period < endPeriod` (or no upper bound when `endPeriod` is `null`) and `ack.period <= currentPeriod`, exactly as written in step 5 above; a period absent from the History is not itself a basis for rejecting an ack, since R1.3 says a missing period never ends the Episode.
4. **Level shown for a resolved Episode (R7.5).** Recommended: evaluate the level rules at `E = lastPresentPeriod` using only acks with `period <= E`, as in step 7 and 8. This reproduces "the level it had in its last active Observation" without a second stored timeline.
5. **R1.8 duplicate-period removal versus permutation invariance (R9.4).** Consistent once every duplicate-period Observation is dropped before sorting; the remaining sort key (`period`) is then unique, so stability is moot. No open issue; confirmed by Property 10 and Property 11 below.
6. **Output has no `tier` or `periodsOfStock`.** A future UI joins Escalation results to Signals by calling `signalKey(signal)` itself and matching strings; Escalation does not need to carry those fields to make that join possible. Recommended: leave `EscalationResult` as specified; no change needed now.
7. **History-building cost.** Calling `signalsAt` once per period costs about 4 ms on the default grid, so building a 90-period History costs roughly 360 ms. Recommended: out of scope for this spec; note it for a future UI-wiring spec, where an incrementally-extended History (one new Observation per period advance, not a full rebuild) would avoid the cost.
8. **UI wiring** (showing escalation state in the Facility_Grid or Detail_Panel, an Acknowledge button). Out of scope by requirements.md's "Out of scope" note. Recommended: a later, small spec once this one is implemented.
9. **`acks` parameter type.** R4.5 requires tolerating values that are not well-formed Ack_Events. Recommended: `ReadonlyArray<unknown>` with an inline type guard, rather than `ReadonlyArray<AckEvent>`, so the compiler does not mask the runtime tolerance the requirement actually asks for.
10. **Current_Period safety bound.** `signalsAt` treats a period above `Number.MAX_SAFE_INTEGER` as invalid. Recommended: `escalate` uses the same `Number.isSafeInteger(currentPeriod) && currentPeriod >= 0` check, for consistency with the sibling module and so Property 3's "termination" check cannot be defeated by an unsafe integer.

11. **R10.7 is false even for the defaults. Resolved.** Take `openedPeriod = 0`, `escalateAfterPeriods = 2`, `ackGracePeriods = 4`, Current_Period 3. Without an ack the open rule gives level 1 (3 - 0 > 2). With a valid ack at period 2, `2 - 0` is not > 2 and `3 - 2` is not > 4, so R6.3 gives level 0. Acknowledging in time lowering the level is intended (R6.3), but it contradicts the first clause of the original R10.7 ("no level is lower than without it"). Resolution: the first clause is restated as R6.4/R6.5 intend. For any added valid ack at period `a`, the level at Current_Period with the ack is `>=` the level of the same Episode without the ack evaluated at a matching point in the Episode's life (see the corrections below). The second clause is kept, restricted to `ackGracePeriods >= escalateAfterPeriods` per Open Question 2. The amendment is applied in requirements.md (R10.7, Decision 14), and Property 7 below is identical to it.

**Correction.** The restatement above compared readings at different points in the Episode's life. Counterexample (seed -955357063): History `[{0, [k]}, {2, []}]`, `escalateAfterPeriods = 0`, `ackGracePeriods = 0`, C = 2, ack at 1. With the ack, the Episode is resolved and frozen at `lastPresentPeriod` 0 (R7.5), so its level is 0. Without the ack, read at period 1, it is open at level 1, although the ack lowered nothing (without the ack at C = 2 the level is also 0). The corrected baseline is read at `m`, where `m = a` if the Episode is unresolved at C and `m = min(a, lastPresentPeriod)` if it is resolved at C, so both sides are read at the same point in the Episode's life. Justification: if `a <= lastPresentPeriod` or the Episode is open, then `m = a`, and if the open rule gives 1 at `a` then `a - openedPeriod > escalateAfterPeriods`, so the ack rule gives 1; if `a > lastPresentPeriod`, the ack exceeds E and both sides use the open rule at `lastPresentPeriod`. The R10.7 amendment in requirements.md uses this corrected form.

**Second correction.** Clause 2 ("never 0 to 1 when `ackGracePeriods >= escalateAfterPeriods`") ignored acks already in the base list. Counterexample (seed -2078166895): one Observation at period 0 with three keys, C = 3, `escalateAfterPeriods = 2`, `ackGracePeriods = 2`. The base list holds a valid ack for key K at period 1 (level 0, since 3-1 = 2 and 1-0 = 1 are not > 2). Adding a valid ack for K at period 0 gives level 1 (3-0 > 2), because the earliest valid ack wins (R3.5, R4.6) and starts the grace timer earlier. The open rule alone also gives 1 at C, so nothing escalated earlier than the open rule would have. New clause 2: for configs with `ackGracePeriods >= escalateAfterPeriods`, for any base ack list, if a key has level 1 with the added valid ack, then `E - openedPeriod > escalateAfterPeriods`, where E is the evaluation period from step 7 (Current_Period if unresolved, `lastPresentPeriod` if resolved). Justification: let a0 be the earliest valid ack with a0 <= E. Either a0 - o > esc, which gives E - o > esc, or E - a0 > grace >= esc, which gives E - o >= E - a0 > esc. With no ack counting by E, the open rule is used directly. The R10.7 amendment in requirements.md uses the corrected Property 7 with both clauses.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Signal_Key is an injective function of facilityId, commodityId, and kind

For any two Signals, `signalKey` returns equal strings if and only if their `facilityId`, `commodityId`, and `kind` are each strictly equal, regardless of `tier`, `periodsOfStock`, or `raisedPeriod`, and this holds when an id contains a comma, quote, bracket, backslash, colon, pipe, whitespace, or is empty.

**Validates: Requirements 2.1, 2.2, 2.3**

### Property 2: Exactly one result per key, describing only the latest episode

For any History and Current_Period, `escalate` returns exactly one `EscalationResult` for each distinct Signal_Key that appears in the evaluated History (Observations after R1.7/R1.8 cleaning, at or before Current_Period), and its `openedPeriod` equals the greatest Opened_Period among that key's Episodes.

**Validates: Requirements 1.5**

### Property 3: Level is always 0 or 1, and eventually resolved-or-overdue

For any History, Ack list, Config, and Current_Period, every `level` in the output is exactly 0 or 1; and for any History where Current_Period exceeds every Opened_Period by more than `escalateAfterPeriods + ackGracePeriods`, every `EscalationResult` is either `resolved` or has `overdue` true. For an unresolved Episode `E` is Current_Period. With no valid ack, `E - o > escalateAfterPeriods` gives level 1. With a valid ack at `a`, either `a - o > escalateAfterPeriods` gives level 1, or `E - a >= (E - o) - escalateAfterPeriods > ackGracePeriods` gives level 1. Resolved Episodes are not overdue and are allowed.

**Validates: Requirements 7.4, 10.3, 10.4**

### Property 4: Determinism and non-mutation

For any History, Ack list, Current_Period, and Config, calling `escalate` twice with deeply equal arguments returns deeply equal output both times, and every input (History, Ack list, Config, and the Signals inside the History) is deeply equal after the call to a snapshot taken before it.

**Validates: Requirements 9.1, 9.2, 9.3, 10.5**

### Property 5: Disqualified acks never change the result

For any History, Ack list, and Current_Period, adding one more Ack_Event to the list leaves the output deeply equal to the output without it, when that event's `signalKey` matches no Episode, or its `period` is before its Episode's Opened_Period, at or after its Episode's end period, or after Current_Period.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 10.6**

### Property 6: Permutation invariance

For any History and Ack list, any permutation of the History and any permutation of the Ack list yields output deeply equal to the output for the original order.

**Validates: Requirements 1.1, 9.4, 10.10**

### Property 7: Acknowledging never lowers an already-reached level or raises one earlier

For one added valid Ack_Event at period a, (1) the level of the Episode at Current_Period C with the ack is greater than or equal to the level of the same Episode without the ack, read at Current_Period m, where m is a when the Episode is unresolved at C and m is min(a, lastPresentPeriod) when the Episode is resolved at C, and (2) for Configs with `ackGracePeriods` greater than or equal to `escalateAfterPeriods` and any base Ack_Event list, a level of 1 with the added ack implies E - Opened_Period > `escalateAfterPeriods`, where E is C if the Episode is unresolved and lastPresentPeriod if the Episode is resolved, so that no level is raised earlier than the open rule would raise it. See Open Questions 2 and 11.

**Validates: Requirements 10.7**

### Property 8: A key absent from the latest kept Observation is resolved and not overdue

For any History and Current_Period such that a Signal_Key is absent from the latest kept Observation at or before Current_Period but was present earlier, its `EscalationResult` has `state` equal to `resolved` and `overdue` equal to `false`.

**Validates: Requirements 3.3, 7.3, 10.8**

### Property 9: Level is non-decreasing in Current_Period for an unresolved Episode

For any History, Ack list, and Config, and any Signal_Key unresolved at both Current_Period N and N+1, its `level` at N+1 is greater than or equal to its `level` at N.

**Validates: Requirements 10.9**

### Property 10: Duplicate periods are removed, not merely re-ordered

For any History containing a period P exactly once, adding a second Observation with the same period P (any Signals) yields output deeply equal to the output of the History with every Observation at period P removed.

**Validates: Requirements 1.8, 10.13**

### Property 11: Output is sorted ascending by Signal_Key

For any History and Ack list producing two or more results, `escalate` returns them ordered by ascending `signalKey` in UTF-16 code-unit order.

**Validates: Requirements 8.5**

## Testing Strategy

- **Property tests**: `fast-check` with Vitest, `describe`/`it`/`expect` imported explicitly, minimum 100 runs each, one file per property under `src/core` (`escalation-*.property.test.ts`, following the sibling spec's one-file-per-property convention). Tag format: **Feature: escalation, Property N: title**.
- **Generators**: a local arbitrary builds Observations from a small pool of facility/commodity/kind triples (3-4 keys), so the same key recurs across Observations and across gaps; a separate arbitrary builds raw ack-like `unknown` values, including well-formed, wrong-`type`, non-string-key, non-integer-period, and non-object cases, to exercise R4.5 without requiring a real Cyberstride `State`. Real `signalsAt` output is not required; a `Signal`-shaped record literal is enough, since Escalation only reads `facilityId`, `commodityId`, and `kind` from it (plus `tier`/`periodsOfStock`/`raisedPeriod` to fill the shape). `configArb` from `src/core/arbitraries.ts` already covers `escalateAfterPeriods` and `ackGracePeriods`; Property 7's generator additionally filters or maps to `ackGracePeriods >= escalateAfterPeriods`.
- **Unit tests** in `escalation.test.ts`: the worked timeline from R5/R6 (open at 0, escalates at `escalateAfterPeriods + 1`, acknowledged before the deadline stays at 0, acknowledged after the open deadline jumps straight to level 1 per R6.2), one example of R1.3's gap-tolerant Episode, one example of R1.7/R1.8 input cleaning, one example of `signalKey` on ids with special characters, and the R8.1-R8.4 invalid-input-returns-`[]` cases. Kept small; the properties above carry the input-space coverage.
- Config fixtures use `buildConfig` (throws on bad fixtures, a test-authoring safeguard) or the raw `escalateAfterPeriods`/`ackGracePeriods` values directly; `escalate` itself never calls `validateConfig` or `buildConfig`, per the Error Handling section.
- No DOM, timers, `Date`, or `Math.random` in `escalation.ts` or its tests' source under test, matching R9.7, checked by review and the existing ESLint/import restrictions used by the sibling specs.
