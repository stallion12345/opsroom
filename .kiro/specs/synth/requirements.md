# Requirements Document

## Introduction

Synth is the seeded synthetic data generator and the evaluation harness in `src/synth` of Opsroom. The generator produces reports for a grid of facilities, commodities and periods whose sizes come from the Synth_Config (defaults: 12 facilities, 4 illustrative commodities and 90 periods), with consumption noise, periodic resupply, and injected faults that carry ground-truth labels. The evaluation harness feeds those reports to Cyberstride and to a naive baseline dashboard, then compares them on signals per period, recall of injected stockouts signalled before the stockout, and false action signals on clean series. Thresholds are tuned on seeds 1 to 20 and results are reported only on held-out seeds 101 to 120.

All data is synthetic. A period may be labelled a day in the demo, but real reporting is usually slower than one report per day, and the write-up and README must say so. Synth consumes `ingest(state, report, config?)`, `signalsAt(state, period, config?)`, `buildConfig` and the Config of the sibling spec Cyberstride (`.kiro/specs/cyberstride`) and does not modify `src/core`. Sources: `docs/opsroom-spec.md` sections 9, 10 and 13, the amendments in `docs/opsroom-build-plan.md` section 2, and `steering/opsroom-kiro-steering.md`.

Requirement N is referred to as RN in this document, in the tasks, and in the tests.

Out of scope: escalation, the interface, the what-if projection, real or third-party data, and changes to `src/core`.

The Decisions section lists the choices made where the sources were ambiguous. The user accepted every recommended answer, including the design-review resolutions (tuning grid size, fault timing from `defaultConfig`, the `safetyPeriods` bound, explicit Seed lists, validator scope and the evaluation results document), recorded in decisions 13 and 19 to 23. A reference such as (Q3) in a requirement points to decision 3 in the Decisions section.

## Glossary

- **Synth**: The module in `src/synth` that contains the Generator and the Harness.
- **Generator**: The part of Synth that produces a Dataset from a Seed.
- **Harness**: The part of Synth that evaluates Cyberstride and the Naive_Dashboard on Datasets.
- **Cyberstride**: The module in `src/core` that provides `ingest`, `signalsAt`, `buildConfig` and the Config.
- **Seed**: An integer from 0 to 4,294,967,295 that determines a Dataset completely.
- **Seeded_Random**: The pseudo-random number sequence derived from a Seed, with no use of `Math.random`.
- **Dataset**: The Reports, Fault_Labels and series roster produced for one Seed.
- **Report**: A `ReportEvent` as defined in `docs/opsroom-spec.md` section 5.
- **Series**: One (facilityId, commodityId) pair of a Dataset.
- **Last_Period**: The last period number of a Dataset, equal to `periodCount` minus 1.
- **Series_Count**: The number of Series of a Dataset, equal to `facilityCount` × `commodityCount`.
- **Fault**: An injected condition of kind `demandSurge`, `delayedResupply`, `silentFacility` or `oneOffSpike`.
- **Fault_Label**: A ground-truth record of one Fault with its kind, the affected Series, the first affected period, and the last affected period.
- **Stockout_Label**: The Fault_Label of a `delayedResupply` Fault, whose `stockoutPeriod` is the first period in which the Series has `stockOnHand` equal to 0.
- **Clean_Series**: A Series that has no Fault_Label of any kind.
- **Spike_Series**: A Series that has a `oneOffSpike` Fault_Label.
- **Naive_Dashboard**: The baseline that flags a Series when its latest `stockOnHand` is below `naiveStockLevel` or its latest `consumed` is above `naiveConsumptionLimit`.
- **Reading_Period**: A period p at which the State is read, using only Reports at or before p.
- **Action_Signal**: A Cyberstride Signal whose Tier is `action`.
- **Tuning_Seeds**: The Seeds 1 to 20 inclusive.
- **Held_Out_Seeds**: The Seeds 101 to 120 inclusive.
- **Synth_Config**: The tunable values in `src/synth/config.ts`, including `facilityCount`, `commodityCount`, `periodCount`, the fault counts `surgeCount`, `delayCount`, `silentCount` and `spikeCount`, `resupplyIntervalPeriods`, `safetyPeriods`, `surgeFactor`, `spikeFactor`, `naiveStockLevel`, `naiveConsumptionLimit`, `maxFalseActionRate`, `tuningCandidateCount` and the opening stock of each Series.
- **Config_Validator**: The single function in Synth that validates a Synth_Config (R2.7).

## Requirements

### Requirement 1: Generate data from a seed

**User Story:** As a developer, I want the same seed to give identical data, so that every result can be reproduced.

#### Acceptance Criteria

1. WHEN the Generator is called twice with the same Seed and the same Synth_Config, THE Generator SHALL return two Datasets that are deeply equal, including the order of Reports.
2. WHEN the Generator is called with any two different Seeds from the set of integers 1 to 20 and 101 to 120, THE Generator SHALL return two Datasets whose Reports arrays are not deeply equal.
3. THE Generator SHALL obtain all randomness from the Seeded_Random and SHALL contain zero references to `Math.random`, `Date` or `performance` in its source code (Q1).
4. IF the Seed is not an integer from 0 to 4,294,967,295 inclusive (including NaN, Infinity, negative values, non-integer numbers, and non-number types), THEN THE Generator SHALL reject the call with an error whose message contains the invalid Seed value, and THE Generator SHALL return no Dataset.
5. WHEN the Generator completes a call, whether it succeeds or rejects, THE Generator SHALL leave the Synth_Config and every input object deeply equal to a snapshot taken before the call.
6. WHEN the Generator is called with the Seed 0 or the Seed 4,294,967,295 and a valid Synth_Config, THE Generator SHALL return a Dataset without error.
7. THE Generator SHALL take `warmupReports`, `persistK` and `leadTimePeriods` from Cyberstride's `defaultConfig` and SHALL NOT take them from any tuning candidate, so that a Seed and a Synth_Config always give the same Dataset (R1.1) (Q19).

### Requirement 2: Generate the facility, commodity and period grid

**User Story:** As a developer, I want a configurable grid of series, so that results are comparable across seeds.

#### Acceptance Criteria

1. THE Generator SHALL take `facilityCount`, `commodityCount` and `periodCount` from the Synth_Config, with the defaults 12, 4 and 90, SHALL number periods from 0 to Last_Period, and SHALL derive the number of Series as Series_Count, with one Series per facility and commodity pair.
2. THE Generator SHALL give every facility and every commodity an identifier of 1 to 64 characters, made only of letters, digits, hyphens and underscores, that is unique within its own roster and that Cyberstride accepts as valid.
3. WHERE the Synth_Config sets a facility count, commodity count or period count, THE Generator SHALL use those values instead of the defaults and produce Series_Count Series.
4. IF the Synth_Config sets a facility count outside 1 to 500, a commodity count outside 1 to 50, a period count outside 1 to 1,000, or any of these three counts to a non-integer value, THEN THE Generator SHALL reject the configuration under the shared validation rule of criterion 7 and SHALL produce no roster or Series.
5. WHEN the Generator is run twice with the same seed and the same Synth_Config, THE Generator SHALL produce identical rosters, identifiers and period numbering in both runs.
6. THE Generator SHALL label every commodity as an illustrative placeholder that does not represent a clinical recommendation, and SHALL include this label in the roster output for each commodity.
7. THE Synth SHALL validate the Synth_Config with the single Config_Validator, applied identically by the Generator, the Naive_Dashboard, the evaluation, tuning and report functions, and IF any field is missing or invalid, THEN THE Synth SHALL reject the call with an error that names the field and SHALL produce no result. The valid ranges SHALL be:
   - `facilityCount` an integer from 1 to 500, `commodityCount` an integer from 1 to 50, and `periodCount` an integer from 1 to 1,000
   - `surgeCount`, `delayCount`, `silentCount` and `spikeCount` each a non-negative integer
   - `resupplyIntervalPeriods` a positive integer
   - `safetyPeriods` a finite number greater than or equal to 0 and greater than or equal to `defaultConfig.leadTimePeriods`, and IF `safetyPeriods` is less than `defaultConfig.leadTimePeriods`, THEN THE Config_Validator SHALL reject the Synth_Config with an error that names `safetyPeriods` (Q20)
   - `surgeFactor` and `spikeFactor` each a finite number greater than 1
   - `naiveStockLevel` and `naiveConsumptionLimit` each a finite number
   - `maxFalseActionRate` a number from 0 to 1 inclusive
   - `tuningCandidateCount` a positive integer, with the default 12 (R14.8)
   - the opening stock of each Series an integer from 0 to 999,999,999 inclusive

   The Config_Validator SHALL validate Synth_Config fields only. Cyberstride Config overrides built from tuning candidates SHALL be validated only by `buildConfig` (Q22).

### Requirement 3: Generate valid, balanced reports

**User Story:** As a developer, I want generated reports to be valid and consistent, so that a signal on clean data is a real finding.

#### Acceptance Criteria

1. THE Generator SHALL produce every Report with an integer `period`, a `facilityId` and `commodityId` each containing 1 to 64 characters, and integer `stockOnHand`, `consumed` and `received` values in the range 0 to 999,999,999 inclusive (Q2).
2. THE Generator SHALL produce Reports in non-decreasing order of `period`, with at most one Report per Series per period.
3. THE Generator SHALL set `stockOnHand` of each Report to the previous `stockOnHand` plus `received` minus `consumed`, so that the absolute balance difference is 0 for every pair of Reports in consecutive periods of the same Series (Q3).
4. THE Generator SHALL set `consumed` of each Report to no more than the previous `stockOnHand` plus `received`, so that `stockOnHand` is greater than or equal to 0 for every Report.
5. WHEN a Series has no earlier Report, THE Generator SHALL take the previous `stockOnHand` from the configured opening stock of that Series.
6. IF the configured opening stock of a Series is not an integer in the range 0 to 999,999,999, THEN THE Generator SHALL reject the configuration under the shared validation rule of R2.7 with an error identifying the Series and the invalid opening stock, and SHALL produce no Reports for that Series.
7. IF a generated `stockOnHand`, `consumed` or `received` value would exceed 999,999,999, THEN THE Generator SHALL cap `received` so that `stockOnHand` does not exceed 999,999,999 and the balance difference remains 0.
8. THE Generator SHALL NOT inject a data-quality fault, and THE Harness SHALL NOT measure `dataQuality` (Q3).

### Requirement 4: Generate noisy consumption and periodic resupply

**User Story:** As an analyst, I want realistic variation in demand and regular deliveries, so that the filter is tested on something other than a flat line.

#### Acceptance Criteria

1. THE Generator SHALL draw `consumed` for each Series and period from a non-negative integer distribution around a per-Series base rate, so that, WHERE `periodCount` is at least 2, the sample standard deviation of `consumed` in a Clean_Series is greater than 0 over periods 0 to Last_Period (Q2).
2. THE Generator SHALL apply the periodic resupply schedule to every Series as the baseline, delivering `received` greater than 0 in every period from 0 to Last_Period whose index is a positive multiple of `resupplyIntervalPeriods`, and `received` equal to 0 in all other periods (Q4). The only overrides of this schedule SHALL be the `delayedResupply` Fault (R6) and the `silentFacility` Fault (R7). The `demandSurge` Fault (R5) and the `oneOffSpike` Fault (R8) SHALL NOT change delivery timing.
3. THE Generator SHALL size each delivery so that `stockOnHand` immediately after delivery is greater than or equal to the forecast demand until the next delivery plus `safetyPeriods` multiplied by the Series base rate, where forecast demand equals the base rate multiplied by `resupplyIntervalPeriods` (Q4).
4. WHILE a Series is a Clean_Series or a Spike_Series, THE Generator SHALL keep `stockOnHand` greater than 0 in every period, so that no unlabelled stockout appears in the Dataset (Q5).
5. IF a drawn `consumed` value would reduce `stockOnHand` of a Clean_Series or Spike_Series to 0 or below, THEN THE Generator SHALL cap `consumed` for that period at `stockOnHand` minus 1 and SHALL keep `consumed` greater than or equal to 0.
6. WHEN the Generator is run twice with the same seed and configuration, THE Generator SHALL produce identical `consumed` and `received` values for every Series and period.

### Requirement 5: Inject a demand surge

**User Story:** As an analyst, I want a lasting rise in demand with a label, so that structural shift detection can be checked.

#### Acceptance Criteria

1. WHEN a Dataset is generated, THE Generator SHALL inject exactly `surgeCount` `demandSurge` Faults, each on a distinct Series that carries no other Fault (Q6).
2. THE Generator SHALL multiply the base rate of a `demandSurge` Series by `surgeFactor` in every period from the first affected period through Last_Period, and SHALL leave the base rate unchanged in every period before the first affected period.
3. WHEN a `demandSurge` is injected, THE Generator SHALL record one Fault_Label for that Series with the first affected period and the last affected period equal to Last_Period.
4. THE Generator SHALL choose the first affected period `p` of a `demandSurge` so that `warmupReports` <= `p` <= Last_Period - `persistK` + 1, using the `warmupReports` and `persistK` values of Cyberstride's `defaultConfig` (R1.7). This guarantees at least `warmupReports` unaffected-or-warm-up periods before the surge and at least `persistK` affected periods (Q7).
5. WHILE a `demandSurge` is in effect, THE Generator SHALL keep `stockOnHand` greater than 0 in every period 0 to Last_Period of that Series, sizing stock for the surged demand, so that the Fault does not also create a Stockout_Label (Q5).
6. WHEN a `demandSurge` is injected, THE Generator SHALL keep the delivery periods of that Series equal to the periodic schedule of R4.2.

### Requirement 6: Inject a delayed resupply leading to a stockout

**User Story:** As an analyst, I want a delivery that arrives late and causes a stockout, so that early warning can be measured.

#### Acceptance Criteria

1. WHEN a Dataset is generated, THE Generator SHALL inject exactly `delayCount` `delayedResupply` Faults, each on a distinct Series (Q6).
2. WHEN a `delayedResupply` Fault is injected, THE Generator SHALL set `received` to 0 for the Series of that Fault in every period from the first affected period through the `stockoutPeriod` inclusive, overriding the periodic schedule of R4.2 in those periods.
3. WHEN a `delayedResupply` Fault is injected, THE Generator SHALL deliver the postponed resupply (`received` greater than 0) in the period `stockoutPeriod` + 1, and that period SHALL be the last affected period. After that period, THE Generator SHALL resume the periodic schedule of R4.2 at the next positive multiple of `resupplyIntervalPeriods` greater than `stockoutPeriod` + 1, and SHALL leave deliveries before the first affected period on the periodic schedule.
4. WHEN a `delayedResupply` Fault is injected, THE Generator SHALL choose the first affected period so that the Series first reaches `stockOnHand` equal to 0 at a `stockoutPeriod` that is greater than or equal to `leadTimePeriods` + `warmupReports` periods after period 0, using the values of Cyberstride's `defaultConfig` (R1.7), and less than or equal to Last_Period - 1, so that the postponed delivery falls in a period no later than Last_Period (Q7).
5. WHEN a `delayedResupply` Fault is injected, THE Generator SHALL record in the Fault_Label the first affected period, the last affected period and the `stockoutPeriod`, where `stockoutPeriod` is the lowest-numbered period of that Series with `stockOnHand` equal to 0.
6. WHEN a `delayedResupply` Fault is injected, THE Generator SHALL produce, for the Series, a Report with `stockOnHand` greater than 0 in each of the `warmupReports` periods immediately before `stockoutPeriod`, with at least one such Report in the period `stockoutPeriod` - 1.
7. IF `delayCount` Series cannot each be given a first affected period satisfying criterion 4, THEN THE Generator SHALL reject the configuration with an error indicating that the `delayedResupply` constraints are infeasible, and SHALL NOT produce a Dataset.

### Requirement 7: Inject a silent facility

**User Story:** As an analyst, I want a facility that stops reporting, so that silence detection can be checked.

#### Acceptance Criteria

1. WHEN a Dataset is generated, THE Generator SHALL inject exactly `silentCount` `silentFacility` Faults, each on a distinct facility, covering all `commodityCount` Series of that facility (Q6).
2. WHEN a `silentFacility` Fault is injected, THE Generator SHALL omit every Report of each Series of the silent facility for every period from the first affected period through Last_Period inclusive, and SHALL leave every Report of that facility before the first affected period unchanged. This omission overrides the periodic schedule of R4.2 from the first affected period.
3. WHEN a `silentFacility` Fault is injected, THE Generator SHALL choose a first affected period between `warmupReports` (from Cyberstride's `defaultConfig`, R1.7) and Last_Period inclusive, so that at least `warmupReports` Reports of each affected Series precede it.
4. WHEN a `silentFacility` Fault is injected, THE Generator SHALL record exactly one Fault_Label per affected Series, each with the fault type `silentFacility`, the facility and Series identifiers, the first affected period, and the last affected period Last_Period.
5. IF `silentCount` exceeds `facilityCount`, THEN THE Generator SHALL reject the generation request with an error indicating that too many silent facilities were requested, and SHALL NOT produce a partial Dataset.
6. IF the facility chosen for a `silentFacility` Fault already has a Fault from another fault type on any of its Series, THEN THE Generator SHALL choose a different facility, so that no Series carries more than one Fault_Label.

### Requirement 8: Inject a one-off spike

**User Story:** As an analyst, I want a single high-consumption period that must not raise an alert, so that false alarms can be measured.

#### Acceptance Criteria

1. WHEN a Dataset is generated, THE Generator SHALL inject exactly `spikeCount` `oneOffSpike` Faults, each on a distinct Series (Q6), where `spikeCount` is an integer from 0 to Series_Count.
2. WHEN a `oneOffSpike` Fault is injected, THE Generator SHALL multiply `consumed` of the Spike_Series by `spikeFactor` in exactly one period, and SHALL leave `consumed` in every other period of that Series unchanged from its pre-injection value.
3. WHEN a `oneOffSpike` Fault is injected, THE Generator SHALL record a Fault_Label whose first affected period and last affected period are the same period, and that period SHALL be the spike period.
4. WHEN the Generator chooses the spike period, THE Generator SHALL choose a period with an index from `warmupReports` (from Cyberstride's `defaultConfig`, R1.7) to Last_Period inclusive, so that at least `warmupReports` Reports of that Series precede it.
5. THE Generator SHALL keep `stockOnHand` greater than 0 in every period of a Spike_Series, and SHALL keep `stockOnHand` in the spike period greater than or equal to the spiked `consumed` value, so that the stock covers the spike (Q5).
6. IF `periodCount` is less than `warmupReports` + 1, THEN THE Generator SHALL NOT select any Series as a Spike_Series.
7. IF `spikeCount` exceeds the number of Series eligible under criterion 6, THEN THE Generator SHALL reject the configuration with an error indicating that `spikeCount` is too large, and SHALL NOT produce a Dataset.
8. WHEN a `oneOffSpike` Fault is injected, THE Generator SHALL keep the delivery periods of that Series equal to the periodic schedule of R4.2.

### Requirement 9: Keep fault labels consistent with the data

**User Story:** As an analyst, I want every label to match the data, so that metrics measure the filter and not label errors.

#### Acceptance Criteria

1. THE Generator SHALL assign at most one Fault to each Series, so that Fault_Labels of different kinds never overlap on one Series (Q6).
2. THE Generator SHALL produce a Dataset in which every Series that has no Fault_Label is a Clean_Series, and the Dataset SHALL contain exactly `facilityCount` × `commodityCount` - (`surgeCount` + `delayCount` + `spikeCount` + `commodityCount` × `silentCount`) Clean_Series, which is 37 under the default Synth_Config.
3. FOR ALL Datasets, every Stockout_Label SHALL have a Report with `stockOnHand` equal to 0 at its `stockoutPeriod`, and no Report of the same Series with `stockOnHand` equal to 0 in an earlier period.
4. FOR ALL Datasets, every Report with `stockOnHand` equal to 0 SHALL belong to a Series that has a Stockout_Label.
5. FOR ALL Datasets, no Series with a `silentFacility` Fault_Label SHALL have a Report in any period within the label's affected range, where the affected range is the inclusive period range recorded in that label.
6. FOR ALL Datasets, the Reports of a Series with a `demandSurge` label SHALL have a mean `consumed` over the affected range that is strictly greater than the mean `consumed` over all Reports before the first affected period.
7. THE Generator SHALL return the Fault_Labels in a stable order sorted ascending by kind, then `facilityId`, then `commodityId`, and two calls with the same seed SHALL return identical orderings.
8. IF the number of required Series, equal to `surgeCount` + `delayCount` + `spikeCount` + `commodityCount` × `silentCount`, exceeds Series_Count, THEN THE Generator SHALL reject the request with an error indicating the counts exceed the available Series, and SHALL return no Dataset.

### Requirement 10: Provide the naive baseline dashboard

**User Story:** As an analyst, I want a simple fixed-threshold dashboard as a comparison, so that Opsroom is measured against what a basic tool would show.

#### Acceptance Criteria

1. WHEN the Naive_Dashboard is read at a Reading_Period, THE Naive_Dashboard SHALL flag each Series whose latest Report at or before that period has `stockOnHand` strictly below `naiveStockLevel`, and each Series whose latest such Report has `consumed` strictly above `naiveConsumptionLimit`.
2. THE Naive_Dashboard SHALL use only Reports at or before the Reading_Period.
3. WHEN a Series meets both the `stockOnHand` condition and the `consumed` condition in the same Reading_Period, THE Naive_Dashboard SHALL return exactly one flag for that Series, and that flag SHALL identify each condition met.
4. THE Naive_Dashboard SHALL read `naiveStockLevel` and `naiveConsumptionLimit` from the Synth_Config and SHALL define no numeric threshold literal elsewhere (Q8).
5. IF a Series has no Report at or before the Reading_Period, THEN THE Naive_Dashboard SHALL not flag that Series and SHALL not report an error.
6. IF `naiveStockLevel` or `naiveConsumptionLimit` is missing from the Synth_Config or is not a finite number, THEN THE Naive_Dashboard SHALL reject the call under the shared validation rule of R2.7 with an error that names the invalid field, and SHALL produce no result.
7. WHEN a Series' latest Report at or before the Reading_Period has `stockOnHand` equal to `naiveStockLevel` and `consumed` equal to `naiveConsumptionLimit`, THE Naive_Dashboard SHALL not flag that Series.

### Requirement 11: Measure signals per period

**User Story:** As a logistics officer, I want to know how much noise each tool produces, so that quiet is measurable.

#### Acceptance Criteria

1. WHEN the Harness evaluates a Dataset, THE Harness SHALL read the State of Cyberstride at each of the `periodCount` Reading_Periods numbered 0 to Last_Period inclusive, after ingesting all Reports up to and including that period (Q9) and before ingesting any Report from a later period.
2. WHEN the Harness has read the State of Cyberstride at all `periodCount` Reading_Periods, THE Harness SHALL compute the Cyberstride signals per period as the sum over the Reading_Periods of the number of Signals returned by `signalsAt`, divided by `periodCount`, and SHALL report two separate values: one counting only Action_Signals and one counting all Signals.
3. WHEN the Harness has evaluated all `periodCount` Reading_Periods, THE Harness SHALL compute the Naive_Dashboard signals per period as the sum over the Reading_Periods of the number of flagged Series, divided by `periodCount`.
4. IF `signalsAt` returns no Signals for a Reading_Period, THEN THE Harness SHALL count 0 Signals for that Reading_Period and include it in the `periodCount`-period mean.
5. FOR ALL Datasets, THE Harness SHALL return signals per period values that are finite and greater than or equal to 0.
6. WHEN the Harness evaluates several Seeds, THE Harness SHALL report signals per period, for each tool and each value of criteria 2 and 3, as the mean over the evaluated Seeds of the per-Seed values.

### Requirement 12: Measure recall of injected stockouts

**User Story:** As a logistics officer, I want to know how many stockouts were warned about before they happened, so that early warning is measurable.

#### Acceptance Criteria

1. WHEN the Harness evaluates a Stockout_Label for Cyberstride, THE Harness SHALL count the Stockout_Label as signalled early IF, at one or more Reading_Periods p where p is an integer, p ≥ 0 and p < `stockoutPeriod`, `signalsAt` returns at least one `stockoutRisk` Signal for the Series of that Stockout_Label (Q10).
2. WHEN the Harness evaluates a Stockout_Label for the Naive_Dashboard, THE Harness SHALL count the Stockout_Label as signalled early IF, at one or more Reading_Periods p where p is an integer, p ≥ 0 and p < `stockoutPeriod`, the Naive_Dashboard flags the Series of that Stockout_Label for low stock (Q10).
3. IF a Signal or low-stock flag occurs at a Reading_Period p ≥ `stockoutPeriod`, THEN THE Harness SHALL NOT count it toward early signalling, and SHALL count the Stockout_Label as not signalled early if no qualifying Signal or flag exists at any p < `stockoutPeriod`.
4. WHEN all evaluated Seeds have completed, THE Harness SHALL compute recall separately for Cyberstride and for the Naive_Dashboard as the total number of Stockout_Labels signalled early divided by the total number of Stockout_Labels, both totals summed across all evaluated Seeds (not an average of per-Seed ratios).
5. IF the number of Stockout_Labels over the evaluated Seeds is 0, THEN THE Harness SHALL report recall as null for both Cyberstride and the Naive_Dashboard and SHALL NOT perform the division.
6. FOR ALL evaluations, THE Harness SHALL report recall as null or as a number from 0 to 1 inclusive.
7. WHEN recall is reported and at least one Stockout_Label was signalled early, THE Harness SHALL also report, for each of Cyberstride and the Naive_Dashboard, the mean lead time in Reading_Periods, calculated as the mean over the Stockout_Labels signalled early of (`stockoutPeriod` minus the lowest Reading_Period p < `stockoutPeriod` at which an early signal occurred) (Q11).
8. IF no Stockout_Label was signalled early for a system, THEN THE Harness SHALL report the mean lead time for that system as null.

### Requirement 13: Measure false action signals on clean series

**User Story:** As a logistics officer, I want to know how often a healthy series raises an action signal, so that false alarms are measurable.

#### Acceptance Criteria

1. WHEN `signalsAt` returns an Action_Signal at any Reading_Period (Q12) for a Series that is a Clean_Series or a Spike_Series, THE Harness SHALL count that Series as having a false action signal, counting each Series at most once toward the false action rate numerator.
2. WHEN the Harness completes evaluation of all Seeds, THE Harness SHALL report the false action rate as the number of Clean_Series and Spike_Series that have at least one false action signal divided by the number of Clean_Series and Spike_Series, aggregated over all evaluated Seeds, as a decimal value from 0 to 1 inclusive.
3. WHEN the Harness evaluates a Clean_Series or a Spike_Series with the Naive_Dashboard, THE Harness SHALL count a Naive_Dashboard flag at any Reading_Period as an Action_Signal and SHALL compute and report the false action rate for the Naive_Dashboard using the same definition and format as criterion 2.
4. WHEN the Harness completes evaluation of all Seeds, THE Harness SHALL report, for each tool and for each Reading_Period, the mean over the evaluated Seeds of the count of false action signals raised at that Reading_Period across that Seed's Clean_Series and Spike_Series (the total across Seeds divided by the number of evaluated Seeds), as a finite non-negative number.
5. IF the number of Clean_Series and Spike_Series over the evaluated Seeds is 0, THEN THE Harness SHALL report the false action rate as null for each tool and SHALL report a per-period mean false action signal count of 0 for every Reading_Period.
6. WHEN `signalsAt` returns a `consumptionShift` Signal at any Reading_Period for a Spike_Series, THE Harness SHALL count that Spike_Series once as a false alert and SHALL report the total number of such Spike_Series as a non-negative integer, separately from the false action rate and the per-period means in criterion 4.

### Requirement 14: Tune on tuning seeds only

**User Story:** As an analyst, I want thresholds tuned only on separate seeds, so that reported numbers are honest.

#### Acceptance Criteria

1. WHEN the Harness tunes thresholds, THE Harness SHALL evaluate every candidate value only on the Tuning_Seeds 1 to 20 inclusive (Q13) and SHALL NOT evaluate any candidate on a Seed outside 1 to 20.
2. IF the tuning function receives a Seed outside the Tuning_Seeds, THEN THE Harness SHALL reject the call with an error that names the offending Seed, SHALL evaluate no candidates, and SHALL leave the Synth_Config and any previously returned result object unchanged.
3. WHEN the tuning function selects a candidate, THE Harness SHALL select the candidate that maximises recall of Stockout_Labels among the candidates whose false action rate on Clean_Series and on Spike_Series is no greater than `maxFalseActionRate`, and SHALL break ties by the lower signals per period (Q13).
4. IF no candidate has a false action rate on Clean_Series and Spike_Series no greater than `maxFalseActionRate`, THEN THE Harness SHALL return a result that selects no candidate and indicates that no candidate satisfied `maxFalseActionRate`, and SHALL NOT throw.
5. WHEN the tuning function is called twice with the same candidate set and the same Tuning_Seeds, THE Harness SHALL return deeply equal results.
6. WHEN the Harness tunes thresholds for the Naive_Dashboard and for Cyberstride, THE Harness SHALL apply the same tuning procedure, the same Tuning_Seeds 1 to 20, and the same number of candidates to both (Q8).
7. THE Harness SHALL leave the contents of `src/core/config.ts` byte-for-byte unchanged, SHALL write tuned values only to the Synth_Config or to a result object, and SHALL leave adoption of tuned values in `src/core/config.ts` to the user (Q14).
8. THE Harness SHALL search a candidate grid whose size is the Synth_Config value `tuningCandidateCount` (default 12), and SHALL apply the same `tuningCandidateCount` to Cyberstride and to the Naive_Dashboard (R14.6) (Q13).
9. THE tuning search and the held-out report SHALL run from a standalone evaluation script outside `src/synth`, and THE Synth test suite SHALL NOT run the tuning search or the held-out report (Q13, Q23).
10. THE tuning function SHALL take an explicit list of Seeds and SHALL validate each Seed in the list against the Tuning_Seeds 1 to 20 (R14.2) (Q21).

### Requirement 15: Report on held-out seeds only

**User Story:** As an analyst, I want reported numbers computed only on seeds the tuning never saw, so that the results are not inflated.

#### Acceptance Criteria

1. WHEN the Harness produces a report, THE Harness SHALL evaluate only the Held_Out_Seeds 101 to 120 inclusive (20 Seeds), using tuned values that were fixed before the evaluation started and that remain unchanged during it.
2. IF the report function receives a Seed that is not an integer from 101 to 120 inclusive, THEN THE Harness SHALL reject the call with an error that names the offending Seed, SHALL produce no report, and SHALL leave previously stored tuned values and results unchanged.
3. WHEN the Harness produces a report, THE Harness SHALL include the Seeds used, the tuned values used, signals per period (the mean over the Seeds per R11.6), recall, mean lead time, false action rate and the per-period mean false action signal counts (R13.4), each reported separately for Cyberstride and for the Naive_Dashboard (Q15).
4. WHEN the Harness produces a report, THE Harness SHALL report every number as computed, including results that favour the Naive_Dashboard, without omitting or adjusting any value, and SHALL attach a statement that all data is synthetic and that real reporting is usually slower than one report per period (Q16).
5. WHEN the report function is called twice with the same tuned values and the same Seeds, THE Harness SHALL return results that are deeply equal, including every reported number and the attached statement.
6. IF the tuned values are missing or have not been fixed before the evaluation, THEN THE Harness SHALL reject the call with an error indicating that tuned values are required and SHALL produce no report.
7. THE report function SHALL take an explicit list of Seeds and SHALL validate each Seed in the list against the Held_Out_Seeds 101 to 120 (R15.2) (Q21).

### Requirement 16: Use Cyberstride without changing it

**User Story:** As a developer, I want Synth to depend on the Cyberstride interface only, so that the two specs stay independent.

#### Acceptance Criteria

1. THE Synth SHALL obtain State and Signals only through `emptyState`, `ingest`, `signalsAt`, `buildConfig`, `validateConfig`, the `Config`, `ReportEvent` and `Signal` types, and `defaultConfig`, all exported from `src/core`, and SHALL contain no import from `src/core` of any other module or symbol (Q13).
2. THE Synth SHALL leave every file under `src/core` unmodified, such that a file-by-file comparison of `src/core` before and after Synth is added shows 0 added, changed or deleted files.
3. WHEN the Harness ingests Reports, THE Harness SHALL pass each Report to `ingest` exactly once, in the order produced by the Generator, and SHALL treat every Generator Report as accepted.
4. IF Cyberstride rejects or ignores a Generator Report, THEN THE Harness SHALL stop ingesting further Reports, SHALL raise an error that identifies the Report and indicates the Generator produced an invalid Report, and SHALL retain the State as it was before that Report.
5. THE Synth SHALL contain no reference to DOM APIs, React, timers, `Date`, `performance` or `Math.random`, and SHALL pass its full test suite in a non-browser test environment with no DOM globals defined.
6. WHEN the Harness evaluates a candidate set of Cyberstride values, THE Harness SHALL build the override Config with `buildConfig` and SHALL pass it as the optional Config argument of `ingest` and `signalsAt` (Q13).

### Requirement 17: Verify with property-based tests

**User Story:** As a developer, I want the behaviour pinned by property-based tests, so that edge cases are found by generation.

#### Acceptance Criteria

1. THE Synth test suite SHALL use `fast-check` with Vitest and import `describe`, `it` and `expect` explicitly from Vitest in every test file.
2. THE Synth test suite SHALL include at least one property test for every function exported from `src/synth`, and each property test SHALL run at least 100 generated cases, or at least 20 generated cases for a property that evaluates a complete Dataset through Cyberstride (Q17).
3. THE Synth test suite SHALL include at least one property test for each of the following:
   - the same Seed gives deeply equal Datasets, and different Seeds give different Reports
   - every generated Report is valid and every consecutive-period pair is balanced
   - Fault_Labels are consistent with the Reports (R9 criteria 3 to 6)
   - Clean_Series never reach `stockOnHand` of 0 and contain no label
   - every generated Report is accepted by Cyberstride
   - the Naive_Dashboard uses only Reports at or before the Reading_Period
   - recall is null or within 0 and 1 inclusive, and signals per period, rates and per-period mean false action signal counts are finite and greater than or equal to 0
   - an invalid or missing Synth_Config field is rejected by the Generator, the Naive_Dashboard, the evaluation, tuning and report functions with an error naming the field and no result (R2.7)
   - the tuning function rejects every integer Seed outside 1 to 20 and the report function rejects every integer Seed outside 101 to 120, and each rejection is an error that leaves no Dataset produced
   - the Harness returns deeply equal results for the same input and does not mutate its input, where "does not mutate" means a deep copy of the input taken before the call is deeply equal to the input after the call
4. THE Synth test suite SHALL assert invariants and directions, and SHALL NOT assert exact metric values that depend on tuning constants.
5. IF a property test fails and `fast-check` shrinks to a counterexample, THEN THE developer SHALL report the shrunk counterexample and the seed, and SHALL NOT narrow the property's generators or assertions to make the test pass.
6. WHEN a developer runs the Vitest suite in single-run mode, THE Synth test suite SHALL complete all property tests in no more than 60 seconds.
7. IF any property test fails when the developer runs the Vitest suite in single-run mode, THEN THE Synth test suite SHALL exit with a non-zero status and SHALL print the failing property's name, the shrunk counterexample and the seed.

### Requirement 18: Write the evaluation results document

**User Story:** As an analyst, I want the held-out results written to a document, so that the comparison can be reviewed and cited.

#### Acceptance Criteria

1. WHEN the standalone evaluation script runs, THE evaluation script SHALL write `docs/evaluation-results.md` containing the Seeds used (the Held_Out_Seeds 101 to 120 and the Tuning_Seeds used for tuning), the chosen Cyberstride Config overrides, and the chosen naive thresholds (Q23).
2. THE evaluation script SHALL include in `docs/evaluation-results.md`, for the Naive_Dashboard and for Cyberstride on the Seeds 101 to 120, the signals per period, the recall, the mean lead time, the false action rate, a summary of the per-period false action means (R13.4) and the number of spike false alerts (R13.6) (R15.3).
3. THE evaluation script SHALL report every number in `docs/evaluation-results.md` as computed, including results that favour the Naive_Dashboard (R15.4).
4. THE evaluation script SHALL include in `docs/evaluation-results.md` the statement that all data is synthetic and that real reporting is usually slower than one report per period (R15.4).
5. THE evaluation script SHALL perform all file writing, and THE Synth SHALL perform no file I/O and SHALL reference no Node API in `src/synth` (Q23).
6. WHEN the evaluation script is run twice with the same inputs, THE evaluation script SHALL produce byte-identical `docs/evaluation-results.md` content, with no timestamp or other value that varies between runs.

## Decisions

The user accepted every recommended answer, with the resolutions stated below. Decision n is referenced as (Qn) in the requirements.

1. **PRNG.** mulberry32 over a 32-bit unsigned Seed, with a separate derived stream per concern (grid, noise, faults) so a change in one does not shift the others (R1).
2. **Quantity type and noise distribution.** Integer quantities, with `consumed` drawn as a rounded, clamped-at-0 normal value around the base rate with a standard deviation of about 20 percent of the base rate. The exact distribution is a design decision (R3, R4).
3. **Balanced reports.** All generated reports are exactly balanced. No data-quality fault is injected and `dataQuality` is not measured, even though `docs/opsroom-spec.md` section 9 allows one, because the requested fault list has four kinds. Confirmed in the design review (R3).
4. **Resupply rule.** A fixed interval (default 7 periods) applied to every Series as the baseline, with a delivery that tops up to base-rate demand for the interval plus a safety margin, and a small seeded jitter on quantity only, not on timing. Only `delayedResupply` and `silentFacility` override the schedule (R4 to R8).
5. **Unlabelled stockouts.** Clean_Series, Spike_Series and surge Series are generated with enough stock never to reach 0, so every stockout in the data is an injected `delayedResupply`. Confirmed in the design review (R4, R5, R8, R9).
6. **Fault counts and placement.** Defaults per Seed: `surgeCount` 2, `delayCount` 3, `silentCount` 1 facility (one Series per commodity, so 4 Series under the default grid), `spikeCount` 2, all on distinct Series. Faulted Series = 2 + 3 + 4 + 2 = 11, so the default Dataset has 48 - 11 = 37 Clean_Series. In general, Clean_Series = `facilityCount` × `commodityCount` - (`surgeCount` + `delayCount` + `spikeCount` + `commodityCount` × `silentCount`). A silent facility carries no other Fault. The counts are Synth_Config values (R5 to R9).
7. **Fault timing.** Faults start late enough that warm-up has finished and the filter has data. `surgeFactor` is 2.5 and `spikeFactor` is 4. The numbers are starting guesses in the Synth_Config (R5 to R8).
8. **Naive baseline thresholds.** `naiveStockLevel` and `naiveConsumptionLimit` are Synth_Config values, tuned on the Tuning_Seeds 1 to 20 with the same budget as Cyberstride (same procedure, same candidate count), so the comparison is fair (R10, R14).
9. **When to read the state.** Read at every period from 0 to Last_Period with only Reports up to that period ingested. Reading only at the end would hide early warnings (R11).
10. **What counts as signalled before the stockout.** A `stockoutRisk` Signal read at a period strictly before `stockoutPeriod` counts. A `stockout` Signal at the stockout period does not count. For the naive tool, a low-stock flag counts. A `silent` Signal on a stockout Series does not count (R12).
11. **Lead time metric.** Keep the mean lead time as a small extra number, since recall alone does not show whether the warning was useful (R12).
12. **Which series count for false action signals.** Clean_Series and Spike_Series, because a one-off spike must not alert. Series with a real Fault are excluded, since an action signal on a silent facility or a delayed resupply is correct. A `consumptionShift` on a surge Series is correct. A `consumptionShift` on a Spike_Series is reported as a separate false alert (R13).
13. **Tuning method and objective.** Resolved. A small fixed grid search over `alpha`, `kSigma`, `persistK`, `minSd` and `leadTimePeriods` (Cyberstride Config values) and the two naive thresholds, with the objective in R14 criterion 3 and `maxFalseActionRate` as a Synth_Config value. `ingest` and `signalsAt` take an optional Config argument (Cyberstride spec R24), and Synth builds the override Configs with Cyberstride's `buildConfig` The candidate grid size is the Synth_Config value `tuningCandidateCount` (default 12), the same for Cyberstride and the Naive_Dashboard, and tuning and the held-out report run from a standalone evaluation script, not from the Vitest suite (R14, R16).
14. **Adopting tuned values.** Synth never edits `src/core/config.ts`. It returns tuned values, and the user decides whether to copy them. The steering file requires approval for such changes (R14).
15. **Report format.** The harness returns a plain result object and a small function formats it as Markdown text. Writing the file to `docs` is done by the standalone evaluation script (R18, decision 23) (R15).
16. **Honesty statement.** Every report carries the text "Synthetic data. Not clinical advice. Real reporting is usually slower than one report per period." and results are reported as computed even if the Naive_Dashboard wins on some metric (R15).
17. **Test cost.** Full-dataset properties run the filter over Series_Count series by `periodCount` periods, so 100 cases may be too slow. Use 20 cases for those properties and 100 cases for pure-function properties, within the 60 second limit (R17).
18. **Generator output shape and API names.** The design decides the names. Requirements fix only the behaviour: `generate(seed)` returns a Dataset, plus functions to read the Naive_Dashboard, evaluate a Seed set, tune, and report (R1, R10 to R15).
19. **Fault timing source.** The Generator takes `warmupReports`, `persistK` and `leadTimePeriods` from Cyberstride's `defaultConfig`, never from a tuning candidate, so a Seed and a Synth_Config always give the same Dataset while tuning varies only the filter (R1.7, R5.4, R6.4, R7.3, R8.4).
20. **`safetyPeriods` lower bound.** `safetyPeriods` must be at least `defaultConfig.leadTimePeriods`. Otherwise a clean series could drop below `leadTimePeriods` of stock just before a scheduled delivery, which would create a false `stockoutRisk` by construction (R2.7).
21. **Explicit Seed lists.** The tuning and report functions take an explicit list of Seeds and validate each against 1..20 and 101..120 respectively (R14.10, R15.7).
22. **Validator scope.** Synth's Config_Validator validates Synth_Config fields only. Cyberstride Config overrides from tuning candidates are validated only by `buildConfig` (R2.7).
23. **Evaluation results document.** A standalone script outside `src/synth` runs tuning and the held-out report and writes `docs/evaluation-results.md` with no timestamp, so `src/synth` does no file I/O, uses no Node API, and reruns give byte-identical content (R14.9, R18).
