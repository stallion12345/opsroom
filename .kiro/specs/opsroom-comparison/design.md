# Design Document: opsroom-comparison

## Overview

The Comparison_Strip is a new section rendered between `Header` and the existing `main.panels` in `App.tsx`. It shows, for the current scenario/seed/period:

1. A naive-thresholds status line (available, with the two numbers; or "Naive thresholds unavailable").
2. Per-fault-label rows: facility, commodity, kind, `firstAffectedPeriod` (and `stockoutPeriod` for `delayedResupply`), and each tool's First_Action_Period up to the current period.
3. A running false-action count per tool, up to the current period.

All derivation logic lives in a new pure module, `src/opsroom/comparison.ts` (no React import). The only new React code is `src/opsroom/ComparisonStrip.tsx`, which takes already-computed view data as props, plus small wiring in `App.tsx`.

No new simulation engine, no new ingestion path, and no changes to `src/core` or `src/synth`. The Opsroom side reuses `useSimulation`'s `escalationHistory` (already one `Observation` per ingested period). The naive side calls the unmodified `naiveFlagSweep` from `src/synth/naive.ts`.

Language: TypeScript (dominant language in this workspace; strict mode, no semicolons, single quotes, 2-space indent, extensionless relative imports, per project convention).

## Definitions carried over unchanged from `src/synth/evaluate.ts`

These are reused, not reinvented:

- **Eligible_Series** = Clean_Series (no `FaultLabel` at all) ∪ Spike_Series (whose only `FaultLabel` kind is `oneOffSpike`). Mirrors `seriesSetsOf` in `evaluate.ts`.
- **False-action counting** mirrors `falseActionPerPeriod` in `evaluate.ts`: for each period, for each Eligible_Series, the tool contributes **at most one** count if it raised at least one Action_Signal (Opsroom) or at least one Naive_Flag (naive) on that Series in that period — not one count per signal/kind. This directly resolves the "double-condition flag" question: a `NaiveFlag` with both `lowStock` and `highConsumption` true still counts once per Series per period, matching `falseKeys.add(key)` (a `Set`) in `evaluate.ts`.
- **Early/first-period scanning** mirrors `evaluateSeed`'s stockout lead-time scan, which iterates periods from `0` (not from `firstAffectedPeriod`). First_Action_Period therefore also scans from period `0`.

## Decisions

| # | Decision | Default chosen | Rationale |
|---|---|---|---|
| D1 | First_Action_Period starts scanning at period 0, including periods before `firstAffectedPeriod` | Scan from 0 | Matches `evaluate.ts`'s early-detection scan, which starts at `p = 0`, not at the fault's start. A signal before the fault starts is still the "first" one observed and is informative (e.g. a false positive preceding a real fault). |
| D2 | Double-condition `NaiveFlag` (`lowStock && highConsumption`) false-action weight | Counts once per Series per period | Matches `evaluate.ts`'s `falseKeys` `Set`-based counting exactly. |
| D3 | Missing/invalid naive thresholds behaviour | Show "Naive thresholds unavailable"; omit all naive numbers; never fall back to `defaultSynthConfig` | Required by the user request; prevents silently showing numbers that disagree with the tuned config. |
| D4 | Source of naive thresholds | `chosen.naiveThresholds.{naiveStockLevel,naiveConsumptionLimit}` from the evaluation JSON, via a new pure parser in `src/opsroom` | The literal key `selectedNaive` does not exist in the JSON; `chosen.naiveThresholds` is the real field. `parseEvaluation` already ignores extra keys, so a sibling parser is added rather than changing it. |
| D5 | Cross-check field for false-action counts against `evaluate.ts` | Sum of `ToolMetrics.falseActionPerPeriod` across all periods (from `evaluateSeed`), not `falseActionSignalsTotal` | `falseActionSignalsTotal` counts individual signals/flags per kind (a `NaiveFlag` with both conditions contributes 2 there); `falseActionPerPeriod` counts per-Series-per-period presence (at most 1), which is the definition Requirement 5 asks for. Comparing against `falseActionSignalsTotal` would silently test the wrong definition. |
| D6 | Opsroom "action signal present on Series in period p" source | `escalationHistory[p].signals` filtered to `tier === 'action'` and grouped by `(facilityId, commodityId)` | `escalationHistory` already holds one `Observation` (`{ period, signals }`) per ingested period, exactly mirroring what `evaluate.ts`'s `cyberViews` builds per period from `signalsAt`. |
| D7 | Memoisation granularity for the naive sweep | One `naiveFlagSweep` call per `(dataset, naiveStockLevel, naiveConsumptionLimit)` triple, sliced by period for each period ≤ current | Avoids recomputing the full sweep on every period tick; `naiveFlagSweep` is already a single linear pass. |
| D8 | Placement and visual family | New `<section>` between `Header` and `<main className="panels">`, styled in the same CRT theme as `.evaluation`/`.eval-cards` (reuse class patterns, add new scoped classes under a `.comparison-strip` prefix) | Keeps visual consistency; avoids touching `.evaluation` rules used by `EvaluationPanel`. |

## Architecture

```
useSimulation (existing, unmodified)
        |
        v
App.tsx ---- builds ComparisonView via comparison.ts ----> ComparisonStrip.tsx
        |
        v
EvaluationPanel (existing, unmodified) + other panels (unmodified)
```

`comparison.ts` exposes pure functions; `App.tsx` calls them with data it already has (`sim.dataset`, `sim.escalationHistory`, `sim.period`, `sim.seed`, plus the already-loaded raw evaluation JSON).

## Components and Interfaces

### `src/opsroom/comparison.ts` (new, pure, no React import)

```ts
import type { Observation } from '../core/escalation'
import type { Signal } from '../core/types'
import type { SynthConfig } from '../synth/config'
import { buildSynthConfig } from '../synth/config'
import type { Dataset, FaultLabel } from '../synth/generate'
import { naiveFlagSweep } from '../synth/naive'
import type { NaiveFlag } from '../synth/naive'

export type NaiveThresholds = {
  readonly naiveStockLevel: number
  readonly naiveConsumptionLimit: number
}

export const NAIVE_UNAVAILABLE_TEXT = 'Naive thresholds unavailable'
export const FALSE_ACTION_LABEL =
  'False action signals (series with no stockout fault)'

// Reads only chosen.naiveThresholds from the already-parsed evaluation JSON
// shape. Returns null when the field is missing or either number is not
// finite. Never returns defaultSynthConfig's values.
export const parseNaiveThresholds = (raw: unknown): NaiveThresholds | null

// buildSynthConfig(scenarioOverrides) with naiveStockLevel/naiveConsumptionLimit
// replaced by `thresholds`. Throws only if buildSynthConfig itself would throw
// (invalid scenarioOverrides), which callers do not pass.
export const naiveConfigFor = (
  scenarioOverrides: Partial<SynthConfig>,
  thresholds: NaiveThresholds,
): SynthConfig

const seriesKey = (facilityId: string, commodityId: string): string

// One sweep per (dataset, config) pair. Index p holds naiveFlagSweep(...)[p].
export type NaiveSweep = ReadonlyArray<ReadonlyArray<NaiveFlag>>
export const computeNaiveSweep = (dataset: Dataset, config: SynthConfig): NaiveSweep
// => naiveFlagSweep(dataset, config) (direct passthrough; isolated here so App.tsx
//    can memoise on (dataset, config) without re-importing naive.ts directly)

export type SeriesPresence = {
  // true at period p if the tool raised >=1 action signal/flag on that series in p
  readonly byPeriod: ReadonlyArray<boolean>
}

// Builds per-series presence (Requirement 2, 3) for the Opsroom tool from
// escalationHistory entries with period <= currentPeriod.
export const opsroomPresenceBySeries = (
  escalationHistory: ReadonlyArray<Observation>,
  currentPeriod: number,
): ReadonlyMap<string, SeriesPresence>

// Builds per-series presence for the naive tool from a NaiveSweep, for
// periods 0..currentPeriod.
export const naivePresenceBySeries = (
  sweep: NaiveSweep,
  currentPeriod: number,
): ReadonlyMap<string, SeriesPresence>

// First_Action_Period (Requirement 4): minimum p in [0, currentPeriod] where
// presence.byPeriod[p] is true, or null. Also used for the monotonicity
// property: result at p1 <= p2 must equal result at p1 once non-null.
export const firstActionPeriod = (
  presence: SeriesPresence | undefined,
  currentPeriod: number,
): number | null

export type EligibleSets = {
  readonly eligible: ReadonlySet<string> // Clean_Series union Spike_Series keys
}

// Mirrors evaluate.ts's seriesSetsOf: Series with no FaultLabel, or whose only
// FaultLabel kind is 'oneOffSpike'.
export const eligibleSeriesOf = (dataset: Dataset): EligibleSets

// Running false-action count (Requirement 5): sum over periods 0..currentPeriod,
// over eligible series, of 1 if presence.byPeriod[p] is true else 0. One count
// per series per period regardless of how many signal kinds/flag conditions
// fired that period on that series (Decision D2).
export const runningFalseActionCount = (
  presenceBySeries: ReadonlyMap<string, SeriesPresence>,
  eligible: ReadonlySet<string>,
  currentPeriod: number,
): number

export type FaultLabelRow = {
  readonly label: FaultLabel
  readonly opsroomFirstActionPeriod: number | null
  readonly naiveFirstActionPeriod: number | null | 'unavailable'
}

// Builds one row per Dataset.faultLabels entry (Requirement 4).
export const faultLabelRows = (
  dataset: Dataset,
  opsroomPresence: ReadonlyMap<string, SeriesPresence>,
  naivePresence: ReadonlyMap<string, SeriesPresence> | null, // null when unavailable
  currentPeriod: number,
): ReadonlyArray<FaultLabelRow>

export type ComparisonView = {
  readonly naiveAvailable: boolean
  readonly thresholds: NaiveThresholds | null
  readonly rows: ReadonlyArray<FaultLabelRow>
  readonly opsroomFalseActionCount: number
  readonly naiveFalseActionCount: number | null // null when unavailable
}

// Top-level assembly used by App.tsx.
export const comparisonView = (
  dataset: Dataset,
  escalationHistory: ReadonlyArray<Observation>,
  naiveSweep: NaiveSweep | null, // null when thresholds unavailable
  currentPeriod: number,
): ComparisonView
```

Notes:
- `parseNaiveThresholds` follows the same `isRecord`/`field` own-property-only pattern already used in `evaluation.ts`, to stay consistent and avoid prototype-pollution-style bugs.
- `Signal` is imported only for typing `Observation['signals']`; `comparison.ts` still has zero React import, satisfying Requirement 7.3.

### `src/opsroom/ComparisonStrip.tsx` (new)

```tsx
export type ComparisonStripProps = {
  readonly view: ComparisonView
}

export const ComparisonStrip = ({ view }: ComparisonStripProps) => (/* ... */)
```

Renders:
- A `<section className="comparison-strip" aria-labelledby="comparison-heading">` with `<h2 id="comparison-heading">`.
- A status paragraph: thresholds values when available, else `NAIVE_UNAVAILABLE_TEXT`.
- A table of fault-label rows, one row per `FaultLabelRow`, columns: Facility, Commodity, Kind, First affected period, Stockout period (em dash when not applicable), Opsroom first action period, Naive first action period (or "naive thresholds unavailable"). "none yet" text for `null`.
- A running false-action count line per tool, using `FALSE_ACTION_LABEL`, naive side showing "naive thresholds unavailable" when `naiveFalseActionCount` is `null`.
- Neutral wording throughout ("observed"); no comparative claims.

### `src/App.tsx` wiring (modified)

```tsx
import { ComparisonStrip } from './opsroom/ComparisonStrip'
import {
  comparisonView,
  computeNaiveSweep,
  eligibleSeriesOf, // used inside comparison.ts; not needed directly here
  naiveConfigFor,
  parseNaiveThresholds,
} from './opsroom/comparison'
import { synthConfigFor } from './opsroom/scenarios' // already imported indirectly via scenarios

// near existing evaluationProps:
const naiveThresholds = parseNaiveThresholds(loadEvaluationRaw())

// inside App():
const naiveSweep = useMemo(() => {
  if (naiveThresholds === null) return null
  const config = naiveConfigFor(scenarios.find((s) => s.id === sim.scenario)!.overrides, naiveThresholds)
  return computeNaiveSweep(sim.dataset, config)
}, [sim.dataset, sim.scenario, naiveThresholds])

const comparison = useMemo(
  () => comparisonView(sim.dataset, sim.escalationHistory, naiveSweep, sim.period),
  [sim.dataset, sim.escalationHistory, naiveSweep, sim.period],
)
```

`ComparisonStrip` is rendered directly after `<Header .../>` and `<Announcer .../>`-equivalent placement (immediately after `Header`, before `<main className="panels">`), satisfying Requirement 6.3. Exact ordering relative to `Announcer` is an implementation detail; `Announcer` renders nothing visible, so placing `ComparisonStrip` either immediately before or after it satisfies "immediately after the Header and before the existing panels".

### `src/App.css` additions (modified, additive only)

New rules scoped under `.comparison-strip`, `.comparison-strip table`, `.comparison-strip .comparison-missing`, `.comparison-strip .comparison-false-count`, following the existing `.evaluation`/`.eval-card` visual language (CRT palette variables, `var(--mono)`, `var(--muted)`, `var(--border)`, 4.5:1 contrast already satisfied by reusing these variables). A `@media (max-width: 719px)` rule collapses the fault-label table to a single-column stacked layout (reusing the pattern at `.eval-cards`'s breakpoint). No gradients, no new `@keyframes`, no `prefers-reduced-motion` overrides needed because no animation is added.

## Data Models

No new persisted data. `ComparisonView`, `FaultLabelRow`, `NaiveThresholds`, `SeriesPresence`, `EligibleSets`, and `NaiveSweep` (above) are the only new types, all derived in-memory per render from existing `Dataset`, `Observation`, and the evaluation JSON.

## Error Handling

- Invalid or missing `chosen.naiveThresholds`: `parseNaiveThresholds` returns `null`; `App.tsx` passes `naiveSweep = null`; `comparisonView` sets `naiveAvailable: false`, `naiveFalseActionCount: null`, and every row's `naiveFirstActionPeriod: 'unavailable'`. `ComparisonStrip` renders `NAIVE_UNAVAILABLE_TEXT` and never calls `buildSynthConfig`/`naiveFlagSweep` in that case (Requirement 1.2, 1.3).
- `buildSynthConfig`/`naiveFlagSweep`/`validateSynthConfig` already throw on invalid `SynthConfig`; since `naiveConfigFor` only overrides two numeric fields already validated finite by `parseNaiveThresholds`, and the base `scenarioOverrides` are the existing, already-valid scenario overrides, no new throw path is introduced in normal operation. No `try/catch` is added; this preserves existing fail-fast behaviour from `src/synth` rather than masking it.
- Empty `Dataset.faultLabels` (e.g. `calm` scenario): `faultLabelRows` returns an empty array; `ComparisonStrip` renders the table with a header row only, or an explicit "No injected faults in this scenario" row (implementation detail, not a new requirement).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Threshold parsing accepts only valid shapes

For any JSON-like value, `parseNaiveThresholds` returns a non-null `NaiveThresholds` whose `naiveStockLevel` and `naiveConsumptionLimit` equal the input's `chosen.naiveThresholds.naiveStockLevel`/`naiveConsumptionLimit` if and only if that nested path exists and both values are finite numbers; otherwise it returns `null`.

**Validates: Requirements 1.1, 1.2, 1.3**

### Property 2: Naive config overrides only the two threshold fields

For any valid scenario overrides and any valid `NaiveThresholds`, `naiveConfigFor(overrides, thresholds)` equals `buildSynthConfig(overrides)` in every field except `naiveStockLevel` and `naiveConsumptionLimit`, which equal `thresholds.naiveStockLevel`/`naiveConsumptionLimit`.

**Validates: Requirements 1.4**

### Property 3: Opsroom and naive presence are prefix-consistent in the period

For any `escalationHistory` and any two periods `p1 <= p2`, `opsroomPresenceBySeries(escalationHistory, p1)` restricted to periods `<= p1` equals `opsroomPresenceBySeries(escalationHistory, p2)` restricted to periods `<= p1`. The same holds for `naivePresenceBySeries` over any `NaiveSweep` and periods `p1 <= p2`.

**Validates: Requirements 2.1, 2.3, 3.1**

### Property 4: First action period is the minimum true period, or null

For any per-series presence history and any `currentPeriod`, `firstActionPeriod(presence, currentPeriod)` equals the smallest `p` in `[0, currentPeriod]` with `presence.byPeriod[p] === true`, or `null` if no such `p` exists.

**Validates: Requirements 4.2, 4.3**

### Property 5: First action period is monotone and stable as the period advances

For any per-series presence history and any periods `p1 <= p2`, if `firstActionPeriod(presence, p1)` is not `null`, then `firstActionPeriod(presence, p2)` equals `firstActionPeriod(presence, p1)`.

**Validates: Requirements 4.4**

### Property 6: Running false-action count equals an independent recount

For any eligible series set, any per-series, per-tool presence history, and any `currentPeriod`, `runningFalseActionCount(presenceBySeries, eligible, currentPeriod)` equals the count obtained by independently summing, over every eligible series and every period `0..currentPeriod`, `1` if that series' presence is `true` in that period else `0`.

**Validates: Requirements 5.1**

### Property 7: A double-condition naive flag counts once per series per period

For any `NaiveFlag` with both `lowStock` and `highConsumption` true on a given series in a given period, the per-period presence derived for that series in that period is `true` exactly once, and `runningFalseActionCount` attributes exactly `1` (not `2`) to that series for that period.

**Validates: Requirements 5.2**

### Property 8: Running false-action count is non-decreasing in the period

For any eligible series set, any per-series, per-tool presence history, and any periods `p1 <= p2`, `runningFalseActionCount(presenceBySeries, eligible, p1) <= runningFalseActionCount(presenceBySeries, eligible, p2)`.

**Validates: Requirements 5.3**

### Property 9: Fault-label rows carry over label fields exactly, with stockoutPeriod only on delayedResupply

For any `Dataset`, `faultLabelRows(dataset, ...)` produces one row per `faultLabels` entry whose `label.kind`, `label.facilityId`, `label.commodityId`, and `label.firstAffectedPeriod` equal the source label's fields, and whose `label.stockoutPeriod` is defined if and only if `label.kind === 'delayedResupply'`.

**Validates: Requirements 4.1**

### Property 10: Naive sweep slice matches naiveFlagSweep's own period index

For any `Dataset` and valid naive `SynthConfig`, `computeNaiveSweep(dataset, config)[p]` equals `naiveFlagSweep(dataset, config)[p]` for every period `p` in range (direct passthrough; guards against an accidental off-by-one wrapper).

**Validates: Requirements 3.1, 3.2**

### Property 11: Running false-action counts agree with evaluate.ts's own per-period definition

For one held-out seed's `Dataset` and the same naive thresholds, at the final period, `runningFalseActionCount` for each tool equals the sum across all periods of that tool's `ToolMetrics.falseActionPerPeriod` as returned by `evaluateSeed` for that same `Dataset` and `SynthConfig`.

**Validates: Requirements 5.1, 5.2** (cross-check; not a new requirement, confirms no definition drift — see Decision D5)

## Testing Strategy

**Unit tests** (examples/edge cases, not iterated 100+ times):
- `parseNaiveThresholds`: real `evaluation-results.json` shape parses successfully with `naiveStockLevel: 30`, `naiveConsumptionLimit: 60`; `null`/missing `chosen` returns `null`.
- Memoisation: calling the naive-sweep computation twice with the same `(dataset, config)` reference inputs does not recompute (implementation may check via a spy-free approach: assert referential equality of returned arrays when inputs are unchanged, per Decision D7's intent) — single targeted example, not a property.
- `ComparisonStrip` renders `FALSE_ACTION_LABEL` text and never renders the string "false alarm".
- `ComparisonStrip` renders `NAIVE_UNAVAILABLE_TEXT` when `view.naiveAvailable` is `false`, and omits numeric naive cells.
- `ComparisonStrip` keeps "Synthetic data. Not clinical advice." visible (already rendered by `Header`, which is unaffected; a smoke check in the App-level test is enough, not required to be re-asserted inside `ComparisonStrip` itself).
- Empty `faultLabels` (calm scenario) renders without error.

**Property tests** (`fast-check`, `src/opsroom/*.property.test.ts`, minimum 100 runs each, except where noted):
- Properties 1–10 use lightweight synthetic generators (arbitrary JSON shapes for Property 1; small arbitrary presence-boolean arrays for Properties 3–8; small arbitrary `FaultLabel`-like records for Property 9) so 100+ runs stay fast — no `generate()` call needed for these.
- Property 10 needs a real `Dataset`; generate one fixed small `Dataset` once per test file (one call to `generate`, one `SynthConfig` with a small `periodCount`) and run the per-period equality check across all periods of that one dataset, which already exercises every period without needing 100 separate `generate()` calls. State this reduced iteration count (effectively `periodCount` checks against one generated dataset, not 100 distinct datasets) because `generate()` is comparatively expensive.
- Property 11 (cross-check) uses exactly one held-out seed (e.g. 101) and one real `generate()` + `evaluateSeed()` call, run once (not 100 iterations), because it is a single fixed cross-check against another module's own output, not a property over varying input.

## File Touch Map (for task planning)

New files:
- `src/opsroom/comparison.ts`
- `src/opsroom/comparison.property.test.ts` (Properties 1, 2, 4, 5, 6, 7, 8, 9)
- `src/opsroom/comparison-sweep.property.test.ts` (Property 10, uses one real Dataset)
- `src/opsroom/comparison-crosscheck.test.ts` (Property 11, single fixed cross-check)
- `src/opsroom/comparison.test.ts` (unit tests: parsing examples, memoisation example, empty-faults example)
- `src/opsroom/ComparisonStrip.tsx`
- `src/opsroom/ComparisonStrip.test.tsx` (render/unit tests)

Modified files:
- `src/App.tsx` (wiring)
- `src/App.css` (additive new rules)

Untouched (read-only imports only): `src/synth/*`, `src/core/*`, `src/opsroom/useSimulation.ts`, `src/opsroom/evaluation.ts`, `src/opsroom/evaluationSource.ts`, `src/opsroom/scenarios.ts`, `src/opsroom/simulation.ts`.
