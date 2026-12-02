# Design Document

## Overview

Cyberstride is a pure TypeScript module in `src/core` that turns a stream of terse stock reports into a small, ordered list of signals. It has two entry points: `ingest`, which validates one report and folds it into an immutable `State`, and `signalsAt`, which reads that `State` as of a given period and returns the Signals that should be visible at that point in time. A third function, `buildConfig`, validates tunables once and throws naming the invalid field; `ingest` and `signalsAt` then trust the `Config` they are given and never throw.

The module tracks each (facilityId, commodityId) pair as an independent Series. Each Series carries a statistical filter: an exponentially weighted baseline of `consumed`, a floor on its standard deviation, a warm-up count, a breach run, and the resulting classification (`normal`, `transientSpike`, `structuralShift`). "Statistical filter" is the correct name for this; it is not Bayesian and the code must never claim to be.

Everything is deterministic and side-effect free: no `Date`, no `Math.random`, no DOM, no timers. Time is the `period` field on a `ReportEvent`, supplied by the caller.

## Architecture

```mermaid
flowchart LR
    R[ReportEvent] --> V[validate.ts]
    V -- rejected --> S0[State unchanged]
    V -- accepted --> F[filter.ts]
    F --> S1[new State]
    S1 --> P[signalsAt]
    P --> SIG1[signals.ts: stockout / stockoutRisk]
    P --> SIG2[signals.ts: silent]
    P --> SIG3[signals.ts: consumptionShift]
    P --> SIG4[signals.ts: dataQuality]
    SIG1 & SIG2 & SIG3 & SIG4 --> ORD[signals.ts: order by urgency]
    ORD --> OUT[Signal list]
```

`ingest` is the only function that changes `State`. `signalsAt` is read-only: it derives everything it reports from the `State` plus the Reading_Period, and never mutates or extends `State`. This separation keeps the filter's bookkeeping (baseline, breach run, class) independent from the question "what does the picture look like as of period N", which several Reading_Periods may ask against the same `State` (as the evaluation harness in the sibling `synth` spec will do when replaying history).

### Why store per-report history and replay it for past periods

R23 requires `signalsAt` to use only Accepted_Reports at or before the Reading_Period, and to behave as if a State holding all reports and a State holding only the early-period reports produce the same Signals (R23.3). Two designs were considered:

1. **Snapshot-per-report.** Store a recomputed Baseline/Breach_Run/Series_Class after every Accepted_Report, keyed by that report's period, and have `signalsAt` pick the slice at or before the Reading_Period. This makes every read O(log n) per series but roughly doubles the memory per report and complicates the "freeze baseline during a breach run" rule (R12), because every snapshot must also record the exact pre-report Baseline used for the breach test.
2. **Store the ordered Accepted_Reports per Series; derive Baseline/Breach_Run/Series_Class for a Reading_Period by replaying the stored reports up to that period.** `ingest` still updates running Baseline/Breach_Run/Series_Class incrementally for the *latest* period (so normal, forward-only use is O(1) per report), but a `signalsAt` call for an *older* Reading_Period replays the Series' own report list from the start up to that period, in `src/core/filter.ts`, using the same step function `ingest` uses internally.

This design picks **option 2**. The trade-off: `ingest` for the common case (always moving forward) stays O(1) per report and the `State` stays small (one Baseline/Breach_Run/Series_Class per Series plus the Series' own Accepted_Reports, which are needed anyway for R20's balance check and R17/R18's "latest report" rules). Reading an old Reading_Period costs O(k) in the length of that Series, which is acceptable because `signalsAt` is called by the interface and the evaluation harness at a handful of periods, not once per report. Option 1 would have made the common path slower and the freeze/reset rules (R12, R13) harder to keep correct, for a read speed-up that is not needed here. The replay step function is pure and shared between `ingest` and `signalsAt`, so there is exactly one implementation of the filter rules (R4 through R14), which also makes R24.4 (ingest-once equals replay-accepted-in-order) immediate: `ingest`-ing a sequence once *is* the replay function, called repeatedly.

## Components and Interfaces

### File layout

```
src/core/
  types.ts        ReportEvent, Series, Baseline, State, Signal, SignalKind, Tier, Config
  types.test.ts
  config.ts        defaults, validateConfig (range rules), buildConfig (merges overrides, then calls validateConfig)
  config.test.ts
  validate.ts      report validation (R1, R2, R3)
  validate.test.ts
  filter.ts        per-series step: baseline, warm-up, breach, breach run, class, forecast, periodsOfStock (R4-R15)
  filter.test.ts
  signals.ts       stockout/stockoutRisk/silent/consumptionShift/dataQuality + urgency ordering (R16-R22)
  signals.test.ts
  index.ts         ingest, signalsAt (R2, R3, R23) — public entry point
  index.test.ts
```

This mirrors the steering file's `src/core` boundary (pure TypeScript, no DOM/React/timers/Date/`Math.random`, `period` not `day`, no mutation of inputs) and keeps each file aligned to one group of requirements so tests sit next to the rule they check.

### `validate.ts`

```ts
export type ValidationResult =
  | { readonly ok: true }
  | { readonly ok: false }

export const validateReport: (report: ReportEvent) => ValidationResult
```

Checks R1.1–R1.3 (integer `period` in range, finite non-negative `stockOnHand`/`consumed`/`received`, non-blank string ids). Pure predicate, no knowledge of any Series, so it can reject a report before `index.ts` even looks up its Series.

### `filter.ts`

```ts
export type SeriesStep = {
  readonly series: Series        // updated Accepted_Reports, Baseline, breachRun, class
  readonly signalEvents: ReadonlyArray<ShiftEvent>  // structural-shift confirmations, for signals.ts
}

export const emptySeries: (facilityId: string, commodityId: string) => Series
export const stepSeries: (series: Series, report: ReportEvent, config: Config) => SeriesStep
export const replaySeriesAt: (series: Series, period: number, config: Config) => Series
export const forecastConsumption: (series: Series, config: Config) => number
export const periodsOfStock: (series: Series, config: Config) => number | null
```

`stepSeries` is the single place that implements R4–R13: initializing the Baseline (R4.1), the EWMA update (R4.2), the Effective_Sd floor (R5), warm-up suppression (R6), the breach test evaluated against the pre-report Baseline (R7), ignoring `received` in that test (R8), treating `stockOnHand === 0` as censored (R9), the breach run counter (R10), the three-way classification (R11), freezing the Baseline during a run (R12), and resetting it on confirmed structural shift (R13). It returns the updated `Series` plus zero or one `ShiftEvent` (the period at which `structuralShift` was just confirmed), which `signals.ts` turns into a `consumptionShift` Signal — keeping "when does a shift get confirmed" and "how is that turned into a Signal with a lifetime" as separate concerns.

`replaySeriesAt` folds `stepSeries` over the Series' own stored Accepted_Reports up to `period`, starting from `emptySeries`. Because `stepSeries` is a pure fold step, replaying is just `reports.filter(r => r.period <= period).reduce(stepSeries, emptySeries(...))`, giving R23's "past period uses only reports at or before it" directly from the data available (the Series already stores every Accepted_Report, append-only, per R2.2).

`forecastConsumption` and `periodsOfStock` implement R14 and R15 against whatever `Series` they are given — the live one from `ingest`, or one produced by `replaySeriesAt` for a past Reading_Period — so the forecast/periods-of-stock rules do not need to know which case they are in. `forecastConsumption` returns `max(baseline mean, minConsumption)`, or `minConsumption` when the Series has no Baseline.

**Amendment note (R14, forecast breach-run mean removed):** `forecastConsumption` previously also took the mean of `consumed` over the open breach run into account. That term was removed. Reason: in the seeds 1–20 diagnosis, every Cyberstride false action was `stockoutRisk`, across 40/40 spike series and about 50 clean series. Trade-off: on a real rise in consumption, the forecast lags by up to `persistK − 1` reports, until the structural shift is confirmed and the baseline resets.

### `signals.ts`

```ts
export const stockSignals: (series: Series, readingPeriod: number, config: Config) => ReadonlyArray<Signal>      // stockout, stockoutRisk (R17)
export const silentSignal: (series: Series, readingPeriod: number, config: Config) => Signal | null              // R18
export const consumptionShiftSignal: (series: Series, readingPeriod: number, config: Config) => Signal | null    // R19
export const dataQualitySignal: (series: Series, readingPeriod: number, config: Config) => Signal | null         // R20
export const orderByUrgency: (signals: ReadonlyArray<Signal>) => ReadonlyArray<Signal>                            // R22
```

Each function looks only at the Series as replayed to the Reading_Period (via `replaySeriesAt`, or the live Series when the Reading_Period is the latest period) and at that Series' stored Accepted_Reports up to the Reading_Period. `stockSignals` additionally replays the filter forward over those reports to compute `periodsOfStock` as of each report, which `stockoutRisk`'s `raisedPeriod` requires; only the `stockout` run start is found by a `stockOnHand`-only backward scan. None of them mutate `State`; `index.ts` calls all four per Series, concatenates, and calls `orderByUrgency` once over the full list (R21.1, R22.5).

### `index.ts`

```ts
export const ingest: (state: State, report: ReportEvent, config?: Config) => State
export const signalsAt: (state: State, period: number, config?: Config) => ReadonlyArray<Signal>
```

`ingest`: validates the Reading_Period-independent report (R1), looks up or creates the report's Series (R3.3), ignores it if its `period` is not after that Series' last Accepted_Report (R2.1, R2.4), otherwise calls `stepSeries` and stores the result back into a new `State` map, touching no other Series (R3.2, R3.4). `State` and `Series` are plain immutable records; `ingest` always returns a new `State` object and never writes into the one it was given (R24.2).

`signalsAt`: validates the Reading_Period itself (R23.4); if invalid, returns `[]`. Otherwise, for each Series in `State`, replays it to that period, derives the four signal groups, concatenates, and orders the full list (R16–R22). A Series with no Accepted_Report at or before the Reading_Period contributes no Signal (R18.4).

## Data Models

```ts
// types.ts

export type ReportEvent = {
  readonly facilityId: string
  readonly commodityId: string
  readonly period: number
  readonly stockOnHand: number
  readonly consumed: number
  readonly received: number
}

export type Baseline = {
  readonly mean: number
  readonly variance: number
}

export type SeriesClass = 'normal' | 'transientSpike' | 'structuralShift'

export type Series = {
  readonly facilityId: string
  readonly commodityId: string
  readonly reports: ReadonlyArray<ReportEvent>   // Accepted_Reports, in period order
  readonly baseline: Baseline | null              // null until first non-censored report
  readonly nonCensoredCount: number               // toward warmupReports, R6/R9.3
  readonly breachRun: number
  readonly seriesClass: SeriesClass
  readonly lastShiftConfirmedAtReport: number | null  // index into reports, for R13.4/R19.2
}

export type State = {
  readonly series: ReadonlyMap<string, Series>    // keyed by `${facilityId}\u0000${commodityId}`
}

export type SignalKind = 'stockout' | 'stockoutRisk' | 'silent' | 'consumptionShift' | 'dataQuality'
export type Tier = 'action' | 'advisory'

export type Signal = {
  readonly facilityId: string
  readonly commodityId: string
  readonly kind: SignalKind
  readonly tier: Tier
  readonly periodsOfStock: number | null
  readonly raisedPeriod: number
}

export type Config = {
  readonly alpha: number
  readonly kSigma: number
  readonly persistK: number
  readonly warmupReports: number
  readonly minSd: number
  readonly minConsumption: number
  readonly leadTimePeriods: number
  readonly silencePeriods: number
  readonly balanceTolerance: number
  readonly escalateAfterPeriods: number   // consumed only by the sibling escalation spec
  readonly ackGracePeriods: number        // consumed only by the sibling escalation spec
}
```

`State` keys Series by a combination of both ids (R3.1) using a joined string with a NUL separator, since object identity and plain string concatenation could collide across id pairs (e.g. `"a" + "bc"` vs `"ab" + "c"`); the separator is never valid inside a `facilityId`/`commodityId` because both must be non-blank strings but the NUL character is not excluded by R1.3 — using it as a map key internally is still safe because the raw ids are also stored on `Series` and used directly when constructing output, so a pathological id containing NUL cannot forge a collision for anything the caller observes.

`Series.reports` holds every Accepted_Report (R2.2), which doubles as the input to `replaySeriesAt` (R23) and the data R20's balance check and R17's "latest report" rule need. `nonCensoredCount` and `lastShiftConfirmedAtReport` are small pieces of derived bookkeeping kept on `Series` so `stepSeries` does not have to rescan `reports` on every call; they are recomputed for free whenever `replaySeriesAt` folds from `emptySeries`.

### Deriving `raisedPeriod`

- **`stockout` (R17.1):** walk `Series.reports` backward from the latest Accepted_Report at or before the Reading_Period while `stockOnHand === 0` holds on consecutive Accepted_Reports; `raisedPeriod` is the `period` of the earliest report in that unbroken run. This is a bounded backward scan over `stockOnHand` only.
- **`stockoutRisk` (R17.2):** this needs a replay of the filter, because `periodsOfStock` as of an earlier report depends on the Baseline, Breach_Run and Forecast_Consumption at that report, not on `stockOnHand` alone. Fold `stepSeries` forward over the Series' reports up to the Reading_Period (via `replaySeriesAt`, or an equivalent single forward fold that records `periodsOfStock` after each report). Then take the earliest report of the latest unbroken run, ending at the latest report, in which `stockOnHand > 0` and `periodsOfStock < leadTimePeriods`; `raisedPeriod` is that report's `period`. A backward scan of stock numbers would give a different start period whenever the baseline changed during the run.
- **`silent` (R18.2):** `latestAcceptedPeriod + silencePeriods`, independent of how far past that the Reading_Period is (R18.1, R21.2) — so repeated reads while a Series stays silent return the same `raisedPeriod` (R21.2) and a read closer to the first missed report could still show the same fixed value once the threshold is crossed.
- **`consumptionShift` (R19.1, R19.3):** the `period` of the Accepted_Report whose `stepSeries` call produced a `ShiftEvent` (i.e. the report that made `breachRun` reach `persistK`). `index.ts`/`signals.ts` keep this Signal "active" for every Reading_Period from that `raisedPeriod` up to, but not including, the Series' next Accepted_Report's period — tracked by comparing the Reading_Period against `lastShiftConfirmedAtReport`'s position and the following report's `period`, not by storing a separate expiry timestamp. This matches R19.3 exactly: the Signal is live until a newer Accepted_Report exists for the Series, regardless of how many periods that next report is away.
- **`dataQuality` (R20.7):** the `period` of the latest Accepted_Report at or before the Reading_Period, whenever that specific report fails its own balance check against the one immediately before it (R20.1); recomputed per Reading_Period from the two most recent Accepted_Reports in the replayed window, so it naturally disappears once a later, balanced report becomes the latest (R20.5) and never needs its own stored lifetime flag.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Prework analysis (see tool output) classified every acceptance criterion and then was reduced by reflection: several criteria describe the same observable behavior from different angles (for example, R4.3, R9.1, and R12.1 all say "this report must not change the stored baseline," and R10/R11's breach-run counting is only observable through the class transitions in R11, so it is folded into one state-machine property). The properties below are the result of that reflection.

### Property 1: Invalid reports never change the state

*For any* `State` and *any* `ReportEvent` that fails validation (a non-integer, out-of-range, or non-numeric `period`; a non-finite or negative `stockOnHand`, `consumed`, or `received`; or a missing, blank, or non-string `facilityId`/`commodityId`), calling `ingest` SHALL return a `State` deeply equal to the input `State`, without throwing, and a subsequent `ingest` of a valid report SHALL produce the same result whether or not the invalid report was ingested first.

**Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.5**

### Property 2: Duplicate and out-of-order reports are ignored

*For any* `State`, *any* Series within it, and *any* `ReportEvent` for that Series whose `period` is less than or equal to the `period` of that Series' last Accepted_Report (including equal `period` with different field values), calling `ingest` SHALL return a `State` deeply equal to the input `State`, without throwing.

**Validates: Requirements 2.1, 2.3, 2.4**

### Property 3: Accepted reports append exactly one, and series stay independent

*For any* `State` and *any* valid `ReportEvent` whose `period` is greater than its Series' last Accepted_Report (or whose Series has none), calling `ingest` SHALL increase that Series' report count by exactly 1 and SHALL leave every other Series in the `State` — its reports, Baseline, breach run, and Series_Class — deeply equal to its value before the call.

**Validates: Requirements 2.2, 3.1, 3.2, 3.3, 3.4**

### Property 4: Baseline changes only on a non-censored, non-breach-run report

*For any* Series and *any* Accepted_Report that is censored (`stockOnHand` is 0) or occurs while `breachRun` is 1 or more, the Baseline mean and variance after `ingest` SHALL be bit-identical to their values before that report; conversely, the first non-censored Accepted_Report of a Series SHALL set mean to its `consumed` and variance to 0, and each later non-censored, non-breach-run report SHALL update mean and variance by exactly the EWMA formula (`mean' = mean + alpha * (consumed - mean)`, `variance' = (1 - alpha) * (variance + alpha * (consumed - mean)^2)`) applied to the Baseline as it stood before that report.

**Validates: Requirements 4.1, 4.2, 4.3, 7.3, 9.1, 12.1, 12.2, 12.3**

### Property 5: Baseline and breach test depend only on `consumed`

*For any* two otherwise-identical Accepted_Reports that differ only in `received` (with `consumed` and `stockOnHand` held equal), `ingest` SHALL produce identical breach classification and identical resulting Baseline for both; in particular, *for any* report with `received` greater than 0 whose `consumed` does not exceed `mean + kSigma * effectiveSd`, the report SHALL be classified as a non-breach regardless of the size of `received`, and `breachRun` SHALL be set to 0.

**Validates: Requirements 4.4, 8.1, 8.2, 8.3**

### Property 6: Warm-up suppresses breach and consumptionShift, not other signals

*For any* Series with fewer than `warmupReports` non-censored Accepted_Reports before the current report, the current report SHALL never be classified as a Breach regardless of its `consumed` value, SHALL leave `breachRun` at 0, and SHALL cause `signalsAt` to raise no `consumptionShift` Signal for that Series at that period; stock, silence, and data-quality Signals SHALL still be evaluated normally for that Series at that period.

**Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 19.4**

### Property 7: Breach is `consumed` above the floored band, tested against the prior baseline

*For any* post-warm-up, non-censored Accepted_Report, it SHALL be classified as a Breach if and only if its `consumed` is strictly greater than the Baseline mean, as it stood immediately before that report, plus `kSigma` times the Effective_Sd (the larger of that prior Baseline's standard deviation and `minSd`); consequently, *for any* series whose Baseline variance is 0 and *any* `consumed` value that increases by less than `kSigma * minSd`, the report SHALL never be a Breach.

**Validates: Requirements 5.1, 5.2, 5.3, 5.4, 7.1, 7.2, 7.4, 7.5, 7.6**

### Property 8: Censored reports leave the filter's bookkeeping untouched

*For any* Accepted_Report with `stockOnHand` equal to 0, the Series' Baseline mean, Baseline variance, `breachRun`, and non-censored warm-up count SHALL all be identical after `ingest` to their values before that report, so the report counts as neither a Breach nor a non-breach.

**Validates: Requirements 9.1, 9.2, 9.3, 10.4**

### Property 9: Breach run drives classification, and only `persistK` consecutive breaches confirm a shift

*For any* Series, after every Accepted_Report that is not censored and not rejected: if the report confirms a shift (a shift event is emitted), the Series_Class SHALL be `structuralShift` and `breachRun` SHALL be 0; otherwise `breachRun` SHALL be exactly 1 more than its value before the report if the report is a Breach, and exactly 0 if the report is a non-breach with `stockOnHand` greater than 0, and the Series_Class SHALL be `normal` when `breachRun` is 0 and `transientSpike` when `breachRun` is at least 1 and less than `persistK`. Consequently, *for any* run of accepted reports, a single isolated Breach SHALL never make the Series_Class `structuralShift`, and *for any* run of exactly `persistK` consecutive Breaches, the Series_Class SHALL become `structuralShift`.

**Validates: Requirements 10.1, 10.2, 10.3, 10.5, 10.6, 11.1, 11.2, 11.3, 11.4, 11.5**

### Property 10: `transientSpike` never raises an advisory-becomes-action escalation by itself

*For any* Series whose Series_Class is `transientSpike`, `signalsAt` SHALL raise no `consumptionShift` Signal and no Signal of tier `action` for that Series that is attributable to the classification alone.

**Validates: Requirements 11.6**

### Property 11: Structural shift resets the baseline to the run's mean

*For any* Series whose `breachRun` reaches `persistK` on an Accepted_Report, the Baseline mean immediately afterward SHALL equal the arithmetic mean of `consumed` over exactly the reports in that breach run, the Baseline variance SHALL be 0, and `breachRun` SHALL be 0; consequently, the next Accepted_Report whose `consumed` equals that new mean SHALL NOT itself re-confirm `structuralShift` (since `breachRun` must again reach `persistK` from 0).

**Validates: Requirements 13.1, 13.2, 13.3, 13.4**

### Property 12: Forecast consumption is the floored baseline mean

*For any* Series, `forecastConsumption` SHALL return a finite number greater than or equal to `minConsumption`, equal to `minConsumption` when the Series has no Baseline, and otherwise exactly the larger of the Baseline mean and `minConsumption` for every `breachRun` value. Changing the `consumed` values of reports inside an open breach run SHALL NOT change the result. Calling it SHALL leave the Series unchanged.

**Validates: Requirements 14.1, 14.2, 14.3, 14.4**

### Property 13: Periods of stock is stock divided by forecast, never negative, monotone in stock

*For any* Series with at least one Accepted_Report at or before the Reading_Period, `periodsOfStock` SHALL equal that report's `stockOnHand` divided by `forecastConsumption`, SHALL be a finite number greater than or equal to 0 (exactly 0 when `stockOnHand` is 0), SHALL be `null` when the Series has no Accepted_Report at or before the Reading_Period, and, *for any* two Series with identical history except a higher latest `stockOnHand`, the one with higher `stockOnHand` SHALL have a `periodsOfStock` that is greater than or equal to the other's.

**Validates: Requirements 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 22.6**

### Property 14: Signals have a valid kind/tier/periodsOfStock shape with no duplicate keys

*For any* `State` and Reading_Period, every Signal returned by `signalsAt` SHALL have `kind` in `{stockout, stockoutRisk, silent, consumptionShift, dataQuality}`, `tier` equal to `action` for `{stockout, stockoutRisk, silent}` and `advisory` for `{consumptionShift, dataQuality}`, `periodsOfStock` a finite number greater than or equal to 0 for `{stockout, stockoutRisk, consumptionShift}` and `null` for `{silent, dataQuality}`, and the returned list SHALL contain at most one Signal for each (facilityId, commodityId, kind) combination.

**Validates: Requirements 16.1, 16.2, 16.3, 16.4, 16.5, 16.6, 21.1**

### Property 15: Stockout and stockout-risk are raised from the latest report and are mutually exclusive

*For any* Series and Reading_Period whose latest Accepted_Report at or before it has `stockOnHand` equal to 0, `signalsAt` SHALL raise exactly one `stockout` Signal with `periodsOfStock` 0 and `raisedPeriod` equal to the start of the latest unbroken run of zero-stock Accepted_Reports, and no `stockoutRisk` Signal; *for any* such Series whose latest report instead has `stockOnHand` greater than 0 and `periodsOfStock` strictly less than `leadTimePeriods`, `signalsAt` SHALL raise exactly one `stockoutRisk` Signal with the computed `periodsOfStock` and `raisedPeriod` equal to the start of the latest unbroken run satisfying that condition; *for any* Series with `periodsOfStock` greater than or equal to `leadTimePeriods`, or with no Accepted_Report at or before the Reading_Period, `signalsAt` SHALL raise neither. The `stockoutRisk` `raisedPeriod` SHALL be derived from `periodsOfStock` computed by replaying the filter as of each earlier report, not from `stockOnHand` alone. The test for this property MUST include a series whose baseline changes during the run (for example, a structural shift or a rising baseline), so that a stock-only scan would give a different start period.

**Validates: Requirements 17.1, 17.2, 17.3, 17.4, 17.5, 17.6**

### Property 16: Silence is raised exactly once per stretch with a stable `raisedPeriod`

*For any* Series and Reading_Period such that the Reading_Period minus the Series' latest Accepted_Report period is greater than or equal to `silencePeriods`, `signalsAt` SHALL raise exactly one `silent` Signal with `raisedPeriod` equal to that latest period plus `silencePeriods`; this holds, with the identical `raisedPeriod`, for every later Reading_Period for which the Series remains silent since the same latest Accepted_Report; *for any* Series with no Accepted_Report at or before the Reading_Period, or whose gap is less than `silencePeriods`, `signalsAt` SHALL raise no `silent` Signal for it, and SHALL raise no Signal of any kind when it has no Accepted_Report at all at or before the Reading_Period.

**Validates: Requirements 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 21.2, 21.3, 21.4**

### Property 17: Consumption shift is raised once per confirmed structural shift and stays active until the next report

*For any* Series and the Accepted_Report whose processing makes `breachRun` reach `persistK` (confirming `structuralShift`), `signalsAt` SHALL raise exactly one `consumptionShift` Signal with `raisedPeriod` equal to that report's `period`, for every Reading_Period from that `period` up to, but not including, the `period` of the Series' next Accepted_Report; `signalsAt` SHALL raise no further `consumptionShift` Signal for that Series while its Series_Class remains `structuralShift` without an intervening new confirmation.

**Validates: Requirements 19.1, 19.2, 19.3, 19.5**

### Property 18: Data quality is raised exactly when consecutive-period stock is unbalanced

*For any* Series whose latest Accepted_Report at or before the Reading_Period has an immediately preceding Accepted_Report (consecutive `period`), `signalsAt` SHALL raise one `dataQuality` Signal with `raisedPeriod` equal to that latest report's `period` if and only if the absolute difference between its `stockOnHand` and (previous `stockOnHand` plus `received` minus `consumed`) is strictly greater than `balanceTolerance` (a difference exactly equal to `balanceTolerance` counts as balanced); *for any* Series whose latest Accepted_Report has no immediately preceding one, or whose balance inputs are missing or non-finite, `signalsAt` SHALL raise no `dataQuality` Signal for it; this Signal SHALL disappear once a later, balanced or gap-skipped report becomes the latest.

**Validates: Requirements 20.1, 20.2, 20.3, 20.4, 20.5, 20.6, 20.7**

### Property 19: Signals are totally ordered, deterministically, independent of input order

*For any* set of Signals, `orderByUrgency` SHALL return them sorted first by kind rank (`stockout` < `stockoutRisk` < `silent` < `consumptionShift` < `dataQuality`), then by ascending `periodsOfStock` with `null` sorted after every numeric value within the same kind, then by `facilityId`, then by `commodityId`, both compared by UTF-16 code-unit order; this order SHALL be the same regardless of the order the Signals were supplied in, and no two Signals with different (facilityId, commodityId, kind) SHALL compare as equal.

**Validates: Requirements 22.1, 22.2, 22.3, 22.4, 22.5**

### Property 20: Reading a past period uses only reports at or before it

*For any* `State` and *any* integer Reading_Period in range, `signalsAt` SHALL return a Signal list deeply equal to the one returned by `signalsAt` called on a comparison `State` built from the full `State`'s stored Accepted_Reports whose `period` is at or before the Reading_Period, in stored order (not from the raw input stream); *for any* Reading_Period that is not an integer in `[0, Number.MAX_SAFE_INTEGER]` (including negative, fractional, NaN, Infinity, or non-numeric values), `signalsAt` SHALL return an empty list without throwing and without changing the `State`; *for any* valid Reading_Period with no Accepted_Report at or before it anywhere in the `State`, `signalsAt` SHALL return an empty list.

**Validates: Requirements 23.1, 23.2, 23.3, 23.4, 23.5**

### Property 21: `ingest` and `signalsAt` are pure and deterministic

*For any* `State`, `ReportEvent`, Reading_Period, and `Config`, calling `ingest` or `signalsAt` more than once with deeply equal arguments SHALL return deeply equal output every time; after any call, the input `State` and input `ReportEvent` SHALL remain deeply equal to a snapshot taken before the call, and `ingest`'s returned `State` SHALL share no mutable reference with its input `State`.

**Validates: Requirements 24.1, 24.2**

### Property 22: Ingesting a sequence once equals replaying only its accepted reports in order

*For any* sequence of 0 to 1,000 `ReportEvent`s applied to an empty `State` in order via repeated `ingest` calls, the resulting Signals (via `signalsAt` at the final period) SHALL be deeply equal to the Signals obtained by first filtering that sequence down to the reports that were actually accepted, and then re-`ingest`-ing only those, in their original order, into a fresh empty `State`.

**Validates: Requirements 24.4**

### Property 23: `buildConfig` validates every field once and never lets `ingest`/`signalsAt` throw

*For any* override object, `buildConfig` SHALL throw an error whose message names the specific invalid field when that field is out of range (`alpha` not in `(0, 1]`; `minSd` below 0; `minConsumption` not greater than 0; `kSigma`, `warmupReports`, `leadTimePeriods`, `silencePeriods`, or `balanceTolerance` not a finite number of 0 or more; `persistK` not an integer of at least 1; `escalateAfterPeriods` or `ackGracePeriods` not an integer of 0 or more); *for any* override object with every field in range, `buildConfig` SHALL return a `Config` with the defaults from `src/core/config.ts` overridden only by the supplied fields; `ingest` and `signalsAt` SHALL never throw for any `Config` produced by `buildConfig`.

**Validates: Requirements 24.5**

Requirements 24.3 (no DOM/React/timer/`Date`/`performance`/`Math.random` references) and 25.1–25.6 (test-suite construction: using `fast-check` with Vitest, 100+ iterations per property, coverage of every exported function, and a sub-60-second single run) describe the structure of the source and test files rather than a runtime input/output behavior, so they are not expressed as properties here; they are enforced by code review, by ESLint/import restrictions, and by the Testing Strategy below rather than by a generated-input test. Threshold placement (tunable thresholds defined in `config.ts` and passed in through the Config argument) is a code-review guideline, not an acceptance criterion.

## Error Handling

Cyberstride's only two public entry points, `ingest` and `signalsAt`, never throw; every input-level problem they can encounter is handled by returning an unchanged value rather than raising an exception:

- A malformed `ReportEvent` (R1): `ingest` returns the input `State` unchanged (Property 1).
- A duplicate or out-of-order `ReportEvent` (R2): `ingest` returns the input `State` unchanged (Property 2).
- A malformed Reading_Period (R23.4): `signalsAt` returns `[]`.
- A `Series` with no qualifying Accepted_Report for a given Signal kind: that Signal kind is simply absent from the result; there is no error value to represent "not applicable."
- Missing or non-finite balance-check inputs (R20.6): the balance check for that report is skipped; no `dataQuality` Signal is raised and no exception is thrown.

The one place an exception is appropriate is configuration: `buildConfig` is called once per caller, typically at startup or in a test's setup, and a bad threshold is a programmer error the caller should see immediately rather than have silently clamped. `validateConfig` holds the range rules, and `buildConfig` merges the overrides over the defaults and then calls it. The error is a plain `Error` whose message names the offending field (for example, `"alpha must be in (0, 1]"`), per Property 23. Because `ingest` and `signalsAt` only ever receive a `Config` that already passed `buildConfig` (or the hand-written defaults in `config.ts`, which satisfy the same constraints by construction), they can assume a valid `Config` and are not required to re-validate it on every call — keeping the hot path free of redundant checks, per R24.5.

No other part of the module uses exceptions, `null` as a sentinel is used only where the data model already has a well-defined "absent" meaning (`Series.baseline` before the first non-censored report, `periodsOfStock` for a Series with no report, `periodsOfStock`/`raisedPeriod` semantics on `silent`/`dataQuality` Signals), and nothing in `src/core` logs or notifies, matching the steering file's requirement that rejection happens quietly.

## Testing Strategy

**Unit tests** (Vitest, specific examples and edge cases):
- `validate.ts`: one example per rejection reason in R1 (bad period type/range, bad numeric field, blank/missing id) and one example of a fully valid report accepted.
- `filter.ts`: the worked examples from the spec — first report seeds the baseline; a flat series with `minSd` flooring; a single breach followed by a non-breach returns to `normal`; a `persistK`-length run confirms `structuralShift` and resets the baseline to the run mean; a censored report mid-run changes nothing.
- `signals.ts`: one example per signal kind being raised and one per it being correctly absent (balanced report, ample stock, recently reporting, isolated breach); the stockout-over-stockoutRisk precedence case from R17.4.
- `config.ts`: one example per invalid field named in R24.5's list (including `escalateAfterPeriods` and `ackGracePeriods`, each required to be an integer of 0 or more), and one example of valid overrides merging correctly over defaults.
- `index.ts`: one integration-style example wiring `ingest` and `signalsAt` together across a short multi-period scenario (a handful of reports producing a predictable signal), to catch wiring mistakes that per-file unit tests cannot.

**Property tests** (Vitest + `fast-check`, minimum 100 runs each, one test per property above): each test imports `describe`, `it`, and `expect` explicitly from `vitest` (per the steering file and R25.1), is tagged in a comment with `Feature: cyberstride, Property {n}: {property text}`, and is placed in the `*.test.ts` file beside the source file that owns the behavior (Property 1–3 and the `Config`/determinism properties in `index.test.ts`; Properties 4–13 in `filter.test.ts`; Properties 14–19 in `signals.test.ts`; Property 20 split across `index.test.ts` for the integration-level equivalence and `filter.test.ts` for `replaySeriesAt`'s own correctness; Property 23 in `config.test.ts`).

Under amended R14 the baseline is frozen during a breach run, so a breach run on its own no longer moves the forecast; the forecast changes through non-breach baseline updates or when a structural shift is confirmed. Property 15 therefore needs a generator that produces confirmed structural shifts during the low-stock run, so that a stock-only backward scan would give a different `stockoutRisk` `raisedPeriod` than the filter replay. Add at least one fixed example of this case to `signals.test.ts`.

Generators are built with `fast-check` arbitraries composed in a small `arbitraries.ts` helper (not exported from the package, used only by tests): a `ReportEvent` arbitrary parameterized by validity (valid, invalid-period, invalid-number, invalid-id), a `Series`-building arbitrary that folds a random list of valid reports through `stepSeries` to reach an arbitrary but internally-consistent `Series`, and a `Config` arbitrary restricted to the valid ranges (plus a separate "deliberately out of range, in exactly one field" arbitrary for Property 23's error-naming half). Property tests assert invariants and directions — equality of two computed states, a boolean classification, an inequality on `periodsOfStock` — never an exact tuned number, per the steering file.

Assessment of property-based testing fit: this feature is a pure, deterministic transformation over structured data (reports in, state and signals out) with a large input space and genuine universal properties (round-trips between `ingest`-once and replay, invariants on the baseline, a total order on signals), so PBT is squarely appropriate here and is the primary testing tool; unit tests are kept intentionally few, reserved for worked examples and wiring.
