# Evaluation results

Synthetic data. Not clinical advice. Real reporting is usually slower than one report per period. Held-out seeds 101 to 120 were evaluated once before the Cyberstride forecast rule was changed (see docs/evaluation-results-v1.md), so this run is not an untouched held-out test.

## Seeds

- Tuning seeds: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20
- Held-out seeds: 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120

## Chosen configuration

Selected candidate meets maxFalseActionRate 0.05 on the tuning seeds (selection rule: maxRecallWithinLimit; tuning false action rate 0.0321).

### Cyberstride overrides

- alpha: 0.1
- kSigma: 3
- persistK: 3

### Cyberstride core config

- alpha: 0.1
- kSigma: 3
- persistK: 3
- warmupReports: 7
- minSd: 1
- minConsumption: 0.5
- leadTimePeriods: 7
- silencePeriods: 2
- balanceTolerance: 1
- escalateAfterPeriods: 2
- ackGracePeriods: 4

### Naive thresholds

- naiveStockLevel: 30
- naiveConsumptionLimit: 60

## Metrics

| Metric | Naive dashboard | Cyberstride |
| --- | --- | --- |
| Signals per period (action) | 0.1517 | 2.0556 |
| Signals per period (all) | 0.1517 | 2.0811 |
| Recall | 1.0000 | 1.0000 |
| Stockouts signalled early / total | 60 / 60 | 60 / 60 |
| Mean lead time (periods) | 2.6833 | 6.7833 |
| False action rate | 0.0141 | 0.0346 |
| False action series / eligible | 11 / 780 | 27 / 780 |
| Per-period false action mean (mean, max, period of max) | mean 0.0061, max 0.1000 at period 34 | mean 0.0206, max 0.3000 at period 6 |
| Spike consumptionShift false alerts | 0 | 0 |
