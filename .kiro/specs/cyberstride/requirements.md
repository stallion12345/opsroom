# Requirements Document

## Introduction

Cyberstride is the statistical filter and signal module in `src/core` of Opsroom. It ingests terse stock reports per (facility, commodity) series, keeps an exponentially weighted baseline of consumption, classifies each series as normal, transient spike, or structural shift, and raises a small set of signals only when a facility is heading for trouble. It also detects silence and stock-balance data-quality problems. All data is synthetic. The module is pure TypeScript with no browser APIs, no clock, and no randomness. Sources: `docs/opsroom-spec.md` sections 5, 6, 7 and 12, the amendments in `docs/opsroom-build-plan.md` section 2, and `steering/opsroom-kiro-steering.md`.

Requirement N is referred to as RN in this document, in the tasks, and in the tests.

Tunable thresholds are defined in `src/core/config.ts` and passed in through the Config argument. This is a design guideline enforced by code review, not a testable acceptance criterion.

Out of scope: escalation, the synthetic data generator, the evaluation harness, and the interface.

The ambiguities found in the sources are listed in the Decisions section, numbered 1 to 17. The user accepted every recommended answer, and the requirements below follow them. A reference such as (Q3) points to decision 3 in the Decisions section.

## Glossary

- **Cyberstride**: The pure TypeScript module in `src/core` that validates reports, maintains baselines, classifies series, and produces signals.
- **Report**: A `ReportEvent` with `facilityId`, `commodityId`, `period`, `stockOnHand`, `consumed`, and `received`.
- **Period**: A non-negative integer time index supplied as data. Cyberstride never reads a clock.
- **Series**: The ordered accepted Reports for one (facilityId, commodityId) pair.
- **Accepted_Report**: A Report that passed validation and was not ignored as duplicate or out of order.
- **State**: The immutable value that holds all Series and their derived baselines.
- **Baseline**: The exponentially weighted mean and variance of `consumed` for one Series.
- **Config**: The tunable values `alpha`, `kSigma`, `persistK`, `warmupReports`, `minSd`, `minConsumption`, `leadTimePeriods`, `silencePeriods`, `balanceTolerance`, `escalateAfterPeriods`, `ackGracePeriods`. The last two are used only by the sibling Escalation spec and are not read by Cyberstride logic. All eleven values are passed as an optional `config` argument to `ingest` and `signalsAt`, and default to the values in `src/core/config.ts`.
- **Effective_Sd**: The larger of the Baseline standard deviation and `minSd`.
- **Censored_Report**: An Accepted_Report whose `stockOnHand` is 0.
- **Breach**: An Accepted_Report that is not censored, is past warm-up, and has `consumed` greater than Baseline mean plus `kSigma` times Effective_Sd.
- **Breach_Run**: The count of consecutive Breaches in a Series, called `breachRun`.
- **Series_Class**: One of `normal`, `transientSpike`, `structuralShift`.
- **Forecast_Consumption**: The consumption rate used to project stock, per Requirement 14.
- **Periods_Of_Stock**: `stockOnHand` divided by Forecast_Consumption, called `periodsOfStock`. The interface may label it days.
- **Signal**: A record with `facilityId`, `commodityId`, `kind`, `tier`, `periodsOfStock`, and `raisedPeriod`.
- **Signal_Kind**: One of `stockout`, `stockoutRisk`, `silent`, `consumptionShift`, `dataQuality`.
- **Tier**: `action` or `advisory`.
- **Reading_Period**: The period passed to `signalsAt` as the point in time to read the State.
- **Urgency_Order**: The total order on Signals defined in Requirement 22.

## Requirements

### Requirement 1: Validate report numbers

**User Story:** As a logistics officer, I want malformed reports dropped quietly, so that one bad message cannot break the filter.

#### Acceptance Criteria

1. IF a Report has a `period` that is not an integer from 0 to 9,007,199,254,740,991 (`Number.MAX_SAFE_INTEGER`) inclusive, including NaN, Infinity, a fractional value, a negative value, or a non-number type, THEN THE Cyberstride SHALL return the State unchanged, with no field of the State modified.
2. IF a Report has a `stockOnHand`, `consumed`, or `received` that is not a finite number greater than or equal to 0, including NaN, Infinity, -Infinity, a negative value, a missing value, or a non-number type, THEN THE Cyberstride SHALL return the State unchanged, with no field of the State modified.
3. IF a Report has a `facilityId` or `commodityId` that is missing, not a string, an empty string, or a string containing only whitespace characters, THEN THE Cyberstride SHALL return the State unchanged, with no field of the State modified.
4. IF a Report is rejected under criteria 1, 2, or 3, THEN THE Cyberstride SHALL complete the call without throwing an exception and without emitting an error message or notification to the user.
5. IF a Report is rejected under criteria 1, 2, or 3, THEN THE Cyberstride SHALL process the next Report submitted to it using the unchanged State, with the same result as if the rejected Report had never been submitted.

### Requirement 2: Ignore duplicate and out-of-order reports

**User Story:** As a logistics officer, I want repeated or late reports ignored, so that the baseline is not corrupted.

#### Acceptance Criteria

1. IF a Report has a `period` less than or equal to the `period` of the last Accepted_Report of its Series, THEN THE Cyberstride SHALL return a State that is deeply equal to the input State, with no Series gaining or losing any Report and no Accepted_Report in any Series changed.
2. WHEN a valid Report has a `period` greater than the `period` of the last Accepted_Report of its Series, or its Series has no Accepted_Report, THE Cyberstride SHALL append the Report to the end of that Series, increasing the Series length by exactly 1 and leaving every other Series unchanged.
3. IF a Report is ignored under criterion 1, THEN THE Cyberstride SHALL return the State without throwing an exception and without emitting an error indication to the caller.
4. IF a Report has a `period` equal to the `period` of an existing Accepted_Report of its Series but different values from that Accepted_Report, THEN THE Cyberstride SHALL ignore the Report under criterion 1 and keep the existing Accepted_Report unchanged.

### Requirement 3: Keep series independent

**User Story:** As a logistics officer, I want each facility and commodity judged on its own history, so that one series cannot hide or trigger another.

#### Acceptance Criteria

1. THE Cyberstride SHALL maintain exactly one Baseline, one Breach_Run, and one Series_Class for each unique (facilityId, commodityId) pair, keyed by the combination of both identifiers.
2. WHEN a Report is accepted for one Series, THE Cyberstride SHALL update only the Baseline, Breach_Run, and Series_Class of that Series and leave the stored values of every other Series unchanged, including Baseline, Breach_Run, and Series_Class.
3. WHEN a Report is accepted for a (facilityId, commodityId) pair that has no existing Series, THE Cyberstride SHALL create a new Series for that pair with its own initial Baseline, Breach_Run, and Series_Class, without modifying any existing Series.
4. IF a Report is rejected for one Series, THEN THE Cyberstride SHALL leave the Baseline, Breach_Run, and Series_Class of every Series, including the targeted Series, unchanged.

### Requirement 4: Maintain the exponentially weighted baseline

**User Story:** As a logistics officer, I want a baseline that follows normal demand, so that routine fluctuation is not flagged.

#### Acceptance Criteria

1. WHEN the first non-censored Accepted_Report of a Series arrives, THE Cyberstride SHALL set the Baseline mean to that report's `consumed` and the Baseline variance to 0 (Q1).
2. WHEN a non-censored Accepted_Report that is not part of a Breach_Run arrives after the Baseline has been initialised, THE Cyberstride SHALL compute `delta = consumed - previous mean`, then set the new Baseline mean to `previous mean + alpha * delta` and the new Baseline variance to `(1 - alpha) * (previous variance + alpha * delta^2)`, where `alpha` is the configured value in the range greater than 0 and at most 1 (Q2).
3. IF an Accepted_Report is censored (`stockOnHand` is 0) or is part of a Breach_Run, THEN THE Cyberstride SHALL leave the Baseline mean and variance exactly equal to their values before that report.
4. THE Cyberstride SHALL derive the Baseline from `consumed` only, so that changing `received` or `stockOnHand` on a non-censored report, with `consumed` held constant, produces the same Baseline mean and variance.

### Requirement 5: Floor the standard deviation

**User Story:** As a logistics officer, I want a flat series not to make every small change a breach, so that quiet facilities stay quiet.

#### Acceptance Criteria

1. WHEN the Breach test is evaluated for a non-censored Accepted_Report that is past warm-up, THE Cyberstride SHALL compute the Effective_Sd as the larger of the Baseline standard deviation (the square root of the Baseline variance) and `minSd`.
2. WHILE a Series has Baseline variance 0, THE Cyberstride SHALL use `minSd` as the Effective_Sd for the Breach test.
3. WHERE the Baseline standard deviation is greater than `minSd`, THE Cyberstride SHALL use the Baseline standard deviation unchanged as the Effective_Sd.
4. WHEN the Effective_Sd is computed, THE Cyberstride SHALL leave the stored Baseline mean and variance unchanged by the flooring.

### Requirement 6: Suppress breach classification during warm-up

**User Story:** As a logistics officer, I want no consumption-based judgement before the baseline has data, so that new series do not raise false alarms.

#### Acceptance Criteria

1. WHEN a Report is evaluated for a Series that has fewer than `warmupReports` (default 7) non-censored Accepted_Reports before the current Report, THE Cyberstride SHALL classify the current Report as not a Breach, set `breachRun` to 0, and update the Baseline with the current Report's `consumed` value (Q3).
2. WHEN a Report is evaluated for a Series that has fewer than `warmupReports` non-censored Accepted_Reports before the current Report, THE Cyberstride SHALL raise zero `consumptionShift` Signals for that Series.
3. WHEN a Report is evaluated for a Series that has fewer than `warmupReports` non-censored Accepted_Reports before the current Report, THE Cyberstride SHALL evaluate `stockout`, `stockoutRisk`, `silent`, and `dataQuality` Signals using the same rules as outside warm-up (Q3).
4. IF the current Report in a warm-up Series has `stockOnHand` equal to 0, THEN THE Cyberstride SHALL leave the Baseline unchanged, SHALL NOT count the Report toward `warmupReports`, and SHALL classify it as neither Breach nor non-Breach.
5. WHEN a Series has `warmupReports` or more non-censored Accepted_Reports before the current Report, THE Cyberstride SHALL end warm-up for that Series and apply normal Breach classification to the current Report.

### Requirement 7: Detect a breach

**User Story:** As a logistics officer, I want unusually high consumption detected, so that demand changes surface.

#### Acceptance Criteria

1. WHEN a non-censored Accepted_Report past warm-up has `consumed` greater than Baseline mean plus `kSigma` times Effective_Sd, THE Cyberstride SHALL classify the Report as a Breach.
2. WHEN a non-censored Accepted_Report past warm-up has `consumed` less than or equal to Baseline mean plus `kSigma` times Effective_Sd, THE Cyberstride SHALL classify the Report as a non-breach.
3. THE Cyberstride SHALL evaluate the Breach test against the Baseline as it stood before the current Report (Q4), so that the current Report's `consumed` value has no effect on the Baseline mean or Effective_Sd used in its own test.
4. THE Cyberstride SHALL use only `consumed` in the Breach test, so that a change in `received` or `stockOnHand` alone never causes a Breach.
5. WHEN an Accepted_Report is censored because `stockOnHand` is 0, THE Cyberstride SHALL classify the Report as neither a Breach nor a non-breach.
6. THE Cyberstride SHALL use an Effective_Sd of at least `minSd` in the Breach test, so that a flat series with a standard deviation of 0 does not classify every increase as a Breach.

### Requirement 8: Ignore restocks as consumption

**User Story:** As a logistics officer, I want a delivery never to look like heavy demand, so that restocks do not raise false shifts.

#### Acceptance Criteria

1. WHEN THE Cyberstride processes an Accepted_Report, THE Cyberstride SHALL compute the Breach test and every Baseline update (mean and variance) from `consumed` only, so that two Accepted_Reports with equal `consumed` and different `received` yield identical Breach results and identical Baseline values.
2. WHEN an Accepted_Report has `received` greater than 0 and `consumed <= mean + kSigma * sd` (where `sd` is not below `minSd`), THE Cyberstride SHALL classify the Report as a non-breach regardless of the resulting `stockOnHand` or the size of `received`.
3. WHEN an Accepted_Report has `received` greater than 0 and is classified as a non-breach, THE Cyberstride SHALL set `breachRun` to 0 and report the series state as `normal`, so that a delivery never starts or extends a breach run.

### Requirement 9: Treat zero stock as censored demand

**User Story:** As a logistics officer, I want consumption at zero stock ignored by the filter, so that a stockout does not teach the baseline that demand fell.

#### Acceptance Criteria

1. WHEN an Accepted_Report has `stockOnHand` equal to 0, THE Cyberstride SHALL leave both the Baseline mean and the Baseline variance for that series identical to their values before the report, regardless of the `consumed` value (0 or more).
2. WHEN an Accepted_Report has `stockOnHand` equal to 0, THE Cyberstride SHALL count the Report as neither a Breach nor a non-breach, so that the Breach_Run keeps its prior value. The Breach_Run is not incremented and not reset to 0 (Q6).
3. WHEN an Accepted_Report has `stockOnHand` equal to 0, THE Cyberstride SHALL leave the warm-up count identical to its value before the report, so that the Report does not move the series toward the `warmupReports` threshold (Q3).

### Requirement 10: Count breach runs

**User Story:** As a logistics officer, I want to know how many breaches in a row occurred, so that blips are told apart from real shifts.

#### Acceptance Criteria

1. WHEN an Accepted_Report for a series is a Breach, THE Cyberstride SHALL increase that series' Breach_Run by exactly 1.
2. WHEN an Accepted_Report for a series is a non-breach and its stockOnHand is greater than 0, THE Cyberstride SHALL set that series' Breach_Run to 0.
3. THE Cyberstride SHALL count a Breach_Run over consecutive Accepted_Reports of the same series, not over consecutive periods, so that a period with no Accepted_Report neither increases nor resets the Breach_Run (Q7).
4. WHEN an Accepted_Report has a stockOnHand of 0, THE Cyberstride SHALL leave the Breach_Run of that series unchanged, because the report is censored demand and counts as neither a Breach nor a non-breach.
5. WHEN a report is not an Accepted_Report, THE Cyberstride SHALL leave the Breach_Run of its series unchanged.
6. WHEN the first report of a series is processed, THE Cyberstride SHALL treat the Breach_Run of that series as 0 before applying criteria 1 to 5.

### Requirement 11: Classify the series

**User Story:** As a logistics officer, I want each series labelled normal, transient spike, or structural shift, so that only lasting changes are escalated.

#### Acceptance Criteria

1. WHILE the Breach_Run is 0, THE Cyberstride SHALL assign the Series_Class `normal`, except on the Accepted_Report that confirms a structural shift under criterion 3.
2. WHILE the Breach_Run is at least 1 and less than `persistK` (default 3), THE Cyberstride SHALL assign the Series_Class `transientSpike`.
3. WHEN an Accepted_Report makes the Breach_Run reach `persistK`, THE Cyberstride SHALL assign the Series_Class `structuralShift` and SHALL then reset the Breach_Run to 0 (R13.3), so that the confirming report has Series_Class `structuralShift` and Breach_Run 0. The Series_Class stays `structuralShift` until the next non-censored Accepted_Report is classified.
4. WHEN an accepted report has `consumed` less than or equal to `mean + kSigma * sd` and `stockOnHand` above 0, THE Cyberstride SHALL set the Breach_Run to 0 and assign the Series_Class `normal`.
5. IF an accepted report has `stockOnHand` of 0, THEN THE Cyberstride SHALL leave the Breach_Run and the Series_Class unchanged, because the report counts as neither a breach nor a non-breach.
6. IF the Series_Class is `transientSpike`, THEN THE Cyberstride SHALL NOT raise a `consumptionShift` Signal and SHALL NOT raise any Signal whose Tier is action because of the Series_Class.

### Requirement 12: Freeze the baseline during a breach run

**User Story:** As a logistics officer, I want a spike not to teach the filter to ignore it, so that persistent changes are still detected.

#### Acceptance Criteria

1. WHILE the Breach_Run is at least 1, WHEN an Accepted_Report is received for the Series, THE Cyberstride SHALL leave the Baseline mean and Baseline variance equal, to the last bit, to their values before that report, whether or not the report is itself a Breach.
2. WHEN a Breach occurs and the resulting Breach_Run is at least 1, THE Cyberstride SHALL exclude that Breach's `consumed` value from the Baseline mean and Baseline variance.
3. WHILE the Breach_Run is at least 1, WHEN a Censored_Report is received, THE Cyberstride SHALL leave the Baseline mean, Baseline variance, and Breach_Run unchanged.

### Requirement 13: Reset the baseline on structural shift

**User Story:** As a logistics officer, I want the baseline to adopt the new demand level once a shift is confirmed, so that the filter stops reporting the same shift.

#### Acceptance Criteria

1. WHEN the Series_Class becomes `structuralShift`, THE Cyberstride SHALL set the Baseline mean to the arithmetic mean of the `consumed` values of all observations in the Breach_Run, computed before the Breach_Run is reset (Q5).
2. WHEN the Series_Class becomes `structuralShift`, THE Cyberstride SHALL set the Baseline variance to 0 (Q5).
3. WHEN the Series_Class becomes `structuralShift`, THE Cyberstride SHALL record the shift confirmation and then set the Breach_Run length to 0, so that the confirmation record exists before the Breach_Run is cleared (Q5).
4. WHEN the Baseline mean, Baseline variance, and Breach_Run have been reset for a `structuralShift`, THE Cyberstride SHALL NOT report `structuralShift` again for the same shift on the next observation whose `consumed` value equals the new Baseline mean.

### Requirement 14: Forecast consumption

**User Story:** As a logistics officer, I want a stable consumption forecast that a single transient breach cannot inflate, so that stock risk follows confirmed demand.

#### Acceptance Criteria

1. WHILE a Series has a Baseline, THE Cyberstride SHALL compute Forecast_Consumption as the larger of the Baseline mean and `minConsumption` (default 0.5), for every Breach_Run value, and SHALL NOT use the mean of `consumed` over the current Breach_Run.
2. WHEN a `structuralShift` is confirmed, THE Cyberstride SHALL compute Forecast_Consumption from that report onward from the reset Baseline mean, which equals the run mean (Requirement 13).
3. WHILE a Series has no Baseline because it has no non-censored Accepted_Report, THE Cyberstride SHALL use `minConsumption` as Forecast_Consumption (Q8).
4. WHEN Forecast_Consumption is computed, THE Cyberstride SHALL return a finite number greater than or equal to `minConsumption`, and SHALL leave the Baseline, Breach_Run and stored Series state unchanged.

> **Amended:** Criteria 1 and 2 previously set Forecast_Consumption to the largest of the Baseline mean, the Breach_Run mean, and `minConsumption` while the Breach_Run was 1 or more. The seeds 1–20 diagnosis showed that every Cyberstride false action was `stockoutRisk`, and that 40 of 40 spike series plus about 50 clean series raised one. The Breach_Run mean multiplied the forecast on a single transient breach and dropped `periodsOfStock` below `leadTimePeriods`. Trade-off: during a real rise the forecast lags by up to `persistK` − 1 reports until the shift is confirmed.

### Requirement 15: Compute periods of stock

**User Story:** As a logistics officer, I want to see how many periods of stock remain, so that I can judge urgency.

#### Acceptance Criteria

1. WHEN a Series has at least one Accepted_Report, THE Cyberstride SHALL compute Periods_Of_Stock as the `stockOnHand` of the latest Accepted_Report divided by Forecast_Consumption, with no rounding applied to the result.
2. THE Cyberstride SHALL rely on the Config rule that `minConsumption` is greater than 0 (R24 criterion 5), so that Forecast_Consumption is always greater than 0 and the division is always defined.
3. FOR ALL Series states (normal, transient spike, structural shift, warm-up, and `stockOnHand` of 0), THE Cyberstride SHALL produce a Periods_Of_Stock that is a finite number greater than or equal to 0.
4. IF a Series has no Accepted_Report, THEN THE Cyberstride SHALL report Periods_Of_Stock as null and SHALL NOT throw an error.
5. WHEN the latest Accepted_Report has `stockOnHand` of 0, THE Cyberstride SHALL produce a Periods_Of_Stock of exactly 0.
6. WHEN Periods_Of_Stock is read as of a past period, THE Cyberstride SHALL use only Accepted_Reports at or before that period.

### Requirement 16: Define signals, kinds, and tiers

**User Story:** As a logistics officer, I want a small fixed set of signals with clear tiers, so that I know which need action.

#### Acceptance Criteria

1. THE Cyberstride SHALL produce Signals whose `kind` is exactly one of `stockout`, `stockoutRisk`, `silent`, `consumptionShift`, or `dataQuality`, and SHALL NOT produce a Signal with any other `kind` value.
2. THE Cyberstride SHALL set `tier` to `action` on every Signal of kind `stockout`, `stockoutRisk`, or `silent`.
3. THE Cyberstride SHALL set `tier` to `advisory` on every Signal of kind `consumptionShift` or `dataQuality`.
4. THE Cyberstride SHALL set `periodsOfStock` to a finite number greater than or equal to 0 on every Signal of kind `stockout`, `stockoutRisk`, or `consumptionShift`.
5. THE Cyberstride SHALL set `periodsOfStock` to null on every Signal of kind `silent` or `dataQuality` (Q9).
6. THE Cyberstride SHALL hold at most one Signal at a time for each combination of facility, commodity, and `kind`.

### Requirement 17: Raise stockout and stockout risk

**User Story:** As a logistics officer, I want to be told when stock is gone or will run out before resupply could arrive, so that I can act in time.

#### Acceptance Criteria

1. WHEN the latest Accepted_Report at or before the Reading_Period has `stockOnHand` equal to 0, THE Cyberstride SHALL raise exactly one `stockout` Signal for that Series with `periodsOfStock` equal to 0 and `raisedPeriod` equal to the `period` of the earliest Accepted_Report in the latest unbroken run of Accepted_Reports at or before the Reading_Period that all have `stockOnHand` equal to 0.
2. WHEN the latest Accepted_Report at or before the Reading_Period has `stockOnHand` greater than 0 and Periods_Of_Stock is strictly less than `leadTimePeriods`, THE Cyberstride SHALL raise exactly one `stockoutRisk` Signal for that Series with `periodsOfStock` equal to the computed Periods_Of_Stock and `raisedPeriod` equal to the `period` of the earliest Accepted_Report in the latest unbroken run of Accepted_Reports at or before the Reading_Period for which `stockOnHand` is greater than 0 and Periods_Of_Stock, computed as of that report, is less than `leadTimePeriods`, where Periods_Of_Stock computed as of a report is the value obtained by replaying the filter (Baseline, Breach_Run, and Forecast_Consumption per Requirements 4 to 14) over the Accepted_Reports of the Series up to and including that report, and not by scanning `stockOnHand` alone.
3. WHEN the latest Accepted_Report at or before the Reading_Period has `stockOnHand` greater than 0 and Periods_Of_Stock is greater than or equal to `leadTimePeriods`, THE Cyberstride SHALL raise no `stockout` Signal and no `stockoutRisk` Signal for that Series.
4. WHILE a `stockout` Signal is active for a Series, THE Cyberstride SHALL raise no `stockoutRisk` Signal for that Series (Q10).
5. THE Cyberstride SHALL evaluate `stockout` and `stockoutRisk` from the latest Accepted_Report at or before the Reading_Period, regardless of how many periods old that report is (Q11).
6. IF a Series has no Accepted_Report at or before the Reading_Period, THEN THE Cyberstride SHALL raise no `stockout` Signal and no `stockoutRisk` Signal for that Series.

### Requirement 18: Detect silence

**User Story:** As a logistics officer, I want a facility that stops reporting to raise a signal, so that missing reports are not mistaken for good news.

#### Acceptance Criteria

1. WHEN the State is read at a Reading_Period, IF the Reading_Period minus the latest Accepted_Report period of a Series, counted in whole periods, is greater than or equal to `silencePeriods` (default 2), THEN THE Cyberstride SHALL raise one `silent` Signal of action severity for that Series.
2. THE Cyberstride SHALL set `raisedPeriod` of a `silent` Signal to the latest Accepted_Report period plus `silencePeriods` (Q12), regardless of how many periods after that value the Reading_Period falls.
3. THE Cyberstride SHALL treat a missing report as no event and SHALL detect silence only by reading the State at a Reading_Period.
4. IF a Series has no Accepted_Report at or before the Reading_Period, THEN THE Cyberstride SHALL raise zero Signals of any kind for that Series (Q13).
5. IF the Reading_Period minus the latest Accepted_Report period of a Series is less than `silencePeriods`, THEN THE Cyberstride SHALL raise no `silent` Signal for that Series.
6. WHEN the State is read at more than one Reading_Period while the same Series remains silent since the same latest Accepted_Report, THE Cyberstride SHALL present exactly one `silent` Signal for that Series, with an unchanged `raisedPeriod`.

### Requirement 19: Raise consumption shift

**User Story:** As a logistics officer, I want to be told once when demand has genuinely shifted, so that I can review stock levels.

#### Acceptance Criteria

1. WHEN an Accepted_Report changes the Series_Class of its Series from any other value to `structuralShift` (that is, `breachRun` reaches `persistK` consecutive breaches), THE Cyberstride SHALL raise exactly one `consumptionShift` Signal for that Series with `raisedPeriod` equal to that report's `period`.
2. WHILE a Series_Class remains `structuralShift` across consecutive Accepted_Reports, THE Cyberstride SHALL raise no further `consumptionShift` Signal for that Series, so that at most one `consumptionShift` Signal is raised per shift.
3. WHEN a `consumptionShift` Signal is raised, THE Cyberstride SHALL keep it active from its `raisedPeriod` until the `period` of the next Accepted_Report of that Series (Q5), and SHALL mark it inactive from that report onward.
4. WHILE a Series has fewer than `warmupReports` (default 7) non-censored Accepted_Reports before the current Report, THE Cyberstride SHALL raise no `consumptionShift` Signal for that Series (R6 criteria 1 and 2).
5. IF a report is not an Accepted_Report (invalid, duplicate, or out-of-order), THEN THE Cyberstride SHALL raise no `consumptionShift` Signal, end no active `consumptionShift` Signal, and leave the Series_Class and `breachRun` unchanged.

### Requirement 20: Detect stock-balance data-quality problems

**User Story:** As a logistics officer, I want inconsistent stock figures flagged, so that I know when a report may be wrong.

#### Acceptance Criteria

1. WHEN an Accepted_Report is accepted and a previous Accepted_Report exists in the same Series for the period immediately before, and the absolute value of (`stockOnHand` minus (previous `stockOnHand` plus `received` minus `consumed`)) is greater than `balanceTolerance`, THE Cyberstride SHALL raise one `dataQuality` Signal for that Series, identifying the report's period and the computed difference.
2. WHEN an Accepted_Report is accepted and a previous Accepted_Report exists in the same Series for the period immediately before, and the absolute value of (`stockOnHand` minus (previous `stockOnHand` plus `received` minus `consumed`)) is less than or equal to `balanceTolerance`, THE Cyberstride SHALL raise no `dataQuality` Signal for that report. A difference exactly equal to `balanceTolerance` counts as balanced.
3. WHEN an Accepted_Report is accepted and no Accepted_Report exists in the same Series for the period immediately before, THE Cyberstride SHALL skip the balance check for that report and SHALL raise no `dataQuality` Signal for that report.
4. WHILE the latest Accepted_Report in a Series at or before the Reading_Period is unbalanced under criterion 1, THE Cyberstride SHALL keep a `dataQuality` Signal active for that Series (Q14).
5. WHEN a Reading_Period is selected in which the latest Accepted_Report in a Series at or before that period is balanced or was skipped under criterion 3, THE Cyberstride SHALL show no active `dataQuality` Signal for that Series.
6. IF `stockOnHand`, `received`, `consumed`, or the previous `stockOnHand` is missing or not a finite number, THEN THE Cyberstride SHALL skip the balance check for that report, raise no `dataQuality` Signal, and leave the report's stored values unchanged.
7. THE Cyberstride SHALL set `raisedPeriod` of a `dataQuality` Signal to the `period` of the unbalanced latest Accepted_Report.

### Requirement 21: Allow no duplicate signals

**User Story:** As a logistics officer, I want one signal per problem, so that the queue is not flooded.

#### Acceptance Criteria

1. WHEN Cyberstride is evaluated for a Reading_Period, THE Cyberstride SHALL return a Signal collection that contains at most one Signal for each (facilityId, commodityId, kind) combination, and zero Signals for a combination with no detected problem.
2. WHILE a silent stretch continues across two or more Reading_Periods, THE Cyberstride SHALL return exactly one `silent` Signal for the Series, and its `raisedPeriod` SHALL equal the latest Accepted_Report period plus `silencePeriods` in every one of those evaluations (R18 criterion 2).
3. WHEN a Series has a new Accepted_Report that ends a silent stretch, THE Cyberstride SHALL return no `silent` Signal for that Series at any Reading_Period from that report's `period` until the Series is silent again.
4. WHEN a new silent stretch begins for a Series after a previous silent stretch ended, THE Cyberstride SHALL return one `silent` Signal whose `raisedPeriod` equals the new latest Accepted_Report period plus `silencePeriods`.

### Requirement 22: Order signals by urgency

**User Story:** As a logistics officer, I want the most urgent signal first, so that I act on the worst problem first.

#### Acceptance Criteria

1. WHEN the Cyberstride produces a list of Signals, THE Cyberstride SHALL order the Signals by these keys in sequence: kind rank (`stockout` = 1, `stockoutRisk` = 2, `silent` = 3, `consumptionShift` = 4, `dataQuality` = 5, lower rank first), then ascending `periodsOfStock`, then ascending `facilityId`, then ascending `commodityId`. Each later key is applied only to break ties on all earlier keys.
2. WHEN two Signals have the same kind rank and one has null `periodsOfStock`, THE Cyberstride SHALL place the Signal with null `periodsOfStock` after every Signal of that kind with numeric `periodsOfStock` (Q9).
3. WHEN two Signals have the same kind rank and both have null `periodsOfStock`, THE Cyberstride SHALL order them by `facilityId`, then `commodityId`.
4. WHEN the Cyberstride compares `facilityId` or `commodityId` values, THE Cyberstride SHALL compare them by UTF-16 code-unit order, so that the result is the same in every locale and no two distinct Signals compare as equal.
5. WHEN the Cyberstride is given the same set of Signals in any input order, THE Cyberstride SHALL return the same ordered list.
6. WHEN the latest `stockOnHand` of a Series increases while its history is unchanged, THE Cyberstride SHALL yield a Periods_Of_Stock that is greater than or equal to the previous value.

### Requirement 23: Read state as of a past period

**User Story:** As an analyst, I want to read the state as of any past period, so that the evaluation can replay history without leaking the future.

#### Acceptance Criteria

1. WHEN `signalsAt` is called with a Reading_Period that is an integer from 0 to 9,007,199,254,740,991 (`Number.MAX_SAFE_INTEGER`) inclusive, THE Cyberstride SHALL compute Signals from only those Accepted_Reports whose `period` is less than or equal to the Reading_Period.
2. WHEN `signalsAt` is called with a Reading_Period, THE Cyberstride SHALL exclude every Report whose `period` is greater than the Reading_Period from the returned Signals, and SHALL leave the stored Reports in the State unchanged.
3. FOR ALL States and Reading_Periods, THE Cyberstride SHALL return Signals from a State holding all Accepted_Reports that are equal, in content and order, to the Signals returned from a State holding only the Accepted_Reports whose `period` is less than or equal to the Reading_Period.
4. IF the Reading_Period is not an integer from 0 to 9,007,199,254,740,991 (`Number.MAX_SAFE_INTEGER`) inclusive (including negative numbers, non-integers, NaN, Infinity, null, undefined, and non-numeric values), THEN THE Cyberstride SHALL return an empty Signal list, SHALL NOT throw an exception, and SHALL leave the State unchanged.
5. IF the Reading_Period is a valid integer and no Accepted_Report has a `period` less than or equal to it, THEN THE Cyberstride SHALL return an empty Signal list without throwing an exception.

### Requirement 24: Be deterministic and pure

**User Story:** As a developer, I want the module to be pure and repeatable, so that results can be trusted and tested.

#### Acceptance Criteria

1. WHEN the Cyberstride is invoked more than once with deeply equal State, Reading_Period, and Config values, THE Cyberstride SHALL return deeply equal output on every invocation, regardless of invocation count, invocation order, or elapsed time between invocations.
2. WHEN the Cyberstride completes an invocation, THE Cyberstride SHALL leave the input State and input Report deeply equal to a snapshot taken before the invocation, and SHALL return a new State object that shares no mutable reference with the input State.
3. THE Cyberstride SHALL contain no reference to DOM APIs, React, timers (`setTimeout`, `setInterval`, `requestAnimationFrame`), `Date`, `performance`, or `Math.random` in its source files, and SHALL load and run in a non-browser test environment without a DOM.
4. FOR ALL Report sequences of 0 to 1,000 Reports, THE Cyberstride SHALL produce Signals from a State built by ingesting the sequence once that are deeply equal to the Signals from a State rebuilt by replaying only the accepted Reports in their original order (round-trip property).
5. THE Cyberstride SHALL provide a function that builds a Config from the defaults in `src/core/config.ts` and caller overrides, and that throws an error naming the field when a value is invalid: `alpha` outside greater than 0 to at most 1, `minSd` below 0, `minConsumption` not greater than 0, or `kSigma`, `persistK`, `warmupReports`, `leadTimePeriods`, `silencePeriods` or `balanceTolerance` not a finite number of 0 or more (with `persistK` an integer of at least 1), or `escalateAfterPeriods` or `ackGracePeriods` not an integer of 0 or more, so that all eleven Config fields are validated. `ingest` and `signalsAt` SHALL assume a valid Config and SHALL NOT throw.

### Requirement 25: Verify with property-based tests

**User Story:** As a developer, I want the behaviour pinned by property-based tests, so that edge cases are found by generation and not by luck.

#### Acceptance Criteria

1. THE Cyberstride test suite SHALL use `fast-check` with Vitest and import `describe`, `it`, and `expect` explicitly from Vitest in every test file, without relying on global test functions.
2. THE Cyberstride test suite SHALL include at least one property test for every function exported from `src/core`, and each property test SHALL run at least 100 generated cases.
3. THE Cyberstride test suite SHALL include at least one property test for each of the following, and each property test SHALL run at least 100 generated cases:
   - a stable series with ample stock never raises an action Signal
   - a flat series with a tiny change never breaches
   - a single breach never becomes `structuralShift`, and a run of `persistK` consecutive breaches always does
   - a report with `stockOnHand` 0 never changes the Baseline
   - a delivery alone never causes a Breach
   - more stock never lowers Periods_Of_Stock
   - `silent` appears exactly once per silent stretch
   - `dataQuality` is raised exactly when consecutive-period reports are unbalanced beyond `balanceTolerance`
   - Signals contain no duplicate keys and are sorted by the Urgency_Order
   - invalid, duplicate, and out-of-order Reports are ignored without throwing
   - the same State read twice gives the same output, and ingesting never mutates its input
   - reading a past period uses only Reports at or before that period
4. THE Cyberstride test suite SHALL assert invariants and directions (for example, greater than, less than, equal to, or presence and absence), and SHALL NOT assert exact numeric values that depend on tuning constants.
5. WHEN a property test fails and `fast-check` shrinks to a counterexample, THE developer SHALL report the shrunk counterexample and the seed, and SHALL NOT narrow the property's generators or assertions to make the test pass.
6. WHEN a developer runs the Vitest suite in single-run mode, THE Cyberstride test suite SHALL complete all property tests in no more than 60 seconds and SHALL exit with a non-zero status if any property test fails.

## Decisions

The user accepted every recommended answer below. The requirements above follow them.

1. **Baseline start.** How is the Baseline seeded? Recommended: mean equals the first non-censored `consumed`, variance 0, and `minSd` covers the early gap (R4).
2. **EWMA formula.** Which exponentially weighted variance? Recommended: with `diff = x - mean`, `mean += alpha * diff` and `variance = (1 - alpha) * (variance + alpha * diff * diff)` (R4).
3. **Warm-up scope.** What does warm-up suppress, and what counts toward it? Recommended: it suppresses only Breach classification and `consumptionShift`. Stock, silence, and data-quality signals still run. Only non-censored Accepted_Reports count toward `warmupReports` (R6, R9).
4. **Order of test and update.** Is the Breach test run against the baseline before or after updating with the current report? Recommended: before, and a Breach never updates the baseline (R7, R12).
5. **Shift reset and signal lifetime.** After confirmation, the baseline resets, so `breachRun` would drop to 0 and the signal could vanish immediately. Recommended: reset the mean to the run mean, variance to 0, `breachRun` to 0, and keep `consumptionShift` active until the next Accepted_Report of that Series. The alternative is a new config value for how long it stays active, which needs your approval as a config change (R13, R19).
6. **Censored report inside a breach run.** Recommended: the run is neither extended nor reset (R9).
7. **Consecutive meaning.** Recommended: consecutive Accepted_Reports, so a reporting gap does not reset a run (R10). The alternative is consecutive periods.
8. **Forecast with no baseline.** Recommended: use `minConsumption` when a Series has only censored reports (R14).
9. **`periodsOfStock` per kind.** Recommended: numeric for `stockout`, `stockoutRisk`, and `consumptionShift`, null for `silent` and `dataQuality`, and nulls sort last within a kind (R16, R22).
10. **Stockout and stockout risk together.** At stock 0 both conditions hold. Recommended: raise only `stockout` (R17).
11. **Stock signals during silence.** Recommended: a silent series still gets `stockout` and `stockoutRisk` from its last known stock, so the picture is not hidden (R17).
12. **`raisedPeriod` meaning.** Recommended: the period at which the condition first became true in its current unbroken stretch. For `silent` that is last report period plus `silencePeriods` (R18). Applies to all kinds: stockout uses the first report of the current unbroken run of zero stock, stockoutRisk uses the first report of the current unbroken run in which Periods_Of_Stock, obtained by replaying the filter over the Accepted_Reports up to and including that report (not by scanning `stockOnHand` alone), is below `leadTimePeriods`, dataQuality uses the unbalanced report, consumptionShift uses the confirming report.
13. **Series that never reported.** Recommended: undetectable, since the module does not know the series exists (R18). A facility roster would be a separate feature.
14. **`dataQuality` lifetime.** Recommended: active while the latest Accepted_Report is unbalanced, and cleared by the next balanced or gap-skipped report (R20).
15. **Non-integer quantities.** `stockOnHand`, `consumed`, and `received` are only required to be finite and non-negative. Recommended: allow fractions, since units may be doses or partial packs (R1).
16. **Empty identifiers.** The spec is silent. Recommended: reject empty `facilityId` or `commodityId` as invalid (R1).
17. **Public API shape.** Recommended: the design decides the exact names, and requirements fix only behaviour: an `ingest(state, report, config?)` returning a new State and `signalsAt(state, period, config?)` returning an ordered list.
