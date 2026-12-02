# Requirements Document

## Introduction

This spec restyles the Opsroom dashboard to highlight the Resurrection theme (`docs/opsroom-ui-brief.md`, section 5). The Cyberstride_View gets a CRT terminal look inspired by Project Cybersyn: dark terminal panels, amber and phosphor-green status colours, a monospaced teletype alert log, and a physical-style toggle switch. The evaluation panel shows the Naive baseline as a plain modern card beside an Opsroom card in CRT style. The change is styling, layout framing and visible label text only. No statistic, series, prop, hook or selector changes. All data is synthetic.

## Glossary

- **Shell**: The React app in `src/App.tsx`.
- **Cyberstride_View**: The Header, Facility_Grid, Signal_Queue, Detail_Panel and Quiet_Summary of the Shell.
- **Header**: The `Header` component with scenario, seed, play, step, speed and scrub controls.
- **Facility_Grid**: The panel of Facility_Hex buttons in `FacilityGrid.tsx`.
- **Signal_Queue**: The ordered list of Signal_Cards in `SignalQueue.tsx`.
- **Signal_Card**: One list item of the Signal_Queue. It is a `button` with `aria-pressed`.
- **Detail_Panel**: The `DetailPanel` component, including the consumption chart.
- **Quiet_Summary**: The `QuietSummary` component.
- **Evaluation_Panel**: The `EvaluationPanel` component.
- **Opsroom_Card**: The Evaluation_Panel card in CRT style that lists the Opsroom values.
- **Naive_Card**: The Evaluation_Panel card in a modern neutral style, titled "Naive threshold dashboard", that lists the Naive values.
- **Metric_Row**: One entry of the `rows` prop of the Evaluation_Panel: a label, a Naive value and an Opsroom value.
- **Play_Toggle**: The Play/Pause `button` in the Header.
- **Theme_Tokens**: The CSS custom properties defined in `src/index.css`.
- **Allowed_Files**: `src/App.css`, `src/index.css`, `src/App.tsx`, and `Header.tsx`, `SignalQueue.tsx`, `FacilityGrid.tsx`, `DetailPanel.tsx`, `ConsumptionChart.tsx`, `QuietSummary.tsx`, `EvaluationPanel.tsx` and `Announcer.tsx` in `src/opsroom/`.
- **Protected_Files**: Every file that is not an Allowed_File, including `useSimulation.ts`, `selectors.ts`, `detail.ts`, `chart.ts`, `trace.ts`, `evaluation.ts`, `evaluationSource.ts`, `simulation.ts`, `scenarios.ts`, all test files, `src/core`, `src/synth`, `scripts`, `package.json` and all config files.
- **Synthetic_Label**: The text "Synthetic data. Not clinical advice."
- **Inspired_Label**: The visible text "Inspired by Project Cybersyn".
- **Check_Command**: The command `npm run check`.
- **Known_Failures**: The 7 failures that Check_Command reports from the paused synth task 13.2. They are unrelated to this spec.
- **Contrast_Ratio**: The WCAG relative luminance ratio between two colours.

## Requirements

### Requirement 1: Theme tokens

**User Story:** As a developer, I want one set of CRT theme tokens, so that every Cyberstride_View panel shares the same palette.

#### Acceptance Criteria

1. THE Shell SHALL define Theme_Tokens for background, panel, border, text, muted text, action, advisory and calm colours in `src/index.css`.
2. THE Theme_Tokens SHALL use a dark CRT background, amber for the action colour and phosphor green for the calm colour.
3. THE Theme_Tokens SHALL keep the advisory colour distinct in hue from both the amber action colour and the green calm colour.
4. THE Shell SHALL use the system monospace font stack for teletype text and SHALL load no external font.
5. THE Shell SHALL use no gradient in any style rule.
6. WHILE no signal is active, THE Cyberstride_View SHALL show calm-coloured status indicators and no action-coloured element.

### Requirement 2: Contrast and non-colour meaning

**User Story:** As a user with low vision, I want readable text and cues that do not depend on colour, so that I can read the dashboard.

#### Acceptance Criteria

1. THE Shell SHALL render every text and background pairing with a Contrast_Ratio of at least 4.5:1.
2. THE Shell SHALL render every border, switch edge and focus ring that conveys state against its neighbouring colour with a Contrast_Ratio of at least 3:1.
3. THE Signal_Queue SHALL keep the kind text label, tier text label and kind shape on every Signal_Card.
4. THE Facility_Grid SHALL keep its text labels, action-count badge and hex outline styles that differ by tier.
5. THE Shell SHALL keep every button, select and range input at least 44 px high and 44 px wide.
6. THE Shell SHALL keep a visible keyboard focus ring on every interactive element.

### Requirement 3: Reduced motion and calm behaviour

**User Story:** As a user who prefers less motion, I want a static display, so that the theme causes no discomfort.

#### Acceptance Criteria

1. WHERE the user agent reports `prefers-reduced-motion: reduce`, THE Shell SHALL show a static treatment with no animation and no transition.
2. THE Shell SHALL define no flicker, blink or scanline animation.
3. THE Shell SHALL play no sound.
4. THE Shell SHALL use no emoji in visible text.

### Requirement 4: Honest labelling

**User Story:** As a viewer, I want the theme to claim only what is true, so that I am not misled about history.

#### Acceptance Criteria

1. THE Header SHALL display the Inspired_Label.
2. THE Shell SHALL display no visible text that states a year, a city or a historical claim about Project Cybersyn.
3. THE Shell SHALL display the Synthetic_Label at all times.

### Requirement 5: Teletype signal log

**User Story:** As an operator, I want the signal queue to read like a teletype alert log, so that the Cyberstride_View has a distinct look.

#### Acceptance Criteria

1. THE Signal_Queue SHALL render each Signal_Card in monospaced type as a log line or block.
2. THE Signal_Queue SHALL show on each Signal_Card the same fields in the same order as before: kind label with shape, tier label, facility, commodity, stock cover and raised period.
3. THE Signal_Queue SHALL keep each Signal_Card as a `button` with `aria-pressed`.
4. THE Signal_Queue SHALL keep the order and the content of the `cards` prop.
5. WHEN the `cards` prop is empty, THE Signal_Queue SHALL show the `emptyText` prop in the same log frame.

### Requirement 6: Physical-style controls

**User Story:** As an operator, I want tactile controls, so that the Header feels like hardware.

#### Acceptance Criteria

1. THE Header SHALL render the Play_Toggle as a track and a knob drawn with CSS.
2. THE Play_Toggle SHALL remain a native `button` with `aria-pressed` and the visible text "Play" or "Pause".
3. WHEN the `playing` prop changes, THE Play_Toggle SHALL change the knob position and the visible text.
4. THE Header SHALL render the speed select and the Step button with a raised panel-hardware style.
5. THE Header SHALL keep every handler and prop it receives unchanged in meaning.

### Requirement 7: Side-by-side evaluation

**User Story:** As a reviewer, I want the Naive baseline and the Opsroom shown side by side, so that I can compare them at a glance.

#### Acceptance Criteria

1. WHEN the `missingText` prop is null, THE Evaluation_Panel SHALL render the Opsroom_Card and the Naive_Card side by side.
2. THE Naive_Card SHALL carry the visible title "Naive threshold dashboard" and a modern neutral style.
3. THE Opsroom_Card SHALL carry a visible title that names the Opsroom and use the CRT style.
4. THE Evaluation_Panel SHALL list in each card one row for each Metric_Row in the order of the `rows` prop.
5. THE Naive_Card SHALL show the Naive value of each Metric_Row and THE Opsroom_Card SHALL show the Opsroom value of each Metric_Row.
6. THE Evaluation_Panel SHALL show the `seedsText` prop and the `statement` prop.
7. IF the `missingText` prop is not null, THEN THE Evaluation_Panel SHALL show the `missingText` prop, the `seedsText` prop and the `statement` prop inside the framed panel.
8. WHILE the viewport is narrower than 720 px, THE Evaluation_Panel SHALL stack the two cards in one column.

### Requirement 8: Scope and verification

**User Story:** As a maintainer, I want the change limited to styling, so that the data path stays untouched.

#### Acceptance Criteria

1. THE Shell SHALL change only Allowed_Files.
2. THE Shell SHALL leave every Protected_File unchanged.
3. THE Shell SHALL leave every component prop type unchanged.
4. THE Shell SHALL show every value from the same props as before the change.
5. WHEN the final task finishes, THE Check_Command SHALL report no failure other than the Known_Failures.
6. IF the Check_Command reports a failure other than the Known_Failures, THEN THE implementer SHALL fix the cause inside Allowed_Files.
7. THE implementer SHALL report the Known_Failures and SHALL NOT fix them in this spec.
