# Requirements Document

## Introduction

This feature wires the existing pure `escalate` function (`src/core/escalation.ts`) into the Opsroom interface. The simulation hook (`useSimulation`) accumulates an `Escalation_History` of per-period signal snapshots and an `Ack_List` of acknowledgement events as the simulation advances or scrubs. The selectors module (`src/opsroom/selectors.ts`) calls `escalate` to compute each signal's lifecycle state, level, and overdue flag; no component computes these values itself. The detail panel displays the escalation state for the selected signal and offers an Acknowledge button that appends an ack at the currently displayed period. All data is synthetic; nothing here is clinical advice. No file under `src/core` or `src/synth` is modified.

Requirement N is referred to as RN in this document, in the tasks, and in the tests.

Out of scope: any change to `src/core/escalation.ts` or any other `src/core` or `src/synth` file, persistence of History or Acks across a page reload, sound, animation beyond the existing CRT theme, and any backend.

## Glossary

- **Escalate**: The existing pure function `escalate(history, acks, currentPeriod, config?)` from `src/core/escalation.ts`, returning `ReadonlyArray<EscalationResult>`.
- **Observation**: `{ period, signals }` as defined in `src/core/escalation.ts`, built by taking one `signalsAt` snapshot per ingested period.
- **Escalation_History**: The ordered list of Observations held by `useSimulation`, one entry per period that has been ingested, in strictly increasing `period` order with no duplicate `period`.
- **Ack_List**: The list of `AckEvent` (`{ type: 'ack', signalKey, period }`) held by `useSimulation`, appended to and never mutated in place.
- **Display_Period**: The `period` currently shown by the simulation (`sim.period`), which may be less than `ingestedThrough` while scrubbing backward.
- **Escalation_View**: The `ReadonlyArray<EscalationResult>` returned by calling Escalate with the Escalation_History entries whose `period` is less than or equal to the Display_Period, the Ack_List entries whose `period` is less than or equal to the Display_Period, and the Display_Period as `currentPeriod`.
- **Signal_Key**: The string built by `signalKey(signal)` from `src/core/escalation.ts`, exported and reused by the interface rather than reimplemented.
- **Selected_Escalation**: The single `EscalationResult` from the Escalation_View whose `signalKey` equals the Signal_Key of the currently selected signal, or `null` when there is no selection, no matching signal, or no matching result.

## Requirements

### Requirement 1: Accumulate escalation history in the simulation hook

**User Story:** As a developer, I want the simulation hook to keep the signal history that escalation needs, so that the interface can show lifecycle state without the core module reaching into the hook.

#### Acceptance Criteria

1. WHEN the simulation hook ingests a period for the first time, THE Simulation_Hook SHALL append exactly one Observation `{ period, signals: signalsAt(state, period) }` to the Escalation_History, computed from the state immediately after that period's reports are ingested.
2. WHEN the simulation hook advances through more than one period in a single update (stepping, scrubbing forward, or playing), THE Simulation_Hook SHALL append one Observation per newly ingested period, in ascending period order, so the Escalation_History gains exactly one entry per period that becomes newly ingested.
3. IF a period has already been ingested (its `period` is less than or equal to `ingestedThrough`), THEN THE Simulation_Hook SHALL NOT append another Observation for that period, so the Escalation_History contains at most one Observation per period.
4. THE Simulation_Hook SHALL keep the Escalation_History sorted by strictly increasing `period` at all times, matching the order periods are ingested.
5. WHEN the user changes the scenario or the seed, THE Simulation_Hook SHALL discard the Escalation_History and the Ack_List and replace them with a new Escalation_History containing exactly one Observation for period 0 and an empty Ack_List, consistent with the existing reset of `previousSim` and `selection`.

### Requirement 2: Accumulate acknowledgements in the simulation hook

**User Story:** As a logistics officer, I want my acknowledgement to be recorded against the period I was viewing, so that the grace period is judged fairly.

#### Acceptance Criteria

1. WHEN the user acknowledges a signal, THE Simulation_Hook SHALL append one Ack_Event `{ type: 'ack', signalKey, period: Display_Period }` to the Ack_List, using the Signal_Key of the signal shown in the detail panel at the time of the click.
2. THE Simulation_Hook SHALL never remove, mutate in place, or reorder an existing entry of the Ack_List when appending a new Ack_Event.
3. WHEN the user changes the scenario or the seed, THE Simulation_Hook SHALL discard the Ack_List as stated in R1.5.

### Requirement 3: Compute escalation only in selectors

**User Story:** As a developer, I want one place that calls Escalate, so that no component drifts out of sync with the core semantics.

#### Acceptance Criteria

1. WHEN the interface needs the Escalation_View for the Display_Period, THE Selectors_Module SHALL call Escalate and SHALL be the only module under `src/opsroom` that imports `escalate` from `src/core/escalation.ts`.
2. THE Selectors_Module SHALL filter the Escalation_History to entries whose `period` is less than or equal to the Display_Period, and SHALL filter the Ack_List to entries whose `period` is less than or equal to the Display_Period, before calling Escalate (R4).
3. THE DetailPanel component and the App component SHALL read `state`, `level`, and `overdue` only from the Selected_Escalation returned by the Selectors_Module, and SHALL NOT compute a lifecycle state, a level, or an overdue flag themselves.
4. WHEN no signal is selected, or the selected signal has no matching entry in the Escalation_View, THE Selectors_Module SHALL return `null` for the Selected_Escalation, and THE DetailPanel SHALL render its existing "no active signal" content without an escalation section.

### Requirement 4: Honor the Display_Period when scrubbing backward

**User Story:** As a logistics officer, I want the escalation state shown while scrubbing to reflect only what was known up to that point in time, so that scrubbing does not leak information from the future.

#### Acceptance Criteria

1. WHEN the Display_Period is less than `ingestedThrough` (the user has scrubbed backward), THE Selectors_Module SHALL compute the Escalation_View using only Escalation_History entries and Ack_List entries whose `period` is less than or equal to the Display_Period, exactly as it does when the Display_Period equals `ingestedThrough`.
2. WHEN the user scrubs forward again to a period that was already ingested, THE Simulation_Hook SHALL reuse the existing Escalation_History and Ack_List without appending duplicate Observations for periods already present.
3. WHEN the user scrubs forward past `ingestedThrough` into previously unvisited periods, THE Simulation_Hook SHALL append the newly needed Observations as stated in R1.2, preserving all previously appended Observations and all previously appended Ack_Events unchanged.

### Requirement 5: Show escalation state in the detail panel

**User Story:** As a logistics officer, I want to see at a glance whether a signal is open, acknowledged, or resolved, and whether it needs the state store officer, so that I know what to do next.

#### Acceptance Criteria

1. WHEN the Selected_Escalation is not `null`, THE DetailPanel SHALL display its `state` as visible text using one of the words "Open", "Acknowledged", or "Resolved", and SHALL NOT convey the state by color alone.
2. WHEN the Selected_Escalation is not `null`, THE DetailPanel SHALL display its `level` as visible text identifying the responsible officer ("LGA logistics officer" for level 0, "State store officer" for level 1).
3. WHILE the Selected_Escalation has `overdue` equal to `true`, THE DetailPanel SHALL display a visible text label indicating the signal is overdue, in addition to the existing text, and SHALL NOT rely on color alone to convey it.
4. WHILE the Selected_Escalation has `overdue` equal to `false`, THE DetailPanel SHALL NOT display the overdue label.

### Requirement 6: Acknowledge a signal from the detail panel

**User Story:** As a logistics officer, I want a clear way to acknowledge a signal I am looking at, so that the state store officer knows it has been seen.

#### Acceptance Criteria

1. WHEN the Selected_Escalation has `state` equal to `open`, THE DetailPanel SHALL render an enabled Acknowledge button with the visible text "Acknowledge".
2. WHEN the user activates the Acknowledge button, THE DetailPanel SHALL call the acknowledge callback with the Signal_Key of the Selected_Escalation, which appends the Ack_Event described in R2.1.
3. WHILE the Selected_Escalation has `state` equal to `acknowledged` or `resolved`, THE DetailPanel SHALL render the Acknowledge button in a disabled state, or SHALL omit it, and SHALL NOT allow it to append another Ack_Event.
4. WHEN the Selected_Escalation is `null`, THE DetailPanel SHALL NOT render an Acknowledge button.
5. THE Acknowledge button SHALL be a native `button` element with a minimum target size of 44 by 44 pixels, a visible focus ring matching the existing CRT theme's focus style, and a visible text label rather than an icon-only control.

### Requirement 7: Preserve existing honesty and safety text

**User Story:** As a user of Opsroom, I want to keep seeing that the data is synthetic and not clinical advice, so that I never mistake this tool for a real health system.

#### Acceptance Criteria

1. THE Interface SHALL continue to display the existing synthetic-data disclosure text unchanged by this feature.
2. THE Interface SHALL NOT present escalation state, level, or overdue text as clinical advice or as a diagnosis.
3. IF the Interface or its documentation refers to the inspiration for the escalation hierarchy, THEN THE Interface SHALL use the words "inspired by" and SHALL NOT state historical specifics about Project Cybersyn as fact.

## Decisions

Open Questions were identified while grounding this spec in the codebase. Each lists a recommended default, used throughout this spec and its design and tasks.

1. **Does scrubbing backward filter Acks by period too, or only History?** The user request says "Scrubbing backwards must use the history up to that period" without mentioning acks explicitly. Recommended: filter both the Escalation_History and the Ack_List to `period <= Display_Period` (R3.2, R4.1), because an ack recorded at a future period (relative to the Display_Period) could not have happened yet from the officer's point of view at that period, and `escalate` itself already ignores an Ack_Event whose `period` exceeds `currentPeriod`, so filtering the Ack_List is a redundant-but-harmless safeguard that keeps the selector's contract self-documenting. Accepted as the default.
2. **What happens to the Ack_List when only the Display_Period changes (no scenario/seed change)?** Recommended: nothing; Acks are never removed by scrubbing, only filtered for display per Decision 1. An ack recorded while viewing period 7 remains in the Ack_List even after scrubbing back to period 3; it is simply excluded from the Escalation_View until the Display_Period reaches or passes 7 again. Accepted as the default.
3. **Acknowledge button enablement rule.** The escalate semantics (`.kiro/specs/escalation`) mark a once-open-then-acknowledged Episode that reached level 1 as still `acknowledged`, not `open`, and `escalate` ignores a second Ack_Event validly (earliest Valid_Ack wins; a later one is simply redundant). Recommended: enable the Acknowledge button only in the `open` state (R6.1, R6.3) rather than allowing repeated acknowledgement, since a second ack from the interface would have no observable effect on `escalate`'s output and would mislead the user into thinking it changed something. Accepted as the default.
4. **Where does the "disabled vs. omitted" choice for a non-open button land?** Recommended: disabled (with the `disabled` attribute and an explicit reason visible via text, e.g. "Acknowledged" or "Resolved" replacing the button label), rather than omitted, so the control's position in the layout stays stable and keyboard/screen-reader users are not surprised by a disappearing interactive element. Accepted as the default; design.md specifies the exact rendering.
