# Requirements Document

## Introduction

This spec adds the Detail_Panel, the Quiet_Summary and the Evaluation_Panel to the Opsroom Shell (`docs/opsroom-ui-brief.md`, sections 2 to 4 and build order steps 3 and 4). It builds on the `opsroom-shell` and `opsroom-panels` specs. The Detail_Panel shows an inline SVG consumption chart with a control band, a plain-language explanation, stock facts, and a "Watched quietly, no alert" message for spikes that never confirmed. Clicking a Signal_Card or a Facility_Hex fills the Detail_Panel. The Evaluation_Panel reads the optional file `src/synth/evaluation-results.json`. The telex ticker is out of scope. One approved edit to `src/core/filter.ts` adds an exported `controlBand` function so the chart and the filter share one band calculation. All data is synthetic and no output is clinical advice.

## Glossary

- **Shell**: The React app in `src/App.tsx`.
- **Core**: The pure TypeScript code in `src/core/`.
- **Filter**: The statistical filter in `src/core/filter.ts`.
- **Control_Band**: The pair (lower, upper) returned by `controlBand` for a Baseline and a Config.
- **Effective_SD**: The larger of the square root of the Baseline variance and the config `minSd`.
- **Trace**: The pure selector output that steps one Series from empty with `emptySeries` and `stepSeries`, using only reports with period at most the Current_Period.
- **Trace_Point**: One entry of a Trace for one accepted report: period, consumed, stockOnHand, censored flag, Control_Band in force before the report (or null), and the series class after the report.
- **Band_In_Force**: The Control_Band computed from the Baseline held before a report, present only when that Baseline is non-null and the count of non-censored reports before it is at least `warmupReports`.
- **Spike_Report**: A Trace_Point that is not censored and has series class `transientSpike`.
- **Shift_Report**: A Trace_Point that is not censored and has series class `structuralShift`.
- **Selection**: The plain state `{ kind: 'signal', facilityId, commodityId, signalKind }`, `{ kind: 'facility', facilityId }` or null.
- **Selected_Series**: The facility and commodity pair that a Selection resolves to.
- **Detail_Panel**: The panel that shows the Selected_Series.
- **Chart_Model**: The pure selector output that holds points, scaled coordinates, band polygon and markers for the chart.
- **Consumption_Chart**: The inline SVG component that renders the Chart_Model.
- **Text_Alternative**: The plain sentence built by a selector that describes the Chart_Model.
- **Why_Text**: The list of plain-language lines built by a selector for the Selected_Series.
- **Quiet_Line**: The Why_Text line starting "Watched quietly, no alert."
- **Stock_Facts**: The list of labelled text values built by a selector for the Selected_Series.
- **Quiet_Summary**: The strip that shows counts of normal series, watched spikes, action signals and advisory signals.
- **Evaluation_Source**: The module `src/opsroom/evaluationSource.ts` that loads the raw evaluation file if it exists.
- **Evaluation_File**: The file `src/synth/evaluation-results.json`, written by `npm run evaluate`.
- **Evaluation_View**: The typed result of `parseEvaluation`.
- **Evaluation_Panel**: The panel that shows the Evaluation_View or the missing-file message.
- **Signal**: The core `Signal` type.
- **Dataset**: The value returned by `generate`.
- **Simulation_Hook**: `useSimulation`.
- **Current_Period**: The 0-based period index held by the Simulation_Hook.
- **Synthetic_Label**: The text "Synthetic data. Not clinical advice."

## Requirements

### Requirement 1: Control band export

**User Story:** As a developer, I want one exported band calculation in Core, so that the chart and the Filter cannot drift apart.

#### Acceptance Criteria

1. WHEN `controlBand` is called with a Baseline and a Config, THE Filter SHALL return an upper value equal to the Baseline mean plus `kSigma` times the Effective_SD.
2. WHEN `controlBand` is called with a Baseline and a Config, THE Filter SHALL return a lower value equal to the larger of 0 and the Baseline mean minus `kSigma` times the Effective_SD.
3. THE Filter SHALL leave its breach test unchanged in behavior while computing the test threshold from `controlBand(...).upper`.
4. THE `controlBand` function SHALL leave its Baseline and Config arguments unchanged.
5. WHEN the existing Core tests run after the change, THE project SHALL pass every existing Core test without edits to those tests.
6. THE change to Core SHALL consist of the `controlBand` export, its use in `stepSeries`, and one new test file.

### Requirement 2: Series trace

**User Story:** As a developer, I want one pass over a series that records the band in force at each report, so that the chart is built without replaying the series per period.

#### Acceptance Criteria

1. WHEN a Trace is built for a Series and a Current_Period, THE Selectors SHALL use only reports with period at most the Current_Period.
2. WHEN a Trace is built, THE Selectors SHALL produce one Trace_Point per used report, in report order, from one pass of `stepSeries` starting at `emptySeries`.
3. THE Selectors SHALL set the Control_Band of a Trace_Point to the result of `controlBand` for the Baseline held before that report, WHEN that Baseline is a Band_In_Force, and to null otherwise.
4. THE Selectors SHALL set the censored flag of a Trace_Point to true WHEN the report has a stockOnHand of 0.
5. WHEN a Trace is built, THE Selectors SHALL return the Series stepped through all used reports together with the Trace_Points.
6. WHEN the Series has no report with period at most the Current_Period, THE Selectors SHALL return an empty list of Trace_Points and the empty Series.
7. THE Selectors SHALL return a Series class after the last used report equal to the class of `replaySeriesAt` for the same period.

### Requirement 3: Selection resolution

**User Story:** As a viewer, I want a hex or a card to pick a series, so that the Detail_Panel shows the series I chose.

#### Acceptance Criteria

1. WHEN a Selection of kind `signal` is resolved, THE Selectors SHALL return the Selected_Series with that facilityId and commodityId and the active Signal that matches facilityId, commodityId and signalKind, or null for the active Signal when none matches.
2. WHEN a Selection of kind `facility` is resolved and the signal list holds a Signal for that facilityId, THE Selectors SHALL return the Selected_Series of the first such Signal in signal list order.
3. WHEN a Selection of kind `facility` is resolved and the signal list holds no Signal for that facilityId, THE Selectors SHALL return the Selected_Series with the first commodity of the Dataset.
4. WHEN the Selection is null, THE Selectors SHALL return null.
5. IF a Selection names a facilityId that is absent from the Dataset, THEN THE Selectors SHALL return null.
6. THE Selectors SHALL resolve a Selection against the signal list of the Current_Period without storing the Selected_Series.

### Requirement 4: Selection interaction

**User Story:** As a viewer, I want to click or press a card or a hex, so that the detail panel opens for it.

#### Acceptance Criteria

1. THE Signal_Card SHALL contain a native `button` element that selects the Signal of that card.
2. THE Facility_Hex SHALL select its facility WHEN activated.
3. WHEN a Selection equals the Signal of a Signal_Card, THE Signal_Card button SHALL set `aria-pressed="true"` and otherwise `aria-pressed="false"`.
4. WHEN a Selection of kind `facility` names the facility of a Facility_Hex, THE Facility_Hex SHALL set `aria-pressed="true"` and otherwise `aria-pressed="false"`.
5. WHEN a selected Signal_Card or Facility_Hex is activated again, THE Shell SHALL clear the Selection.
6. WHEN the Current_Period changes, THE Shell SHALL keep the Selection.
7. WHEN the Scenario or the Seed changes, THE Shell SHALL clear the Selection.
8. WHEN a Selection of kind `signal` has no matching active Signal at the Current_Period, THE Detail_Panel SHALL keep showing the Selected_Series and SHALL display the text "No active signal for this series."
9. WHILE the Selection is null, THE Detail_Panel SHALL display the text "Select a signal or a facility to see its detail."

### Requirement 5: Chart model

**User Story:** As a developer, I want chart geometry in a pure selector, so that the component only renders.

#### Acceptance Criteria

1. WHEN a Chart_Model is built from a Trace, THE Selectors SHALL produce consumption points in period order with x and y coordinates that fall inside the viewBox.
2. THE Selectors SHALL scale x so that period 0 and the Current_Period map to the left and right plot edges.
3. THE Selectors SHALL scale the consumption y axis from 0 to a maximum that is at least the largest consumed value and the largest band upper value.
4. WHEN Trace_Points hold a Band_In_Force, THE Selectors SHALL produce a band polygon whose upper edge points have y at or above the y of the matching lower edge points on screen, so that upper is at least lower in data terms.
5. THE Selectors SHALL produce one spike marker for each Spike_Report and one shift marker for each Shift_Report.
6. THE Selectors SHALL produce a separate stock-on-hand panel with its own scale from 0, on the same x scale.
7. WHEN the Trace holds no Trace_Points, THE Selectors SHALL produce a Chart_Model with no points, no band and no markers.

### Requirement 6: Chart display and text alternative

**User Story:** As a screen reader user, I want a text description of the chart, so that I get the same information as a sighted viewer.

#### Acceptance Criteria

1. THE Consumption_Chart SHALL render inline SVG with no external library.
2. THE Consumption_Chart SHALL draw consumption as a solid line, the band edges as dashed lines, and stock on hand as a dotted line.
3. THE Consumption_Chart SHALL draw spike markers as open circles and shift markers as filled diamonds, and SHALL display a legend in text naming both.
4. THE Consumption_Chart SHALL use Theme_Tokens for every color.
5. THE Consumption_Chart SHALL set `role="img"` and an `aria-label` equal to the Text_Alternative.
6. THE Detail_Panel SHALL display the Text_Alternative as visible text.
7. THE Selectors SHALL build a Text_Alternative that names the facility id, the commodity id, the first and last period padded to 3 digits, the recent average consumption, the latest band upper value, the number of reports above the band, and the latest stock on hand.
8. WHEN the Series has no Baseline, THE Selectors SHALL build a Text_Alternative that states no baseline exists yet.
9. THE number of reports above the band in the Text_Alternative SHALL equal the number of non-censored Trace_Points whose consumed value exceeds the upper value of their Band_In_Force.

### Requirement 7: Why text

**User Story:** As a viewer, I want a plain-language reason for what I see, so that I understand why a signal exists or why none does.

#### Acceptance Criteria

1. WHEN a Selected_Series has active Signals, THE Selectors SHALL produce one Why_Text line per active Signal of that series, in signal list order, with fixed text for each of the 5 signal kinds.
2. THE Why_Text for kind `consumptionShift` SHALL describe a possible change in demand.
3. THE Selectors SHALL produce Why_Text containing none of the words "diagnos", "disease", "outbreak", "patient", "treatment" or "clinical".
4. WHEN the history of the Selected_Series holds at least one Spike_Report and no active Signal of kind `consumptionShift` exists for the series at the Current_Period, THE Selectors SHALL add the Quiet_Line to the Why_Text.
5. WHEN the Selected_Series is currently in class `transientSpike`, THE Quiet_Line SHALL state the number of consecutive reports above the band and the number needed to confirm a shift.
6. WHEN the history holds Spike_Reports and the Selected_Series is not currently in class `transientSpike`, THE Quiet_Line SHALL state the number of Spike_Reports that returned to normal.
7. WHEN the Selected_Series has no active Signal and no Spike_Report in its history, THE Selectors SHALL produce one line stating that no signal is active and consumption is inside the control band.
8. WHEN the Selected_Series has no report at or before the Current_Period, THE Selectors SHALL produce one line stating that no report has arrived yet.
9. WHEN the One-off spike scenario shows a spike that never confirmed, THE Detail_Panel SHALL display the Quiet_Line and SHALL display no alert styling for it.

### Requirement 8: Stock facts

**User Story:** As a viewer, I want the key stock numbers beside the chart, so that I see the situation at a glance.

#### Acceptance Criteria

1. THE Selectors SHALL build Stock_Facts with the latest stock on hand, the periods of stock from `periodsOfStock`, the forecast consumption from `forecastConsumption`, and the period of the last report at or before the Current_Period.
2. WHEN `periodsOfStock` returns null, THE Selectors SHALL set the periods-of-stock text to "n/a".
3. WHEN the Series has no report at or before the Current_Period, THE Selectors SHALL set the stock, forecast and last-report texts to "n/a".
4. THE Selectors SHALL build the owner text as "Owner: Facility {id}".
5. THE Selectors SHALL build the escalation text as "Escalation: not built yet".

### Requirement 9: Quiet summary

**User Story:** As a viewer, I want one line that counts what is calm and what is not, so that quiet reads as healthy.

#### Acceptance Criteria

1. THE Selectors SHALL count a series as normal WHEN the series is present in the state, has at least one report at or before the Current_Period, has series class `normal` after those reports, and has no active Signal at the Current_Period.
2. THE Selectors SHALL count a series as a watched spike WHEN the series is present in the state and has series class `transientSpike` after reports at or before the Current_Period.
3. THE Selectors SHALL count action signals as the number of Signals with tier `action` and advisory signals as the number of Signals with tier `advisory`.
4. THE Selectors SHALL build the text "{N} series normal, {M} spike(s) watched, {A} action signal(s), {B} advisory signal(s)" with "spike" and "signal" singular for a count of 1 and plural otherwise.
5. THE Quiet_Summary SHALL use the muted text color and no action or advisory color.

### Requirement 10: Evaluation parsing

**User Story:** As a developer, I want untrusted JSON validated before display, so that a broken file never breaks the screen.

#### Acceptance Criteria

1. WHEN `parseEvaluation` receives a value shaped like the output of `reportToJson`, THE Selectors SHALL return an Evaluation_View with the statement, the held-out seeds, and the metrics of both tools.
2. IF `parseEvaluation` receives a value that is not an object, THEN THE Selectors SHALL return null.
3. IF the statement is not a string, the held-out seeds are not a non-empty list of integers, or either tool metrics object is missing, THEN THE Selectors SHALL return null.
4. IF a count field is not a non-negative integer, or the early-signalled count exceeds the total stockout count, THEN THE Selectors SHALL return null.
5. IF a ratio or average field is neither a finite number nor null, THEN THE Selectors SHALL return null.
6. THE Selectors SHALL never throw for any input value.
7. THE Selectors SHALL build metric rows for recall, false action rate, mean lead time, signals per period (action), signals per period (all), stockouts signalled early over total, and spike consumptionShift false alerts, with the tool named "cyberstride" in the file shown as "Opsroom".
8. THE Selectors SHALL show a null value as "n/a" and other non-count numbers with 4 decimal places.

### Requirement 11: Evaluation panel

**User Story:** As a viewer, I want to see how Opsroom compares with a naive dashboard, so that I can judge it on held-out seeds.

#### Acceptance Criteria

1. THE Evaluation_Source SHALL load the Evaluation_File through `import.meta.glob` so that the build passes when the file is missing.
2. WHEN the Evaluation_View is present, THE Evaluation_Panel SHALL display the metric rows for the Naive dashboard and Opsroom, the held-out seeds used, and the statement from the file.
3. IF the Evaluation_File is missing or `parseEvaluation` returns null, THEN THE Evaluation_Panel SHALL display "No stored evaluation results yet. Run npm run evaluate.", the held-out seeds 101 to 120, and the text "Synthetic data. Not clinical advice."
4. THE Evaluation_Panel SHALL display a heading with text.
5. THE Evaluation_Panel SHALL display the metrics in a table with column headers.

### Requirement 12: Layout

**User Story:** As a viewer, I want the new panels placed per the brief, so that the screen reads in one view.

#### Acceptance Criteria

1. THE Shell SHALL replace the Detail placeholder with the Detail_Panel.
2. THE Shell SHALL display the Quiet_Summary below the three columns of the main area.
3. THE Shell SHALL display the Evaluation_Panel below the Quiet_Summary.
4. THE Shell SHALL display the Synthetic_Label in every state.
5. THE Detail_Panel SHALL display no action or advisory styling while the Selection is null.

### Requirement 13: Boundaries

**User Story:** As the maintainer, I want the new code to respect the architecture boundaries, so that the UI never computes domain results.

#### Acceptance Criteria

1. THE `src/opsroom` components SHALL perform no statistics, counting, label building, scaling or parsing and SHALL receive Selectors output as plain props.
2. THE Selectors SHALL be pure functions with no React, no DOM, no timers, no `import.meta.glob` and no input mutation.
3. THE Selectors SHALL read Core only through exported functions and types, and SHALL use `defaultConfig`.
4. THE change SHALL add no dependency and SHALL leave `package.json`, `tsconfig*.json`, `vite.config.ts`, `eslint.config.js` and `src/synth` unchanged.
5. THE change SHALL leave `src/core` unchanged except for the `controlBand` addition, its use in `stepSeries` and the new Core test file.
6. WHEN `npm run check` runs after the change, THE project SHALL pass test, build and lint.
