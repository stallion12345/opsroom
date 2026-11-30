# Design Document

## Overview

The detail spec adds the Detail_Panel, Quiet_Summary and Evaluation_Panel. Every number, sentence and coordinate comes from pure functions in new `src/opsroom` modules. Components take plain props and render them. Core gains one export, `controlBand`, so the chart band and the Filter breach test share one formula. Language: TypeScript (strict). No code is written in this spec stage.

## Architecture

```
App.tsx -> Header, Announcer
        -> main.panels: SignalQueue (buttons), FacilityGrid (buttons), DetailPanel
        -> QuietSummary
        -> EvaluationPanel
   |
useSimulation.ts   (adds state, selection, select; clears selection on reset)
   |
detail.ts      resolveSelection, selection flags, whyLines, stockFacts, quietSummary
chart.ts       chartModel, textAlternative
trace.ts       seriesTrace  (one pass: emptySeries + stepSeries + controlBand)
evaluation.ts  parseEvaluation, evaluationRows, missing-file text
   |
evaluationSource.ts  loadEvaluationRaw (import.meta.glob, the only non-pure module)
   |
core: emptySeries, stepSeries, replaySeriesAt, controlBand, periodsOfStock, forecastConsumption, defaultConfig
```

Files:
- New: `src/opsroom/trace.ts`, `chart.ts`, `detail.ts`, `evaluation.ts`, `evaluationSource.ts`, `ConsumptionChart.tsx`, `DetailPanel.tsx`, `QuietSummary.tsx`, `EvaluationPanel.tsx`, one test file per property, and `src/core/filter-band.property.test.ts`.
- Changed: `src/core/filter.ts` (approved `controlBand` and its use), `src/opsroom/useSimulation.ts`, `SignalQueue.tsx`, `FacilityGrid.tsx`, `src/App.tsx`, `src/App.css`.
- `selectors.ts` is unchanged. The new modules follow its rules and sit beside it (Open Question 9).
- Each `.tsx` file exports components only.

### Findings from the workspace

- `tsconfig.app.json` sets `"types": ["vite/client"]` and includes `src`, so `import.meta.glob` type-checks with no tsconfig change. No blocker.
- `import.meta.glob` with a pattern that matches no file returns an empty object, so the build passes while `evaluation-results.json` is missing.
- `advanceTo` keeps ingested state when the user scrubs backward, so `sim.state` can hold reports after the Current_Period. Every selector therefore filters reports to period at most the Current_Period.
- The Dataset has no facility labels and its commodity labels are a placeholder sentence, so the panel shows ids only.

## Components and Interfaces

### Core change (approved, limited)

```ts
// src/core/filter.ts
export const controlBand: (baseline: Baseline, config: Config) => { lower: number; upper: number }
```

- `effectiveSd = Math.max(Math.sqrt(baseline.variance), config.minSd)`.
- `upper = baseline.mean + config.kSigma * effectiveSd`.
- `lower = Math.max(0, baseline.mean - config.kSigma * effectiveSd)`.
- Why lower is clamped: the Filter checks only the upper side, so `lower` is display only. Consumption cannot be negative, so a band below 0 would draw an empty area under the axis. The clamp keeps the chart inside its scale. It changes no Filter decision.
- `stepSeries` computes `effectiveSd` today and tests `consumed > baseline.mean + kSigma * effectiveSd`. It will test `consumed > controlBand(baseline, config).upper`. The expression is the same arithmetic, so results are bit-identical. All existing Core tests stay unchanged.
- Return a new object. Never touch the arguments.

### Trace (`trace.ts`)

```ts
import type { Baseline, Series, SeriesClass } from '../core/types'
export type TracePoint = {
  readonly period: number
  readonly consumed: number
  readonly stockOnHand: number
  readonly censored: boolean
  readonly band: { readonly lower: number; readonly upper: number } | null
  readonly classAfter: SeriesClass
}
export type Trace = { readonly points: ReadonlyArray<TracePoint>; readonly series: Series }
export const seriesTrace: (source: Series | undefined, facilityId: string, commodityId: string, period: number) => Trace
```

Rules:
- Start from `emptySeries(facilityId, commodityId)`. For each report of `source` with `period <= p`, call `stepSeries(current, report, defaultConfig)`.
- `band` is `controlBand(current.baseline, defaultConfig)` when `current.baseline !== null` and `current.nonCensoredCount >= defaultConfig.warmupReports`, else null. `current` is the Series before the step. This is the same test the Filter uses to decide whether a report can breach.
- `censored` is `report.stockOnHand === 0`. `classAfter` is `next.seriesClass`. A censored report leaves the class as stepSeries returns it, so markers skip censored points.
- A missing source gives an empty trace and the empty Series.
- Cost is O(n) per series per call. The App memoizes on `sim.state`, `period` and selection.

### Selection and detail (`detail.ts`)

```ts
export type Selection =
  | { readonly kind: 'signal'; readonly facilityId: string; readonly commodityId: string; readonly signalKind: SignalKind }
  | { readonly kind: 'facility'; readonly facilityId: string }
  | null
export type ResolvedSelection = { readonly facilityId: string; readonly commodityId: string; readonly signal: Signal | null }
export const resolveSelection: (sel: Selection, dataset: Dataset, signals: ReadonlyArray<Signal>) => ResolvedSelection | null
export const signalSelectedFlags: (sel: Selection, signals: ReadonlyArray<Signal>) => ReadonlyArray<boolean>
export const facilitySelectedFlags: (sel: Selection, dataset: Dataset) => ReadonlyArray<boolean>
export const toggleSelection: (current: Selection, next: NonNullable<Selection>) => Selection
export type WhyLine = { readonly text: string; readonly quiet: boolean }
export const whyLines: (resolved: ResolvedSelection, trace: Trace, signals: ReadonlyArray<Signal>) => ReadonlyArray<WhyLine>
export type StockFact = { readonly label: string; readonly value: string }
export const stockFacts: (resolved: ResolvedSelection, trace: Trace) => ReadonlyArray<StockFact>
export type DetailContent = {
  readonly title: string
  readonly model: ChartModel
  readonly alt: string
  readonly why: ReadonlyArray<WhyLine>
  readonly facts: ReadonlyArray<StockFact>
  readonly noActiveSignalText: string | null
}
export const detailContent: (resolved: ResolvedSelection | null, state: State, signals: ReadonlyArray<Signal>, period: number) => DetailContent | null
export type SummaryCounts = { normal: number; watched: number; action: number; advisory: number }
export const summaryCounts: (state: State, signals: ReadonlyArray<Signal>, period: number) => SummaryCounts
export const summaryText: (c: SummaryCounts) => string
```

Rules:
- `resolveSelection`: signal selection returns the pair and the active Signal that matches on facilityId, commodityId and kind (null if none, and the series still shows). Facility selection returns the first Signal for that facility in input order, else the first Dataset commodity with `signal: null`. A facility absent from the Dataset, an empty commodity list, or a null selection gives null.
- Flags: a card flag is true when the selection is a signal selection equal on all three keys. A hex flag is true when the selection is a facility selection with that id. A signal selection does not mark the hex.
- `toggleSelection` returns null when `next` equals `current` on all fields, else `next`.
- `whyLines` lines, in order:
  1. For each Signal in input order whose facilityId and commodityId match, one fixed line by kind (text below), `quiet: false`.
  2. The Quiet_Line when the trace holds at least one Spike_Report and no matching Signal has kind `consumptionShift`.
  3. When no matching Signal exists and the trace holds no Spike_Report: "No active signal. Consumption is inside the control band." If the trace has no points: "No report has arrived yet for this series."
- Fixed texts (`{x}` values come from Core results or `defaultConfig`):
  - stockout: "Reported stock is zero. Reports made at zero stock are left out of the baseline."
  - stockoutRisk: "At the forecast consumption rate, stock covers about {periodsOfStock} periods, less than the {leadTimePeriods} periods of lead time. This is a forecast."
  - silent: "No report has arrived since period {NNN}. A missing report is not an event, so the facility is tracked as silent."
  - consumptionShift: "Consumption stayed above the control band for {persistK} reports in a row. This points to a possible change in demand."
  - dataQuality: "A report's stock does not equal previous stock plus received minus consumed, within a tolerance of {balanceTolerance}. Check the reported figures."
  - Quiet_Line while the series class is `transientSpike`: "Watched quietly, no alert. Consumption has been above the control band for {run} report(s). {persistK} in a row are needed to confirm a shift." `run` is the trailing run of Spike_Reports at the end of the trace.
  - Quiet_Line otherwise: "Watched quietly, no alert. {n} earlier report(s) went above the control band and then returned to normal." `n` is the count of Spike_Reports.
- The words "diagnos", "disease", "outbreak", "patient", "treatment" and "clinical" never appear in any text.
- "Watched quietly" precisely: the trace holds at least one Spike_Report, and no Signal of kind `consumptionShift` for that facility and commodity is active at the Current_Period.
- `stockFacts` returns, in order: "Stock on hand" (latest report stock or "n/a"), "Periods of stock" (`periodsOfStock(trace.series, defaultConfig)` to 1 decimal plus " periods", or "n/a"), "Forecast consumption" (`forecastConsumption` to 1 decimal plus " per period", or "n/a" when the trace is empty), "Last report" ("P" plus padded period, or "n/a"), "Owner" ("Facility {id}"), "Escalation" ("not built yet"). Owner level: no escalation exists, so the facility is shown as owner and the status says so honestly.
- `summaryCounts` looks at every series in `state.series`. For each, it builds a trace for the Current_Period (the same `seriesTrace`). A series with no points is skipped. `normal` counts series whose final class is `normal` and which have no Signal with its facilityId and commodityId. `watched` counts series whose final class is `transientSpike`. `action` and `advisory` count Signals by tier over the whole list. Series absent from the state are not counted.
- `summaryText`: "{N} series normal, {M} spike(s) watched, {A} action signal(s), {B} advisory signal(s)", where "spike" and "signal" are singular exactly for 1.

### Chart (`chart.ts`)

```ts
export const CONSUMPTION_VIEW = { width: 480, height: 160, pad: 8 }
export const STOCK_VIEW = { width: 480, height: 72, pad: 8 }
export type Pt = { readonly x: number; readonly y: number }
export type Marker = { readonly kind: 'spike' | 'shift'; readonly period: number; readonly x: number; readonly y: number }
export type ChartModel = {
  readonly consumption: ReadonlyArray<Pt>
  readonly upperEdge: ReadonlyArray<Pt>
  readonly lowerEdge: ReadonlyArray<Pt>
  readonly bandPolygon: ReadonlyArray<Pt>
  readonly stock: ReadonlyArray<Pt>
  readonly markers: ReadonlyArray<Marker>
  readonly yMax: number
  readonly stockMax: number
}
export const chartModel: (trace: Trace, period: number) => ChartModel
export const textAlternative: (trace: Trace, facilityId: string, commodityId: string, period: number) => string
```

- Simplest readable option for stock: a second small chart under the first with the same x scale, not a secondary axis on one chart.
- x for period t is `pad + (t / max(period, 1)) * (width - 2 * pad)`. y for value v is `height - pad - (v / max) * (height - 2 * pad)`. `yMax` is the largest of 1, every consumed value and every band upper value. `stockMax` is the larger of 1 and every stock value. Both are reported in the model for the axis labels.
- `upperEdge` and `lowerEdge` hold points only for Trace_Points with a band. `bandPolygon` is `upperEdge` followed by reversed `lowerEdge`, or empty when there is no band.
- Markers: one `spike` per Spike_Report and one `shift` per Shift_Report, placed on the consumption line.
- `textAlternative`: "Consumption for {facility} {commodity} over periods {NNN} to {NNN}: recent average {mean} per period, control band upper {upper}. {k} reports above the band. Stock on hand {stock}." The recent average is the final Series baseline mean and the upper value is `controlBand` of that baseline, both to one decimal. With no baseline the sentence is "... no baseline exists yet." In place of average and upper. With no points it states that no reports exist up to the Current_Period. `k` is the number of non-censored points whose consumed value is above the upper value of their band, with "report" singular for 1.

### Evaluation (`evaluation.ts`, `evaluationSource.ts`)

```ts
export type ToolMetrics = {
  readonly recall: number | null; readonly falseActionRate: number | null; readonly meanLeadTime: number | null
  readonly signalsPerPeriodAction: number | null; readonly signalsPerPeriodAll: number | null
  readonly stockoutLabelsTotal: number; readonly stockoutLabelsSignalledEarly: number
  readonly spikeConsumptionShiftFalseAlerts: number
}
export type EvaluationView = { readonly statement: string; readonly heldOutSeeds: ReadonlyArray<number>; readonly naive: ToolMetrics; readonly opsroom: ToolMetrics }
export const parseEvaluation: (raw: unknown) => EvaluationView | null
export type EvaluationRow = { readonly label: string; readonly naive: string; readonly opsroom: string }
export const evaluationRows: (view: EvaluationView) => ReadonlyArray<EvaluationRow>
export const MISSING_EVALUATION_TEXT: string
export const MISSING_SEEDS_TEXT: string   // "Held-out seeds: 101 to 120"
export const seedsText: (seeds: ReadonlyArray<number>) => string
```

- `parseEvaluation` follows the shape written by `reportToJson` in `src/synth/report.ts`: `statement`, `heldOutSeeds`, and `metrics.naive` and `metrics.cyberstride`. It ignores other keys. It checks plain objects with `typeof` guards, reads fields without casts to `any`, and wraps nothing in try/catch because guards cannot throw. It returns null on any failed check (requirements 10.2 to 10.5).
- Number formatting matches the synth report: 4 decimals, "n/a" for null, plain integers for counts. The early/total row reads "{early} / {total}".
- `evaluationSource.ts` holds:

```ts
const modules = import.meta.glob<unknown>('../synth/evaluation-results.json', { eager: true, import: 'default' })
export const loadEvaluationRaw = (): unknown => Object.values(modules)[0]
```

  The result is `undefined` when the file is missing, and `parseEvaluation(undefined)` gives null.
- `seedsText` joins a consecutive integer list as "{first} to {last}" and otherwise lists the values with commas.

### Hook and components

- `useSimulation` also returns `state: State`, `selection: Selection`, `select(next)` (applies `toggleSelection`) and nothing else new. `setScenario` and `setSeed` set selection to null. Period moves keep it.
- `SignalQueue` props: `cards`, `emptyText`, `selected: ReadonlyArray<boolean>`, `onSelect(index)`. Each `li` holds a native `button type="button"` with `aria-pressed={selected[index]}`. The button wraps the card contents.
- `FacilityGrid` props: `cells`, `selected`, `onSelect(index)`. Each hex gets `aria-pressed` and `onClick`.
- `aria-pressed` is chosen over `aria-current` because the buttons are toggles, and pressing again clears the Selection (Open Question 3).
- `ConsumptionChart` props: `model: ChartModel`, `alt: string`. It renders two `svg` elements in a wrapper with `role="img"` and `aria-label={alt}` on the wrapper, a `polygon` for the band with `fill` from `--calm` at low opacity, dashed `polyline` band edges, a solid consumption `polyline`, a dotted stock `polyline`, open circles for spikes and filled diamonds for shifts, and a text legend. Colors use theme tokens only.
- `DetailPanel` props: `content: DetailContent | null`, where `DetailContent` holds `title: string`, `model: ChartModel`, `alt: string`, `why: ReadonlyArray<WhyLine>`, `facts: ReadonlyArray<StockFact>` and `noActiveSignalText: string | null` (all built by selectors), plus `emptyText: string` for the null case. It prints the visible alt paragraph, the why lines (Quiet_Line in muted text with a text prefix, no alert color), and the facts as a `dl`.
- `QuietSummary` props: `text`. `EvaluationPanel` props: `rows`, `seedsText`, `statement`, `missingText: string | null`.
- App builds all props with `useMemo` from selectors. App holds no logic beyond passing results.

### Layout

`main.panels` stays the three-column grid with the Detail region now holding the Detail_Panel. After `main` come `section.quiet-summary` and `section.evaluation`, each a full-width block with a heading or label. The Synthetic_Label stays in the Header.

## Data Models

`TracePoint`, `Trace`, `Selection`, `ResolvedSelection`, `WhyLine`, `StockFact`, `SummaryCounts`, `ChartModel`, `EvaluationView`, `EvaluationRow` above. Core types are unchanged.

## Error Handling

- Selectors never throw. A missing series gives an empty trace, "n/a" facts and the "no report yet" line.
- `parseEvaluation` returns null for any invalid input, including `undefined`, arrays, and partial objects.
- A selection whose facility is absent from the Dataset resolves to null and the panel shows the empty prompt.
- `controlBand` receives validated Config values (via `buildConfig` or `defaultConfig`) and adds no validation.

## Open Questions

1. Core change for the band. Decision: add exported `controlBand` and use it in `stepSeries`. (accepted)
2. Clamp `lower` at 0? Recommended: yes. Display only, consumption cannot be negative. (recommended, new)
3. Evaluation file loading. Decision: `import.meta.glob` with eager import in `evaluationSource.ts`, and `parseEvaluation` validates it. (accepted)
4. Selection by click of cards and hexes, with state in the hook. Decision as stated in the request. (accepted)
5. `aria-pressed` or `aria-current` for the selected item? Recommended: `aria-pressed`, because the items toggle. (recommended, new)
6. Does activating the selected item again clear the Selection? Recommended: yes, so keyboard users can close the detail. (recommended, new)
7. Chart design: stock as a separate small chart under the consumption chart with the same x axis. (accepted)
8. Why text, stock facts, owner level and escalation text as stated in the request: fixed sentences, facility as owner, "not built yet". (accepted)
9. New modules `trace.ts`, `chart.ts`, `detail.ts` and `evaluation.ts` beside `selectors.ts` instead of growing it? Recommended: yes. `selectors.ts` stays at its current size and its tests stay untouched. They obey the same purity rules. (recommended, new)
10. Quiet summary counts: N, M, A, B as defined in the request and in `summaryCounts`, over series present in the state. (accepted)
11. Does a series with an active non-shift signal (for example stockoutRisk) count as normal in the summary? Recommended: no. Normal means class `normal` and no active signal. (recommended, new)
12. Which series does "recent average" use? Recommended: the Baseline mean after the last used report. (recommended, new)
13. Should the chart show only periods 0 to Current_Period, even while state is ahead after scrubbing back? Recommended: yes. It shows the series as of the Current_Period. (recommended, new)
14. Where do spikes get a marker when the report is censored? Recommended: no marker, since censored reports do not step the filter. (recommended, new)
15. Label for the `cyberstride` tool in the evaluation table. Recommended: "Opsroom", as in the brief. (recommended, new)
16. Does the evaluation panel show the tuned configuration or tuning seeds? Recommended: no, only the held-out seeds and statement, to keep the panel small. (recommended, new)

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Control band bounds

For any valid Baseline (finite mean, non-negative variance) and any valid Config, `controlBand` returns `upper` at least `mean` plus `kSigma * minSd` (within a relative tolerance of 1e-9), `lower` at most `mean` and at least 0, `upper` at least `lower`, and leaves the Baseline and Config unchanged.

**Validates: Requirements 1.1, 1.2, 1.4**

### Property 2: Trace matches replay

For any Series from `seriesArb` and any period from 0 to the last report period plus 2, the Trace has one point per report with period at most that period in report order, each point has `censored` equal to `stockOnHand === 0`, and the final Series and its class equal those of `replaySeriesAt` for the same period.

**Validates: Requirements 2.1, 2.2, 2.4, 2.5, 2.6, 2.7**

### Property 3: Band agrees with the filter

For any Series from `seriesArb` and any period, every non-censored Trace_Point with a band has class after in `transientSpike` or `structuralShift` exactly when its consumed value exceeds `band.upper`, every point without a band has class after `normal` when it is non-censored, and a band is present exactly when the baseline before the report is non-null with at least `warmupReports` non-censored reports before it.

**Validates: Requirements 1.3, 2.3**

### Property 4: Chart model geometry and markers

For any Trace and Current_Period, `chartModel` returns consumption points in non-decreasing x order with all coordinates inside the matching viewBox, `yMax` at least every consumed and band upper value, band polygon points inside the viewBox, a spike marker count equal to the number of Spike_Reports and a shift marker count equal to the number of Shift_Reports, and no points, band or markers when the Trace is empty.

**Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7**

### Property 5: Text alternative describes the chart

For any Trace, facility id, commodity id and Current_Period, `textAlternative` contains both ids, the padded first and last periods when points exist, and the digits of a count of reports above the band that equals the number of spike markers plus shift markers in the Chart_Model, and states "no baseline" exactly when the final Series baseline is null and points exist.

**Validates: Requirements 6.7, 6.8, 6.9**

### Property 6: Selection resolution and flags

For any Dataset facility list, signal list and Selection, `resolveSelection` returns null for a null Selection or an unknown facility, returns the first Signal for the facility in list order for a facility Selection that has signals, returns the first Dataset commodity with a null Signal for a facility Selection without signals, and keeps the named pair for a signal Selection. The selected flags are true for at most one signal and for at most one facility, and `toggleSelection` of a Selection with itself returns null while toggling with a different Selection returns the new one.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 4.3, 4.4, 4.5**

### Property 7: Why text rules

For any resolved selection, Trace and signal list, `whyLines` returns one non-quiet line per matching Signal in list order, contains none of the forbidden words, has a Quiet_Line exactly when the Trace holds a Spike_Report and no matching Signal is of kind `consumptionShift`, includes the word "demand" in the line for each matching `consumptionShift` Signal, and returns exactly one line when there are no matching Signals and no Spike_Reports.

**Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8**

### Property 8: Summary counts

For any State from `stateArb`, any signal list and any period, `summaryCounts` has `action` and `advisory` equal to the numbers of Signals of those tiers, `normal` and `watched` each at most the number of series with a report at or before the period, `normal + watched` at most that number, and no counted `normal` series has a matching Signal. The text from `summaryText` uses the singular "spike" and "signal" exactly when the matching count is 1.

**Validates: Requirements 9.1, 9.2, 9.3, 9.4**

### Property 9: Evaluation parse round trip

For any valid evaluation object in the shape of `reportToJson` output (generated with nullable ratios, count fields with early at most total, and a non-empty list of integer seeds), `parseEvaluation` returns a view whose statement, seeds and every metric equal the input values, with `cyberstride` mapped to `opsroom`, and `evaluationRows` of that view contains the 7 metric rows.

**Validates: Requirements 10.1, 10.7, 10.8**

### Property 10: Evaluation parse rejects invalid input

For any arbitrary JSON value, and for any valid evaluation object with one field replaced by an invalid value (non-string statement, empty or non-integer seeds, missing tool, negative or fractional count, early above total, or a non-number ratio), `parseEvaluation` never throws, and returns null for every mutated object and every value that is not an object.

**Validates: Requirements 10.2, 10.3, 10.4, 10.5, 10.6**

## Testing Strategy

- Property tests with fast-check, 100 runs each, one file per property (`filter-band.property.test.ts` in core, the rest under `src/opsroom`). Tag format: **Feature: opsroom-detail, Property N: title**.
- Generators: `seriesArb`, `stateArb` and `configArb` from `src/core/arbitraries.ts` (imports from core tests into opsroom tests are allowed). Signals come from a small id-pool arbitrary so keys collide. Evaluation objects come from a local arbitrary. Cheap inputs only.
- Unit tests in `src/opsroom/detail.test.ts`, `chart.test.ts` and `evaluation.test.ts` with explicit `vitest` imports: stock fact texts (8.1 to 8.5), exact fixed why sentences, the One-off spike scenario showing a Quiet_Line and no consumptionShift line (7.9, using the scenarios and `initSimulation`), summary text, missing-file text, and row formatting. These are optional.
- No jsdom. Components, hook changes, layout and styles (requirements 4.1, 4.2, 4.6 to 4.9, 6.1 to 6.6, 9.5, 11, 12) are verified by `npm run check` and review.
- Existing Core tests must pass unchanged.
