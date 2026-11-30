# Requirements Document

## Introduction

The Opsroom shell is the first build step of the Opsroom interface (`docs/opsroom-ui-brief.md`, section 8 step 1). It delivers the theme tokens, the header with simulation controls, the `useSimulation` hook with its pure simulation functions, and the scenario presets. It contains no panels. The hex grid, signal queue, detail panel, quiet summary, ticker and evaluation panel are out of scope. All data is synthetic.

## Glossary

- **Shell**: The React app in `src/App.tsx` that renders the Header and the Placeholder_Area.
- **Header**: The top region with title, labels, controls, scrubber and period display.
- **Placeholder_Area**: The quiet main area below the Header that states the panels come next.
- **Simulation**: The pure state in `src/opsroom/simulation.ts`: a Dataset, a current period, and a core State holding the ingested reports.
- **Simulation_Hook**: `useSimulation` in `src/opsroom/useSimulation.ts`, the thin React wrapper that owns the Simulation and the playback timer.
- **Scenario**: One of Calm, Demand surge, Delayed resupply, Silent facility, One-off spike.
- **Scenario_Preset**: The fault counts a Scenario applies through `buildSynthConfig`.
- **Seed**: An integer from 101 to 120 passed to `generate`.
- **Dataset**: The value returned by `generate`.
- **Last_Period**: `periodCount - 1` of the Dataset.
- **Current_Period**: The 0-based period index the Shell displays and reads signals for.
- **Theme_Tokens**: The CSS variables defined in `src/index.css`.
- **Synthetic_Label**: The text "Synthetic data. Not clinical advice."

## Requirements

### Requirement 1: Theme

**User Story:** As a viewer, I want a calm dark theme with accessible defaults, so that the screen is quiet and readable.

#### Acceptance Criteria

1. THE Theme_Tokens SHALL define CSS variables for background `#0E1317`, panel `#151C22`, border `#26323B`, text `#E9EEF1`, muted text `#A3B0BA`, action `#F5B942`, advisory `#8FB4D9` and calm `#6CCBC1`.
2. THE Shell SHALL use a system font stack and SHALL issue no external font requests.
3. THE Theme_Tokens SHALL give every text and background pairing used by the Shell a contrast ratio of at least 4.5:1.
4. WHEN an interactive element receives keyboard focus, THE Shell SHALL display a visible focus ring.
5. THE Shell SHALL give every interactive element a target size of at least 44 px by 44 px.
6. WHERE the user agent reports `prefers-reduced-motion: reduce`, THE Shell SHALL suppress animations and transitions.
7. THE Shell SHALL contain no Vite starter styles or starter content in `src/index.css`, `src/App.css` or `src/App.tsx`.

### Requirement 2: Header

**User Story:** As a viewer, I want a header with the title, the data label and the simulation controls, so that I can drive the simulation.

#### Acceptance Criteria

1. THE Header SHALL display the title "OPSROOM", the text "LGA demo" and the Synthetic_Label.
2. THE Header SHALL display the Synthetic_Label in every state of the Shell.
3. THE Header SHALL provide a Scenario select with the options Calm, Demand surge, Delayed resupply, Silent facility and One-off spike.
4. THE Header SHALL provide a Seed select with the options 101 to 120, with 101 selected by default.
5. THE Header SHALL provide a Play/Pause toggle, a Step button and a Speed select with the options 1x, 2x and 4x.
6. THE Header SHALL provide a scrubber with range 0 to Last_Period.
7. THE Header SHALL display the period as "Period NNN / MMM", where NNN is the Current_Period zero-padded to 3 digits and MMM is periodCount zero-padded to 3 digits.
8. THE Header SHALL give every control a text label and make every control operable with the keyboard alone.
9. THE Placeholder_Area SHALL state that the panels come next and SHALL display no alert styling.

### Requirement 3: Pure simulation

**User Story:** As a developer, I want the simulation logic in pure functions, so that I can test it in Vitest's node environment.

#### Acceptance Criteria

1. THE Simulation SHALL build its Dataset with `generate(seed, buildSynthConfig(preset))` using the Scenario_Preset for the chosen Scenario.
2. WHEN a Simulation is initialised, THE Simulation SHALL set Current_Period to 0 and ingest the reports of period 0.
3. WHEN the Simulation advances to a period beyond the highest ingested period, THE Simulation SHALL ingest the reports of every not-yet-ingested period in ascending order up to that period.
4. WHEN the Simulation moves to a period at or below the highest ingested period, THE Simulation SHALL set Current_Period without ingesting reports.
5. THE Simulation SHALL keep Current_Period within 0 to Last_Period, clamping requested periods outside that range.
6. THE Simulation SHALL return signals equal to `signalsAt(state, Current_Period, defaultConfig)`, where state holds only reports ingested up to the highest ingested period.
7. WHEN the Seed or Scenario changes, THE Simulation SHALL regenerate the Dataset and reset Current_Period to 0.

### Requirement 4: Playback

**User Story:** As a viewer, I want to play, step and scrub the simulation, so that I can watch the data unfold.

#### Acceptance Criteria

1. THE Simulation_Hook SHALL expose the Current_Period, periodCount, the signals for the Current_Period, the Dataset, playing, speed, and the actions play, pause, step, setSpeed, scrubTo, setScenario and setSeed.
2. WHILE playing is true, THE Simulation_Hook SHALL advance Current_Period by 1 on each timer tick, with the tick interval shortened in proportion to the speed.
3. WHEN Current_Period reaches Last_Period while playing, THE Simulation_Hook SHALL set playing to false.
4. WHEN step is invoked, THE Simulation_Hook SHALL advance Current_Period by 1 unless Current_Period equals Last_Period.
5. WHEN scrubTo is invoked with an earlier period, THE Simulation_Hook SHALL read signals for that past period.
6. WHEN setScenario or setSeed is invoked, THE Simulation_Hook SHALL set playing to false.
7. WHEN the Shell unmounts, THE Simulation_Hook SHALL clear its timer.

### Requirement 5: Scenario presets

**User Story:** As a viewer, I want scenario presets, so that I can pick a fault type without editing the generator.

#### Acceptance Criteria

1. THE Scenario_Preset for Calm SHALL set surgeCount, delayCount, silentCount and spikeCount to 0.
2. THE Scenario_Preset for Demand surge SHALL set surgeCount to 1 and the other three fault counts to 0.
3. THE Scenario_Preset for Delayed resupply SHALL set delayCount to 1 and the other three fault counts to 0.
4. THE Scenario_Preset for Silent facility SHALL set silentCount to 1 and the other three fault counts to 0.
5. THE Scenario_Preset for One-off spike SHALL set spikeCount to 1 and the other three fault counts to 0.
6. THE Scenario_Preset SHALL leave the grid at 12 facilities, 4 commodities and 90 periods.
7. THE Scenario_Preset SHALL carry a plain-text label for display.

### Requirement 6: Boundaries

**User Story:** As the maintainer, I want the shell to respect the architecture boundaries, so that the UI never computes domain results.

#### Acceptance Criteria

1. THE `src/opsroom` code SHALL import from `src/core` only `emptyState`, `ingest`, `signalsAt`, `defaultConfig` and types.
2. THE `src/opsroom` code SHALL import from `src/synth` only `generate`, `buildSynthConfig`, `defaultSynthConfig` and types.
3. THE `src/opsroom` code SHALL compute no statistics, urgency or escalation.
4. THE shell change SHALL add no dependency and SHALL leave `src/core`, `src/synth`, `package.json`, `tsconfig*.json`, `vite.config.ts` and `eslint.config.js` unchanged.
5. WHEN `npm run check` runs after the shell change, THE project SHALL pass test, build and lint.
