# Requirements Document

## Introduction

Escalation is a single pure function in `src/core` of Opsroom. Given the history of Signals read from Cyberstride, a list of acknowledgement events, and the current period, it returns for each Signal its lifecycle state (`open`, `acknowledged`, `resolved`), its escalation level (0 for the LGA logistics officer, 1 for the state store officer), and an `overdue` flag. It holds no stored state: every output is computed from the inputs. All data is synthetic. The function is pure TypeScript with no browser APIs, no clock, and no randomness. Sources: `docs/opsroom-spec.md` section 8, amendment 6 in `docs/opsroom-build-plan.md` section 2, the Signal definition in `.kiro/specs/cyberstride/requirements.md`, and `steering/opsroom-kiro-steering.md`.

Requirement N is referred to as RN in this document, in the tasks, and in the tests.

Out of scope: any change to the Cyberstride module, the interface, animation, notifications, and persistence of acknowledgements.

The ambiguities found in the sources are listed in the Decisions section. The user accepted every recommended answer, with the resolutions recorded there. A reference such as (Q3) points to decision 3 in the Decisions section.

## Glossary

- **Escalation**: The pure function in `src/core` that computes lifecycle state, level, and overdue flag for each Signal.
- **Signal**: The record defined by Cyberstride with `facilityId`, `commodityId`, `kind`, `tier`, `periodsOfStock`, and `raisedPeriod`. Escalation reads it and never modifies it.
- **Signal_Key**: The string that identifies a Signal, built from `facilityId`, `commodityId`, and `kind` (Q2).
- **Period**: A non-negative integer time index supplied as data. Escalation never reads a clock.
- **Current_Period**: The Period passed to Escalation as the point in time to evaluate.
- **Observation**: A record with a `period` and the list of Signals that Cyberstride returned for that period (Q1).
- **History**: The list of Observations passed to Escalation, in any order (Q1). The evaluated History is the History after Observations with an invalid `period` and Observations sharing a `period` are removed (R1.7, R1.8), so the result does not depend on input order.
- **Episode**: A maximal run of consecutive Observations, ordered by `period`, in which a given Signal_Key is present (Q3).
- **Opened_Period**: The `period` of the first Observation of an Episode (Q4).
- **lastPresentPeriod**: The `period` of the latest Observation of an Episode in which its Signal_Key is present.
- **Ack_Event**: A record `{ type: 'ack', signalKey, period }`.
- **Valid_Ack**: An Ack_Event whose `signalKey` matches an Episode that is active at the Ack_Event `period`, whose `period` is at least the Opened_Period of that Episode and at most the Current_Period (Q5).
- **Ack_Period**: The `period` of the earliest Valid_Ack of an Episode.
- **Lifecycle_State**: One of `open`, `acknowledged`, `resolved`.
- **Level**: 0 (LGA logistics officer) or 1 (state store officer). Level 1 is the top.
- **Overdue**: A boolean flag that is true for an unresolved Episode at Level 1 (Q6).
- **Config**: The argument passed to Escalation that holds the tunable values `escalateAfterPeriods` (default 2) and `ackGracePeriods` (default 4). The type `Config` comes from `src/core/types.ts`, and the defaults are those of `defaultConfig` in the `src/core/config.ts` defined by the Cyberstride spec. Escalation may import the type and the value (Q11), and does not create or modify `config.ts` (Q9).
- **Escalation_Result**: The output record for one Episode with `signalKey`, `facilityId`, `commodityId`, `kind`, `state`, `level`, `overdue`, `openedPeriod`, and `ackPeriod` (null when none).

## Requirements

### Requirement 1: Define episodes from signal history

**User Story:** As a logistics officer, I want each problem tracked from the period it first appears until it clears, so that handling is judged per problem.

#### Acceptance Criteria

1. WHEN the Escalation is evaluated, THE Escalation SHALL build Episodes only from Observations in the evaluated History (after R1.7 and R1.8 are applied) whose `period` is less than or equal to the Current_Period, processed in ascending `period` order, so that the result does not depend on the input order of the History.
2. WHEN a Signal_Key is present in an Observation and is not present in the immediately preceding Observation in the ordered sequence (or the Observation is the first in the sequence), THE Escalation SHALL start a new Episode for that Signal_Key with Opened_Period equal to that Observation's `period`.
3. WHILE a Signal_Key is present in each of a run of consecutive Observations in the ordered sequence, THE Escalation SHALL treat those Observations as one Episode, and a `period` value missing from the History between two such Observations SHALL NOT end the Episode.
4. WHEN a Signal_Key is absent from an Observation in the ordered sequence and was present in the immediately preceding Observation, THE Escalation SHALL end that Episode, and a later Observation containing the Signal_Key SHALL start a separate Episode with its own Opened_Period.
5. WHEN the Escalation returns results, THE Escalation SHALL return exactly one Escalation_Result for each Signal_Key that appears in at least one Observation counted under criterion 1, and each Escalation_Result SHALL describe only the latest Episode of that Signal_Key (the Episode with the greatest Opened_Period), so that earlier Episodes of the same Signal_Key are not returned (Q3).
6. IF an Observation contains more than one Signal with the same Signal_Key, THEN THE Escalation SHALL treat them as a single Signal for that Observation.
7. IF an Observation has a `period` that is not an integer greater than or equal to 0, THEN THE Escalation SHALL ignore that Observation without returning an error or throwing, and SHALL process the remaining Observations as if it were not in the History.
8. IF two or more Observations have the same `period`, THEN THE Escalation SHALL ignore every one of them, without returning an error or throwing, and SHALL process the remaining Observations as if those were absent from the History. An ignored period is treated like a missing period, so under criterion 3 it does not end an Episode. Observations with an invalid `period` (criterion 7) are removed first, then all Observations sharing a `period` are removed.

### Requirement 2: Build signal keys

**User Story:** As a developer, I want one unambiguous key per signal, so that acknowledgements match the right signal.

#### Acceptance Criteria

1. WHEN a Signal_Key is built for a Signal, THE Escalation SHALL return the string produced by `JSON.stringify([facilityId, commodityId, kind])` using that Signal's `facilityId`, `commodityId`, and `kind` values in that order (Q2).
2. WHEN a Signal_Key is built for two Signals whose `facilityId`, `commodityId`, and `kind` values are each strictly equal, THE Escalation SHALL return identical strings, regardless of the Signals' `tier`, `periodsOfStock`, and `raisedPeriod` values.
3. WHEN a Signal_Key is built for two Signals that differ in at least one of `facilityId`, `commodityId`, or `kind`, THE Escalation SHALL return different strings, including when an identifier contains a comma, double quote, bracket, backslash, colon, pipe, or whitespace character, or is an empty string.

### Requirement 3: Assign lifecycle state

**User Story:** As a logistics officer, I want each signal to show whether it is open, acknowledged, or resolved, so that I know who has seen it.

#### Acceptance Criteria

1. WHILE the latest Episode of a Signal_Key is active at the Current_Period (its Signal_Key is present in the latest Observation whose `period` is at or before the Current_Period) and has no Valid_Ack, THE Escalation SHALL set the `state` of its Escalation_Result to `open`.
2. WHILE the latest Episode of a Signal_Key is active at the Current_Period and has at least one Valid_Ack, THE Escalation SHALL set the `state` of its Escalation_Result to `acknowledged`.
3. WHEN the Signal_Key of the latest Episode is absent from the latest Observation whose `period` is at or before the Current_Period, THE Escalation SHALL set the `state` of its Escalation_Result to `resolved`, whether or not the Episode has a Valid_Ack.
4. THE Escalation SHALL count an Ack_Event towards an Episode only if it is a Valid_Ack of that Episode, so that an Ack_Event whose `period` falls in an earlier Episode, or between two Episodes, of the same Signal_Key does not change the `state` or `ackPeriod` of a later Episode.
5. WHERE an Episode has more than one Valid_Ack, THE Escalation SHALL set `ackPeriod` to the `period` of the earliest Valid_Ack (Q5).
6. THE Escalation SHALL set `ackPeriod` of an Escalation_Result to the Ack_Period when its Episode has a Valid_Ack, whatever its `state`, and to null when its Episode has no Valid_Ack.

### Requirement 4: Ignore unknown, resolved, and invalid acknowledgements

**User Story:** As a logistics officer, I want stray acknowledgements to do nothing, so that a mistaken click cannot corrupt the queue.

#### Acceptance Criteria

1. IF an Ack_Event has a `signalKey` that does not equal the `signalKey` of any Episode, THEN THE Escalation SHALL ignore the Ack_Event.
2. IF an Ack_Event has a `period` strictly less than the Opened_Period of the matching Episode, THEN THE Escalation SHALL ignore the Ack_Event. An Ack_Event with a `period` equal to the Opened_Period is not ignored under this criterion (Q13).
3. IF an Ack_Event has a `period` greater than or equal to the period at which the matching Episode ended, THEN THE Escalation SHALL ignore the Ack_Event, and the Ack_Event SHALL NOT carry over to a later Episode with the same Signal_Key (Q5).
4. IF an Ack_Event has a `period` strictly greater than the Current_Period, THEN THE Escalation SHALL ignore the Ack_Event.
5. IF an Ack_Event is not an object, or its `type` is not the string `ack`, or its `signalKey` is not a string, or its `period` is not an integer greater than or equal to 0, THEN THE Escalation SHALL ignore the Ack_Event without throwing an exception.
6. WHEN an Episode has more than one Valid_Ack, THE Escalation SHALL use the Valid_Ack with the lowest `period` and ignore the others.
7. THE Escalation SHALL return Escalation_Results that are deeply equal to the Escalation_Results returned when every ignored Ack_Event is removed from the input.

### Requirement 5: Escalate an open signal

**User Story:** As a state store officer, I want to be told about problems the LGA officer has not seen in time, so that nothing stays unattended.

#### Acceptance Criteria

1. WHILE an Episode is `open`, WHEN the Current_Period minus the Opened_Period (the first Observation period of the Episode, not its `raisedPeriod`) is greater than the `escalateAfterPeriods` value in the Config, THE Escalation SHALL set the Episode Level to 1, regardless of the Episode's kind or tier.
2. WHILE an Episode is `open` and its Level is 0, WHEN the Current_Period minus the Opened_Period is less than or equal to the `escalateAfterPeriods` value in the Config, THE Escalation SHALL keep the Episode Level at 0, regardless of the Episode's kind or tier.
3. WHILE an Episode is `open` and its Level is 1, THE Escalation SHALL keep the Episode Level at 1 until the Episode leaves the `open` state, and SHALL NOT set it to a lower value or to a value above 1.
4. WHEN an Episode opens (Current_Period equals Opened_Period), THE Escalation SHALL set its Level to 0, regardless of the Episode's kind or tier and of the `escalateAfterPeriods` value in the Config.

### Requirement 6: Escalate an acknowledged signal

**User Story:** As a state store officer, I want an acknowledged problem that is not fixed to come to me after a grace time, so that acknowledgement is not a way to park it.

#### Acceptance Criteria

1. WHILE an Episode is `acknowledged` and not resolved, WHEN the Current_Period minus the Ack_Period is greater than `ackGracePeriods` (default 4 Periods), THE Escalation SHALL set its Level to 1.
2. WHILE an Episode is `acknowledged` and not resolved, WHEN the Ack_Period minus the Opened_Period is greater than `escalateAfterPeriods` (default 2 Periods), THE Escalation SHALL set its Level to 1, because the Episode would already have escalated as `open` before it was acknowledged (Q7).
3. WHILE an Episode is `acknowledged` and not resolved, WHEN the Current_Period minus the Ack_Period is less than or equal to `ackGracePeriods` and the Ack_Period minus the Opened_Period is less than or equal to `escalateAfterPeriods`, THE Escalation SHALL set its Level to 0.
4. WHEN an Episode at Level 1 is acknowledged, THE Escalation SHALL keep its Level at 1 and SHALL NOT restart the ack timer, so the Ack_Period recorded for escalation purposes is not replaced (Q7).
5. WHEN an Episode is acknowledged, THE Escalation SHALL NOT lower its Level, so a Level 0 Episode stays at 0 and a Level 1 Episode stays at 1 (Q7).

### Requirement 7: Flag overdue signals at the top level

**User Story:** As a state store officer, I want unresolved problems at the top level flagged, so that I can see which ones nobody has cleared.

#### Acceptance Criteria

1. WHILE an Episode status is `open` or `acknowledged` and its Level is 1, THE Escalation SHALL set `overdue` to true in the Escalation_Result as soon as the Level is 1, with no additional elapsed-time condition (Q6).
2. WHILE an Episode status is `open` or `acknowledged` and its Level is 0, THE Escalation SHALL set `overdue` to false in the Escalation_Result.
3. WHILE an Episode status is `resolved`, THE Escalation SHALL set `overdue` to false in the Escalation_Result, regardless of the Level reported.
4. THE Escalation SHALL return a Level equal to exactly 0 or exactly 1 in every Escalation_Result, and SHALL return no value greater than 1 for any Current_Period, however large.
5. WHILE an Episode status is `resolved`, THE Escalation SHALL report in the Escalation_Result the Level the Episode had in its last active Observation, which is the most recent Observation of the Episode made while its status was `open` or `acknowledged` (Q8).

### Requirement 8: Validate inputs and configuration

**User Story:** As a developer, I want bad inputs to give a safe result, so that the interface cannot crash the core.

#### Acceptance Criteria

1. IF the Current_Period is not an integer greater than or equal to 0 (including NaN, Infinity, negative values, non-integer numbers, and values that are not of type number), THEN THE Escalation SHALL return an empty list, without throwing an exception and without returning an error object.
2. IF `escalateAfterPeriods` or `ackGracePeriods` is not an integer greater than or equal to 0 (including NaN, Infinity, negative values, non-integer numbers, and values that are not of type number), THEN THE Escalation SHALL return an empty list, without throwing an exception and without returning an error object (Q9).
3. IF the History is empty, THEN THE Escalation SHALL return an empty list, without throwing an exception and without returning an error object.
4. IF the Ack_Event list is empty, THEN THE Escalation SHALL compute Escalation_Results as if no Ack_Events were supplied, without throwing an exception.
5. WHEN the Escalation returns a list containing more than one Escalation_Result, THE Escalation SHALL order the Escalation_Results by ascending Signal_Key in UTF-16 code-unit order (Q10).

### Requirement 9: Be deterministic and pure

**User Story:** As a developer, I want the function to be pure and repeatable, so that results can be trusted and tested.

#### Acceptance Criteria

1. WHEN the Escalation is called two or more times with deeply equal History, Ack_Events, Current_Period, and Config, THE Escalation SHALL return deeply equal output on every call, regardless of any previous calls made in the same process.
2. WHEN the Escalation completes, THE Escalation SHALL leave each input (History, Ack_Events, Signals, Current_Period, and Config) deeply equal to a snapshot taken before the call, including property values, array lengths, and element order.
3. WHEN the Escalation completes, THE Escalation SHALL return output in which no object or array is the same reference as any object or array reachable from its inputs.
4. WHEN the Escalation is called with History and Ack_Events that contain the same elements in different orders, THE Escalation SHALL return deeply equal output for every ordering, including when the History contains Observations that share a `period`.
5. THE Escalation SHALL read every threshold value only from the Config passed to it, whose defaults are the values of Cyberstride's `defaultConfig` (Q9).
6. THE Escalation SHALL contain no numeric literal used as a threshold in its source file.
7. THE Escalation SHALL contain no reference to DOM APIs, React, timers (`setTimeout`, `setInterval`), `Date`, `performance`, or `Math.random` in its source file.
8. THE Escalation SHALL import only `import type { Config, Signal } from './types'` and the value `defaultConfig` from `./config`, SHALL NOT import from the filter, signals, or index modules or from any other Cyberstride module, and SHALL NOT modify any Cyberstride file (Q11).

### Requirement 10: Verify with property-based tests

**User Story:** As a developer, I want the behaviour pinned by property-based tests, so that edge cases are found by generation.

#### Acceptance Criteria

1. THE Escalation test suite SHALL use `fast-check` with Vitest and SHALL import `describe`, `it`, and `expect` explicitly from Vitest.
2. THE Escalation test suite SHALL configure every property test to run at least 100 generated cases.
3. THE Escalation test suite SHALL include at least one property test asserting that the Level of every Escalation_Result is 0 or 1 (the level never exceeds 1).
4. THE Escalation test suite SHALL include at least one property test asserting that, for every generated input whose Current_Period exceeds the Opened_Period of every Episode by more than `escalateAfterPeriods` + `ackGracePeriods`, every Escalation_Result is `resolved` or has `overdue` true (termination).
5. THE Escalation test suite SHALL include at least one property test asserting that two calls with deeply equal input return deeply equal output, and that the input objects are deeply equal to a pre-call deep copy after each call (no mutation).
6. THE Escalation test suite SHALL include at least one property test asserting that adding any Ack_Event to the input leaves the output deeply equal when that Ack_Event has an unknown `signalKey`, a `period` before the Episode opened, a `period` after the Episode ended, or a `period` after the Current_Period.
7. THE Escalation test suite SHALL include at least one property test asserting that, for one added valid Ack_Event at period a, (1) the level of the Episode at Current_Period C with the ack is greater than or equal to the level of the same Episode without the ack, read at Current_Period m, where m is a when the Episode is unresolved at C and m is min(a, lastPresentPeriod) when the Episode is resolved at C, and (2) for Configs with `ackGracePeriods` greater than or equal to `escalateAfterPeriods` and any base Ack_Event list, a level of 1 with the added ack implies E - Opened_Period > `escalateAfterPeriods`, where E is C if the Episode is unresolved and lastPresentPeriod if the Episode is resolved, so that no level is raised earlier than the open rule would raise it.
8. THE Escalation test suite SHALL include at least one property test asserting that a Signal absent from the latest Observation has an Escalation_Result of `resolved` with `overdue` false.
9. THE Escalation test suite SHALL include at least one property test asserting that, for an unresolved Episode, the Level at Current_Period N+1 is greater than or equal to the Level at Current_Period N for every generated N.
10. THE Escalation test suite SHALL include at least one property test asserting that any permutation of the History and of the Ack_Events yields output deeply equal to the unpermuted output.
11. THE Escalation test suite SHALL assert only invariants and ordering relations (equality, `<=`, `>=`, set membership), and SHALL NOT assert any exact numeric value that depends on a tuning constant.
12. IF a property test fails and `fast-check` shrinks to a counterexample, THEN THE developer SHALL report the shrunk counterexample and the seed, and SHALL NOT narrow the property's generators or assertions to make the test pass.
13. THE Escalation test suite SHALL include at least one property test asserting that adding a second Observation with a `period` already in the History removes that period from the evaluated History, so that the output is deeply equal to the output with that period absent from the History.

## Decisions

Each decision lists the question, the recommended answer, and its resolution. The user accepted every recommended answer, with the resolutions below. The answers are reflected in the requirements above.

1. **How does the input express which signals were active when?** Recommended: `history` is a list of Observations `{ period, signals }`, where `signals` is the result of Cyberstride `signalsAt(state, period)` for that period. The caller builds it by calling `signalsAt` for each period it wants judged. Escalation does not call Cyberstride. The alternative is to pass the Cyberstride State and let Escalation call `signalsAt` itself, which couples the two modules (R1, R9).
2. **Signal_Key format.** Recommended: `JSON.stringify([facilityId, commodityId, kind])`, because identifiers may contain any character and a separator such as `|` could collide (R2).
3. **Episode boundaries and gaps.** Is an Episode broken when a period is missing from the History? Recommended: consecutive means consecutive Observations in the History, so sampling every N periods does not break an Episode. A missing Observation is not evidence of resolution. The output holds only the latest Episode per Signal_Key, so older resolved Episodes are not listed (R1.5). Observations that share a `period` are invalid input and are ignored, and an ignored period is treated like a missing period (R1.8).
4. **Opened_Period versus `raisedPeriod`.** Recommended: use the period of the first Observation, not `raisedPeriod`, because Cyberstride sets `raisedPeriod` retroactively for `silent` (last report plus `silencePeriods`) and it would make a silent Signal look old on first sight (R1, R5).
5. **Which acknowledgements count.** Recommended: only an Ack_Event whose `period` falls inside an active Episode counts, and an Ack_Event never carries over to a later Episode of the same key. The earliest Valid_Ack wins. The alternative is that the latest wins, or that an ack after resolution is stored for the next Episode (R4).
6. **When is a Signal overdue?** The source says a Signal still unresolved at Level 1 is flagged `overdue`. Recommended: overdue as soon as it is unresolved at Level 1. The alternative is a second timer, so that overdue is set only after another `escalateAfterPeriods` (open) or `ackGracePeriods` (acknowledged) at Level 1. That needs more logic and input about when Level 1 was reached (R7).
7. **Acknowledgement after escalation.** If a Signal escalated while `open` and is then acknowledged, recommended: the Level stays 1 and the state becomes `acknowledged`. Level never goes down while the Episode is active. The ack timer is not restarted for a Signal already at Level 1 (R6).
8. **Level shown for a resolved Signal.** Recommended: the Level it had in its last active Observation, so the queue can say "resolved after reaching the state store officer". The alternative is Level 0 for all resolved Signals (R7).
9. **Where do the thresholds come from?** Resolved: the thresholds `escalateAfterPeriods` (default 2) and `ackGracePeriods` (default 4) come from the `src/core/config.ts` defined in the Cyberstride spec (`.kiro/specs/cyberstride`), whose design Config type and `defaultConfig` already include these two fields, marked as consumed only by Escalation. Escalation takes a Config argument whose defaults are those values. It does not create or modify `config.ts`. Invalid values return an empty list, with no throw (R8.2, R9.5).
10. **Output order.** Recommended: ascending Signal_Key in code-unit order, a total order that is locale independent. The interface can re-sort by Cyberstride urgency, which needs Signal fields that Escalation does not need to carry. The alternative is to return the Cyberstride urgency order, which requires `periodsOfStock` in each Observation to be reliable (R8).
11. **Importing Cyberstride types.** Resolved: the original wording allowed only `import type { Signal }`, but the real `Signal` and `Config` types both live in `src/core/types.ts`, and `defaultConfig` is a value export of `src/core/config.ts`. Escalation may therefore import `import type { Config, Signal } from './types'` and the value `defaultConfig` from `./config`, because those files hold Cyberstride's data shapes and defaults, not its behaviour. Escalation must not import from the filter, signals, or index modules or from any other Cyberstride module, and must not modify any Cyberstride file. The alternative of redefining a minimal Signal type in Escalation was rejected (R9.8).
12. **Do advisory Signals escalate?** The source says "signal" without a tier. Recommended: all kinds and tiers escalate identically, because the tier is not mentioned in section 8. The alternative is that `advisory` Signals stay at Level 0 (R5, R6).
13. **Is a Signal at its first Observation ever `acknowledged` in the same period?** Recommended: yes, an Ack_Event with `period` equal to Opened_Period is valid (R4).
14. **Why R10.7 changed.** The original wording ("no Level is lower than without the ack, and no Level is raised earlier than the open rule would raise it") was false for valid inputs, so the user approved the two-clause form in R10.7. Counterexample for clause 1 (seed -955357063): a resolved Episode with an ack in a gap was compared at different points in time, so the baseline is now read at `m`. Counterexample for clause 2 (seed -2078166895): adding an earlier ack when the base list already held a later one started the grace timer sooner, so clause 2 now holds for any base Ack_Event list and is stated against E - Opened_Period (R10.7).
