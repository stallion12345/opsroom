# Requirements Document

## Introduction

The Scenario Stress-Test adds an interactive control bar to the Opsroom interface. It has two preset buttons ("Simulate Delayed Resupply" and "Inject Demand Spike") and a "Reset Series" button. Choosing a preset generates one deterministic synthetic stock and consumption series from a fixed seed, then plays that series period by period through two detectors on the frontend: the Cyberstride statistical filter and the Naive threshold detector. The interface shows the exact period at which each detector first raises an alert, and writes a teletype explanation for each alert. A viewer can compare how each detector behaves during normal safety-stock dips and during real anomalies.

The feature reports what each detector actually does. The published held-out results show a false action rate of 0.1436 for Cyberstride and 0.0141 for Naive, both with recall 1.0, and a mean lead time of 7.8 periods for Cyberstride and 2.6833 for Naive. The stress-test does not script, select, or hard-code outcomes in favour of either detector.

All data is synthetic. Output is not clinical advice. The feature is inspired by Stafford Beer's Project Cybersyn. Files in `src/synth/` are imported read-only. The locked files `docs/evaluation-results.md` and `src/synth/evaluation-results.json` are never written.

## Glossary

- **Opsroom**: The React interface in `src/opsroom/`.
- **Stress_Test_Bar**: The control bar that holds the two preset buttons and the Reset button.
- **Preset**: One of two named scenarios, "Delayed Resupply" or "Demand Spike".
- **Scenario_Series**: The ordered list of reports (stock, received, consumed per period) generated for one Preset from a fixed seed.
- **Scenario_Generator**: The pure function that builds a Scenario_Series from a Preset and a fixed seed, using the seeded random generator and the read-only synth generator.
- **Cyberstride_Detector**: The statistical filter in `src/core/` run with alpha 0.1, kSigma 3, persistK 3 and the other values in the selected core config of the results JSON.
- **Naive_Detector**: The threshold detector that raises an alert when stock is below 30 or consumption is above 60.
- **Alert**: A signal that a detector raises for the Scenario_Series. For Cyberstride_Detector this is an action signal. For Naive_Detector this is a flag.
- **Alert_Period**: The integer period index at which a detector first raises an Alert on the Scenario_Series.
- **Playback**: The period-by-period feeding of the Scenario_Series to both detectors.
- **Teletype_Log**: The scrolling text log in the interface where each explanation line is written.
- **Locked_Files**: `docs/evaluation-results.md` and `src/synth/evaluation-results.json`.
- **Scenario_Seed**: The fixed integer seed constant used to generate each Scenario_Series.
- **Selected_Parameters**: Cyberstride alpha 0.1, kSigma 3, persistK 3, and Naive stock level 30 and consumption limit 60, as recorded in the results JSON.

## Requirements

### Requirement 1: Control bar

**User Story:** As a viewer, I want a control bar with preset and reset buttons, so that I can start and clear a stress-test with one click.

#### Acceptance Criteria

1. THE Opsroom SHALL display the Stress_Test_Bar containing a button labelled "Simulate Delayed Resupply", a button labelled "Inject Demand Spike", and a button labelled "Reset Series".
2. WHEN a viewer activates a preset button, THE Stress_Test_Bar SHALL start Playback of the Scenario_Series for that Preset from period 0.
3. WHILE Playback is running, THE Stress_Test_Bar SHALL mark the active preset button as pressed using the `aria-pressed` attribute and a visible text indicator.
4. WHEN a viewer activates a preset button while a Playback is running, THE Stress_Test_Bar SHALL discard the running Playback and start Playback of the newly chosen Preset from period 0.
5. THE Opsroom SHALL display the text "Synthetic data. Not clinical advice." in view whenever the Stress_Test_Bar is displayed.

### Requirement 2: Deterministic scenario generation

**User Story:** As a viewer, I want each scenario to be the same every time, so that I can repeat a run and get the same result.

#### Acceptance Criteria

1. THE Scenario_Generator SHALL be a pure function of the Preset and the Scenario_Seed, with no use of `Math.random`, `Date`, timers, or the DOM.
2. WHEN the Scenario_Generator is called twice with the same Preset and Scenario_Seed, THE Scenario_Generator SHALL return deeply equal Scenario_Series.
3. THE Scenario_Generator SHALL use a distinct fixed Scenario_Seed constant for each Preset and SHALL define those constants in one named location.
4. WHEN the Preset is "Delayed Resupply", THE Scenario_Generator SHALL produce a Scenario_Series in which a scheduled delivery is withheld and stock declines to 0.
5. WHEN the Preset is "Demand Spike", THE Scenario_Generator SHALL produce a Scenario_Series in which consumption rises above the baseline demand for at least one period.
6. THE Scenario_Generator SHALL include normal safety-stock dips between deliveries in each Scenario_Series, using the generator's unmodified normal replenishment cycle.
7. THE Scenario_Generator SHALL produce a Scenario_Series whose reports satisfy the stock balance rule: stock equals previous stock plus received minus consumed.
8. THE Scenario_Generator SHALL NOT modify any file in `src/synth/`, and SHALL import from `src/synth/` as read-only.
9. IF the read-only synth generator cannot produce a Scenario_Series for a Preset and Scenario_Seed, THEN THE Scenario_Generator SHALL return a descriptive error and THE Opsroom SHALL display that error in the Teletype_Log.

### Requirement 3: Detectors run on the actual series

**User Story:** As a viewer, I want both detectors to process the real series, so that what I see is what each tool actually does.

#### Acceptance Criteria

1. WHEN Playback advances to period p, THE Stress_Test_Bar SHALL feed the report for period p to both the Cyberstride_Detector and the Naive_Detector.
2. THE Cyberstride_Detector SHALL run with the Selected_Parameters from the results JSON, read at build time through the existing evaluation source.
3. THE Naive_Detector SHALL run with stock level 30 and consumption limit 60.
4. THE Scenario_Series feature SHALL compute Alerts only by running the unmodified detector functions, with no scripted, cherry-picked, or hard-coded Alert, Alert_Period, or outcome for either detector.
5. THE Scenario_Series feature SHALL feed both detectors the same Scenario_Series with the same reports in the same order.
6. THE Cyberstride_Detector and Naive_Detector computations SHALL remain pure and SHALL NOT mutate the Scenario_Series.
7. IF the Selected_Parameters cannot be read from the results JSON, THEN THE Opsroom SHALL display an error in the Teletype_Log and SHALL NOT start Playback.

### Requirement 4: Real-time playback

**User Story:** As a viewer, I want the series to play out over time, so that I can watch each detector react as the periods advance.

#### Acceptance Criteria

1. WHILE Playback is running, THE Opsroom SHALL advance one period per interval of 500 milliseconds.
2. WHEN Playback reaches the last period of the Scenario_Series, THE Opsroom SHALL stop advancing and keep the final state displayed.
3. WHILE Playback is running, THE Opsroom SHALL display the current period index and the stock and consumption values for that period.
4. WHERE the viewer's system requests reduced motion, THE Opsroom SHALL show each period step without animated transitions.
5. THE Opsroom SHALL perform Playback timing only in `src/opsroom/`, and THE core detectors SHALL receive the period as an integer parameter.

### Requirement 5: Alert period display

**User Story:** As a viewer, I want to see the exact period each tool raises an alert, so that I can compare their timing.

#### Acceptance Criteria

1. WHEN the Cyberstride_Detector raises its first Alert on the Scenario_Series, THE Opsroom SHALL display the Alert_Period for Cyberstride as "Cyberstride alert: period N", where N is the integer period index.
2. WHEN the Naive_Detector raises its first Alert on the Scenario_Series, THE Opsroom SHALL display the Alert_Period for Naive as "Naive alert: period N", where N is the integer period index.
3. WHILE a detector has raised no Alert at the current period, THE Opsroom SHALL display "no alert yet" for that detector.
4. WHEN Playback ends and a detector raised no Alert, THE Opsroom SHALL display "no alert raised" for that detector.
5. THE Alert_Period displayed for a detector SHALL equal the lowest period index at which that detector raises an Alert on the Scenario_Series.
6. WHERE both detectors have raised an Alert, THE Opsroom SHALL display the difference in periods between the two Alert_Periods as a signed integer with the detector order stated in text.
7. THE Opsroom SHALL display each detector's Alert count so far, including Alerts raised on safety-stock dips, so that all observed alerts are visible and not only the first one.

### Requirement 6: Teletype explanation log

**User Story:** As a viewer, I want a plain-language log line for each alert, so that I understand why each tool raised it.

#### Acceptance Criteria

1. WHEN a detector raises an Alert at period p, THE Teletype_Log SHALL append one line that names the detector, the period p, and the signal kind or flag type.
2. WHEN the Cyberstride_Detector raises an Alert, THE Teletype_Log line SHALL state the observed value and the band or condition that produced the Alert, using the explanation data the core returns.
3. WHEN the Naive_Detector raises an Alert, THE Teletype_Log line SHALL state the observed value and the threshold, 30 or 60, that the value crossed.
4. THE Teletype_Log SHALL render lines in a monospace font in the existing CRT theme, and SHALL expose new lines to assistive technology through the existing Announcer using a polite live region.
5. WHEN the viewer activates Reset Series, THE Teletype_Log SHALL clear the stress-test lines.
6. THE Teletype_Log SHALL describe each observed Alert neutrally, using the words "raised", "observed", and the detector name.

### Requirement 7: Reset

**User Story:** As a viewer, I want to reset the series, so that I can return to a clean state and run another scenario.

#### Acceptance Criteria

1. WHEN the viewer activates "Reset Series", THE Stress_Test_Bar SHALL stop Playback and clear the Scenario_Series, both detector states, all Alert_Periods, and the Alert counts.
2. WHEN the viewer activates "Reset Series", THE Opsroom SHALL restore the stress-test display to the same state it had before any preset was chosen.
3. WHEN the viewer activates a preset after a reset, THE Opsroom SHALL produce the same Alerts and Alert_Periods as the first run of that Preset.
4. WHEN the viewer activates "Reset Series" while no Playback exists, THE Stress_Test_Bar SHALL leave the stress-test display unchanged.
5. WHEN the viewer activates "Reset Series", THE Opsroom SHALL leave the existing Opsroom simulation, including its Play/Pause state, facility grid, and signal queue, unchanged.

### Requirement 8: Honest labelling

**User Story:** As a viewer, I want labels that describe what happened without taking sides, so that I can judge the tools for myself.

#### Acceptance Criteria

1. THE Opsroom SHALL label the stress-test output with the words "observed alerts" and SHALL NOT state or imply that the Cyberstride_Detector avoids false alarms.
2. THE Opsroom SHALL NOT label any Alert as a false alarm or a correct alarm unless that label derives from the fault label of the Scenario_Series.
3. THE Opsroom SHALL display beside the stress-test results the text: "Held-out evaluation: Cyberstride false action rate 0.1436, Naive 0.0141; recall 1.0 for both; mean lead time 7.8 periods and 2.68 periods."
4. THE Opsroom SHALL read the figures in the held-out evaluation text of criterion 3 from the results JSON through the existing evaluation source, and SHALL NOT type those figures as literals in the interface.
5. THE Opsroom SHALL state that a single scenario run is one example and does not replace the held-out evaluation.
6. THE Opsroom SHALL describe the feature as "inspired by" Project Cybersyn and SHALL NOT state historical specifics about Project Cybersyn.
7. THE Opsroom SHALL NOT present any Alert, flag, or consumption rise as clinical advice or a diagnosis.

### Requirement 9: Locked files and read-only imports

**User Story:** As the project owner, I want the locked results and generator to stay untouched, so that the published evaluation remains valid.

#### Acceptance Criteria

1. THE Stress_Test_Bar feature SHALL NOT write, overwrite, or delete any file in `src/synth/`.
2. THE Stress_Test_Bar feature SHALL NOT write, overwrite, or delete the Locked_Files.
3. WHEN the feature's build, test, or lint commands run, THE project SHALL leave the byte content of the Locked_Files and of every file in `src/synth/` unchanged.
4. THE feature SHALL NOT change `package.json`, any `tsconfig*.json`, `vite.config.ts`, or `eslint.config.js`.
5. THE feature SHALL place all tunable numbers, including the playback interval and the Scenario_Seed values, in `src/core/config.ts` or in a single named constants location in `src/opsroom/`, and SHALL NOT define thresholds elsewhere.

### Requirement 10: Accessibility and theme

**User Story:** As a viewer with accessibility needs, I want the control bar to be readable and operable, so that I can use it with a keyboard, a screen reader, or reduced motion.

#### Acceptance Criteria

1. THE Stress_Test_Bar SHALL render each button with a target size of at least 44 by 44 CSS pixels.
2. THE Stress_Test_Bar SHALL render all text and control boundaries with a contrast ratio of at least 4.5:1 against their background.
3. WHEN a button in the Stress_Test_Bar has keyboard focus, THE Opsroom SHALL display a visible focus ring.
4. THE Opsroom SHALL convey the state of each detector (no alert yet, alert raised, no alert raised) with text and a shape, and not by color alone.
5. THE Opsroom SHALL render the Stress_Test_Bar without sound and without gradients, using the existing CRT theme in `src/index.css` and `src/App.css`.
6. WHERE the viewer's system requests reduced motion, THE Opsroom SHALL disable any animation or blinking in the Stress_Test_Bar and the Teletype_Log.

### Requirement 11: Correctness properties and verification

**User Story:** As a developer, I want property-based tests for the stress-test, so that regressions in determinism, alert timing, reset, and file safety are caught.

#### Acceptance Criteria

1. FOR ALL Presets, calling the Scenario_Generator twice with the same Scenario_Seed SHALL produce deeply equal Scenario_Series (determinism property).
2. FOR ALL generated Scenario_Series, the Alert_Period of each detector SHALL equal the minimum period at which that detector run over the whole series raises an Alert, and SHALL be undefined when it raises none (first-alert property).
3. FOR ALL generated Scenario_Series, running a detector over the first k periods SHALL produce the same Alerts as the first k periods of a run over the full series (prefix property).
4. FOR ALL playback states, applying Reset Series then a Preset SHALL produce the same state as applying the Preset from the initial state (reset property).
5. FOR ALL playback states, applying Reset Series twice SHALL produce the same state as applying it once (idempotence property).
6. FOR ALL generated Scenario_Series, every report SHALL satisfy the stock balance rule, within the configured balance tolerance (invariant property).
7. FOR ALL generated Scenario_Series, the inputs to the Cyberstride_Detector and Naive_Detector SHALL be deeply equal before and after the run (no-mutation property).
8. WHEN the test suite runs, THE test suite SHALL verify that the byte content of the Locked_Files and the files in `src/synth/` is identical before and after the stress-test code and tests run.
9. WHEN the feature is complete, THE project SHALL pass `npm run check` and the report SHALL state the real test, build, and lint counts.
10. THE test suite SHALL NOT assert that either detector outperforms the other on a Scenario_Series.
