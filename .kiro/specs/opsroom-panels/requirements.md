# Requirements Document

## Introduction

This spec adds the Facility_Grid and the Signal_Queue to the Opsroom Shell (`docs/opsroom-ui-brief.md`, sections 2 to 7, build order step 2). It builds on the `opsroom-shell` spec. Grouping, counting and label building live in `src/opsroom/selectors.ts`. Components receive plain props. The detail panel, quiet summary, telex ticker and evaluation panel are out of scope, and hex and card selection fill nothing yet. All data is synthetic.

## Glossary

- **Shell**: The React app in `src/App.tsx`.
- **Facility_Grid**: The panel of 12 Facility_Hexes, one per facility in the Dataset.
- **Facility_Hex**: One `button` element in the Facility_Grid that represents one facility.
- **Signal_Queue**: The ordered list of Signal_Cards for the Current_Period.
- **Signal_Card**: One list item in the Signal_Queue that represents one Signal.
- **Selectors**: The pure functions in `src/opsroom/selectors.ts`.
- **Facility_Cell**: The Selectors output for one facility: id, label, action count and advisory count.
- **Queue_Card**: The Selectors output for one Signal: the Signal plus kind label, tier label and periods-of-stock text.
- **Signal**: The core `Signal` type with facilityId, commodityId, kind, tier, periodsOfStock and raisedPeriod.
- **Signal_Key**: The tuple (facilityId, commodityId, kind) that identifies a Signal across periods.
- **New_Signal_Count**: The number of Signals in the current list whose Signal_Key is absent from the previous list.
- **Announcer**: The `aria-live="polite"` region that announces new signals.
- **Empty_State**: The message shown in the Signal_Queue when the signal list is empty.
- **Dataset**: The value returned by `generate`.
- **Current_Period**: The 0-based period index held by the Simulation_Hook.
- **Synthetic_Label**: The text "Synthetic data. Not clinical advice."
- **Kind_Shape**: The inline SVG shape for a Signal kind: filled square (stockout), triangle (stockoutRisk), hollow circle (silent), diamond (consumptionShift), cross (dataQuality).

## Requirements

### Requirement 1: Facility cells selector

**User Story:** As a developer, I want facility grouping and counting in a pure selector, so that components compute nothing.

#### Acceptance Criteria

1. WHEN `facilityCells` is called with a Dataset and a signal list, THE Selectors SHALL return one Facility_Cell for each facility in the Dataset, in Dataset order.
2. THE Selectors SHALL set the action count of each Facility_Cell to the number of Signals with that facilityId and tier `action`.
3. THE Selectors SHALL set the advisory count of each Facility_Cell to the number of Signals with that facilityId and tier `advisory`.
4. THE Selectors SHALL set the label of each Facility_Cell to the facility label from the Dataset, or to the facility id when the Dataset gives no label.
5. IF a Signal names a facilityId that is absent from the Dataset, THEN THE Selectors SHALL leave that Signal out of every Facility_Cell count.
6. WHEN the signal list is empty, THE Selectors SHALL return Facility_Cells with action count 0 and advisory count 0.

### Requirement 2: Hex aria label

**User Story:** As a screen reader user, I want each hexagon to describe its facility state, so that I can scan the grid without sight.

#### Acceptance Criteria

1. WHEN a Facility_Cell has action count and advisory count of 0, THE Selectors SHALL build the label "Facility {label}, no signals".
2. WHEN a Facility_Cell has an action count above 0, THE Selectors SHALL build a label of the form "Facility {label}, {n} action signal(s)" with the singular "signal" for n equal to 1 and the plural "signals" otherwise.
3. WHEN a Facility_Cell has an advisory count above 0, THE Selectors SHALL append ", {m} advisory signal(s)" to the label with the same singular and plural rule.
4. WHEN a Facility_Cell has an action count of 0 and an advisory count above 0, THE Selectors SHALL build the label "Facility {label}, {m} advisory signal(s)".

### Requirement 3: Facility grid display

**User Story:** As a viewer, I want a calm grid of 12 hexagons, so that I can see which facility needs attention.

#### Acceptance Criteria

1. THE Facility_Grid SHALL render one Facility_Hex for each Facility_Cell.
2. THE Facility_Hex SHALL be a `button` element with an `aria-label` equal to the label built by the Selectors.
3. THE Facility_Hex SHALL display the facility label as visible text.
4. WHEN a Facility_Cell has an action count above 0, THE Facility_Hex SHALL display a count badge showing the action count.
5. WHEN a Facility_Cell has an action count of 0, THE Facility_Hex SHALL display no count badge.
6. WHEN a Facility_Cell has an action count above 0, THE Facility_Hex SHALL pulse with a glow cycle of about 1.2 seconds in the action color.
7. WHERE the user agent reports `prefers-reduced-motion: reduce`, THE Facility_Hex with an action count above 0 SHALL display a static emphasized ring instead of the pulse.
8. WHEN a Facility_Cell has an action count of 0 and an advisory count above 0, THE Facility_Hex SHALL display a quiet outline in the advisory color and SHALL display no pulse.
9. WHEN a Facility_Cell has an action count of 0 and an advisory count of 0, THE Facility_Hex SHALL display the calm style with no pulse and no emphasis.
10. THE Facility_Hex SHALL have a target size of at least 44 px by 44 px and a visible focus ring.
11. WHEN a Facility_Hex is activated, THE Shell SHALL take no further action.

### Requirement 4: Queue cards selector

**User Story:** As a developer, I want queue card data built in a pure selector, so that components do no formatting logic or sorting.

#### Acceptance Criteria

1. WHEN `queueCards` is called with a signal list, THE Selectors SHALL return one Queue_Card for each Signal, in the input order.
2. THE Selectors SHALL set a non-empty plain-text kind label on each Queue_Card: "Stockout", "Stockout risk", "Silent facility", "Consumption shift" or "Data quality" for the kinds stockout, stockoutRisk, silent, consumptionShift and dataQuality respectively.
3. THE Selectors SHALL set the tier label of each Queue_Card to "ACTION" for tier `action` and "ADVISORY" for tier `advisory`.
4. WHEN a Signal has a numeric periodsOfStock, THE Selectors SHALL set the periods-of-stock text to the value with one decimal place followed by " periods".
5. WHEN a Signal has a periodsOfStock of null, THE Selectors SHALL set the periods-of-stock text to "n/a".
6. THE Selectors SHALL leave the Signal fields of each Queue_Card equal to the input Signal.

### Requirement 5: Signal queue display

**User Story:** As a viewer, I want signal cards with a text label and a distinct shape, so that I can tell signals apart without color.

#### Acceptance Criteria

1. THE Signal_Queue SHALL render one Signal_Card as a list item for each Queue_Card, in Queue_Card order.
2. THE Signal_Card SHALL display the kind label, the facility id, the commodity id, the periods-of-stock text, the raised period padded to 3 digits, and the tier label.
3. THE Signal_Card SHALL display the Kind_Shape for its Signal kind as an inline SVG marked `aria-hidden`.
4. WHEN a Signal has tier `action`, THE Signal_Card SHALL display a solid border in the action color.
5. WHEN a Signal has tier `advisory`, THE Signal_Card SHALL display a dashed border in the advisory color.
6. THE Signal_Card SHALL convey kind and tier through text as well as shape and color.
7. THE Signal_Queue SHALL use no sorting or grouping logic in components.

### Requirement 6: Empty state

**User Story:** As a viewer, I want a calm message when nothing is wrong, so that quiet reads as healthy.

#### Acceptance Criteria

1. WHEN the signal list is empty, THE Signal_Queue SHALL display the text "All series normal. No signals at period NNN.", where NNN is the Current_Period zero-padded to 3 digits.
2. THE Empty_State SHALL use the muted text color and no action or advisory color.
3. WHEN the signal list is not empty, THE Signal_Queue SHALL display no Empty_State.

### Requirement 7: New-signal announcement

**User Story:** As a screen reader user, I want new signals announced, so that I notice changes without watching the screen.

#### Acceptance Criteria

1. WHEN `newSignalCount` is called with a current list and a previous list, THE Selectors SHALL return the number of Signals in the current list whose Signal_Key is absent from the previous list.
2. WHEN `newSignalCount` is called with a previous list of null, THE Selectors SHALL return 0.
3. WHEN `announcement` is called with a New_Signal_Count of 0, THE Selectors SHALL return an empty string.
4. WHEN `announcement` is called with a New_Signal_Count above 0, THE Selectors SHALL return "{n} new signal(s) at period NNN" with the singular "signal" for n equal to 1 and the plural "signals" otherwise.
5. THE Shell SHALL render the Announcer as an element with `aria-live="polite"` that is present in every state of the Shell.
6. WHEN the Seed or Scenario changes, THE Shell SHALL announce nothing for the reset.
7. WHEN the Current_Period changes by scrubbing or stepping within the same Dataset, THE Shell SHALL announce the New_Signal_Count relative to the signal list displayed immediately before the change.

### Requirement 8: Layout

**User Story:** As a viewer, I want the panels laid out per the brief, so that the screen reads in one view.

#### Acceptance Criteria

1. THE Shell SHALL render three regions in the main area: Facilities, Signals and a Detail placeholder.
2. WHERE the viewport is wide, THE Shell SHALL arrange the regions as three columns in the order Facilities, Signals, Detail.
3. WHERE the viewport is narrow, THE Shell SHALL stack the regions in the order Signals, Facilities, Detail.
4. THE Detail placeholder SHALL state that the detail panel comes next and SHALL display no alert styling.
5. THE Shell SHALL display the Synthetic_Label in every state.
6. THE Shell SHALL provide a heading with text for each of the Facilities and Signals regions.

### Requirement 9: Boundaries

**User Story:** As the maintainer, I want the panels to respect the architecture boundaries, so that the UI never computes domain results.

#### Acceptance Criteria

1. THE `src/opsroom` components SHALL perform no grouping, counting, sorting or label building and SHALL receive Selectors output as plain props.
2. THE Selectors SHALL be pure functions with no React, no DOM, no timers and no input mutation.
3. THE `src/opsroom` code SHALL read from `src/core` and `src/synth` only through exported functions and types, and from the Simulation_Hook for state.
4. THE panels change SHALL add no dependency and SHALL leave `src/core`, `src/synth`, `package.json`, `tsconfig*.json`, `vite.config.ts` and `eslint.config.js` unchanged.
5. WHEN `npm run check` runs after the panels change, THE project SHALL pass test, build and lint.
