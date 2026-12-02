# Requirements Document

## Introduction

Opsroom shows a comparison strip under the header, for the currently selected scenario, seed, and period. It shows, side by side, Opsroom's action-tier signals and the naive fixed-threshold tool's flags, computed from the same `Dataset` and the same reports visible up to the current period. For each injected fault label in the dataset it shows the first period (if any, up to the current period) at which each tool raised an action signal or flag on that label's series, plus each tool's running count of false action signals on series with no stockout fault. No new simulation engine is introduced: the Opsroom side reuses `useSimulation`'s existing `escalationHistory`, and the naive side calls the existing, unmodified `naiveFlagsAt`/`naiveFlagSweep` from `src/synth`.

Naive thresholds are read from the stored evaluation JSON's `chosen.naiveThresholds` field through the existing evaluation source, not hard-coded. If that field is missing or invalid, the strip states plainly that naive thresholds are unavailable and shows no naive numbers; it never silently falls back to a default.

## Glossary

- **Comparison_Strip**: The new UI region under the header showing the Opsroom-vs-naive comparison for the current scenario, seed, and period.
- **Series**: One facility/commodity pair, identified by `facilityId` and `commodityId`.
- **Action_Signal**: A Cyberstride `Signal` with `tier === 'action'`.
- **Naive_Flag**: A `NaiveFlag` returned by `naiveFlagsAt`/`naiveFlagSweep` (has `lowStock` and/or `highConsumption` true).
- **Fault_Label**: An entry in `Dataset.faultLabels` (`FaultLabel`), one of kinds `demandSurge`, `delayedResupply`, `silentFacility`, `oneOffSpike`.
- **Eligible_Series**: A Series with no Fault_Label at all (Clean_Series) or whose only Fault_Label is `oneOffSpike` (Spike_Series), matching the eligibility set `evaluate.ts` uses for false-action counting.
- **False_Action_Signal**: An Action_Signal (Opsroom) or a Naive_Flag (naive) raised in some period on an Eligible_Series.
- **First_Action_Period**: For a given tool and Fault_Label's Series, the smallest period `p` with `0 <= p <= currentPeriod` at which that tool raised an Action_Signal or Naive_Flag on that Series, or `null` if none exists yet.
- **Naive_Thresholds**: The `{ naiveStockLevel, naiveConsumptionLimit }` pair read from `chosen.naiveThresholds` in the evaluation JSON.
- **Current_Period**: The period the Opsroom simulation has scrubbed or played to (`sim.period`).

## Requirements

### Requirement 1: Naive threshold parsing

**User Story:** As a developer, I want the naive thresholds used by the Comparison_Strip to come from the stored evaluation results, so that the strip never silently invents numbers that disagree with the tuned configuration.

#### Acceptance Criteria

1. THE Comparison_Strip SHALL read Naive_Thresholds from the `chosen.naiveThresholds` field of the parsed evaluation JSON.
2. IF the evaluation JSON is absent, fails to parse, or `chosen.naiveThresholds` is missing or has a non-finite `naiveStockLevel` or `naiveConsumptionLimit`, THEN THE Comparison_Strip SHALL display the message "Naive thresholds unavailable" and SHALL omit all naive-side numbers from the Comparison_Strip.
3. THE Comparison_Strip SHALL NOT substitute `defaultSynthConfig.naiveStockLevel` or `defaultSynthConfig.naiveConsumptionLimit` when Naive_Thresholds are unavailable.
4. WHEN Naive_Thresholds are available, THE Comparison_Strip SHALL build a `SynthConfig` for naive evaluation by overriding only `naiveStockLevel` and `naiveConsumptionLimit` on the scenario's existing synth config via `buildSynthConfig`.

### Requirement 2: Opsroom action signals for the current period

**User Story:** As an Opsroom user, I want to see Opsroom's action signals for the current period without a second simulation engine, so that the comparison stays consistent with what the rest of the screen shows.

#### Acceptance Criteria

1. THE Comparison_Strip SHALL derive Opsroom's per-period action signals from the existing `escalationHistory` entries already held by `useSimulation`, filtered to `period <= Current_Period`.
2. THE Comparison_Strip SHALL NOT create any new ingestion, state machine, or Cyberstride evaluation path to produce Opsroom signals.
3. WHEN the Current_Period is scrubbed backward, THE Comparison_Strip SHALL recompute its Opsroom-side figures using only `escalationHistory` entries with `period <= Current_Period`.

### Requirement 3: Naive flags for the current period

**User Story:** As an Opsroom user, I want to see the naive tool's flags for the current period computed the same way the evaluation harness computes them, so the two tools are compared on equal terms.

#### Acceptance Criteria

1. WHEN Naive_Thresholds are available, THE Comparison_Strip SHALL compute naive flags for the current Dataset and the naive `SynthConfig` using `naiveFlagSweep`, reading only Reports at or before each period.
2. THE Comparison_Strip SHALL NOT modify, wrap with mutation, or fork the implementation of `naiveFlagsAt`, `naiveFlagSweep`, or `validateSynthConfig` in `src/synth`.
3. WHILE the Dataset and the naive `SynthConfig` (`naiveStockLevel`, `naiveConsumptionLimit`, plus the fields `naiveFlagSweep` depends on) are unchanged, THE Comparison_Strip SHALL reuse a single computed naive sweep rather than recomputing it per period.
4. WHEN the Dataset, seed, or Naive_Thresholds change, THE Comparison_Strip SHALL recompute the naive sweep.

### Requirement 4: Per-fault-label first action period

**User Story:** As an Opsroom user, I want to see, for every injected fault, which period each tool first flagged it, so I can compare detection timing without reading raw signal logs.

#### Acceptance Criteria

1. FOR each Fault_Label in the Dataset, THE Comparison_Strip SHALL show the Fault_Label's facility, commodity, kind, and `firstAffectedPeriod`, and, WHERE the kind is `delayedResupply`, SHALL also show `stockoutPeriod`.
2. FOR each Fault_Label and each tool (Opsroom, naive), THE Comparison_Strip SHALL show that tool's First_Action_Period for the Fault_Label's Series, counting from period 0 (not only from `firstAffectedPeriod`), consistent with how `evaluate.ts` scans from period 0 for early-warning signals.
3. IF a tool has not raised an Action_Signal or Naive_Flag on a Fault_Label's Series at any period from 0 to Current_Period, THEN THE Comparison_Strip SHALL display "none yet" for that tool's First_Action_Period.
4. WHILE the Current_Period advances, THE Comparison_Strip SHALL keep a previously found First_Action_Period unchanged (monotone: once set for a period `p`, it stays `p` as later periods are ingested).
5. IF Naive_Thresholds are unavailable, THEN THE Comparison_Strip SHALL display "naive thresholds unavailable" in place of the naive First_Action_Period for every Fault_Label.

### Requirement 5: Running false-action counts

**User Story:** As an Opsroom user, I want a running count of each tool's False_Action_Signals, so I can see how much non-fault noise each tool produces as the scenario plays out.

#### Acceptance Criteria

1. THE Comparison_Strip SHALL compute, for each tool, a running count of False_Action_Signals across all periods from 0 to Current_Period, counting one occurrence per Eligible_Series per period in which that tool raised at least one Action_Signal or Naive_Flag on that Series, matching the per-period, per-series counting `evaluate.ts` uses for `falseActionPerPeriod`.
2. WHERE a single Naive_Flag has both `lowStock` and `highConsumption` true on the same Series in the same period, THE Comparison_Strip SHALL count it once toward that tool's running false-action count for that period, not twice.
3. WHILE the Current_Period advances, THE Comparison_Strip SHALL report a running false-action count for each tool that is non-decreasing.
4. THE Comparison_Strip SHALL label the running false-action count "False action signals (series with no stockout fault)" or equivalent neutral wording, and SHALL NOT use the term "false alarm".
5. IF Naive_Thresholds are unavailable, THEN THE Comparison_Strip SHALL omit the naive running false-action count and display "naive thresholds unavailable" in its place.

### Requirement 6: Neutral, accessible presentation

**User Story:** As an Opsroom user, I want the comparison presented calmly and accessibly, so the strip matches the rest of the interface and does not imply either tool is better.

#### Acceptance Criteria

1. THE Comparison_Strip SHALL use neutral, "observed" wording for both tools and SHALL NOT state or imply that either tool performs better than the other.
2. THE Comparison_Strip SHALL render as an accessible table or list with text headers (`scope="col"`/`scope="row"` as applicable) and SHALL NOT convey any distinction using colour alone.
3. THE Comparison_Strip SHALL be placed in the document immediately after the Header and before the existing panels.
4. THE Comparison_Strip SHALL render in a single column WHEN the viewport is narrow, consistent with the existing `.eval-cards` narrow-viewport behaviour.
5. THE Comparison_Strip SHALL NOT include sound, animation beyond the existing reduced-motion rules, or gradients.
6. THE Comparison_Strip SHALL keep the text "Synthetic data. Not clinical advice." visible on screen.
7. WHERE the Comparison_Strip references the Cybersyn inspiration, THE Comparison_Strip SHALL use the word "inspired" and SHALL NOT state historical specifics as fact.

### Requirement 7: No changes to protected modules

**User Story:** As the project owner, I want the comparison feature built without touching the core simulation or synth code, so existing behaviour and tests stay stable.

#### Acceptance Criteria

1. THE implementation SHALL NOT modify any file under `src/core/` or `src/synth/`, `package.json`, `tsconfig*.json`, `vite.config.ts`, or `eslint.config.js`.
2. THE implementation SHALL import `src/synth` exports read-only (no local re-implementation of `naiveFlagsAt`, `naiveFlagSweep`, or the `evaluate.ts` false-action/eligibility/early-detection definitions).
3. THE implementation SHALL place all new pure comparison logic in a new file `src/opsroom/comparison.ts` containing no React import.
4. THE implementation SHALL place the new UI in a new component `src/opsroom/ComparisonStrip.tsx`, wired from `src/App.tsx`.
