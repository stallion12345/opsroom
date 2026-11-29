# Opsroom: Product and Core Spec

Place this file at `docs/spec.md`. All numbers are starting guesses and live in `src/core/config.ts`. Opsroom is a working name. The eight amendments from `docs/build-plan.md` are already included here.

## 1. One-liner

A calm control room for one local government area's primary health centres. It hides routine noise in medicine and vaccine stock and raises a signal only when a facility is heading for trouble. All data is synthetic.

## 2. Story

Stafford Beer's Project Cybersyn (Chile, 1971 to 1973) was built on one idea: do not drown managers in numbers. Filter out normal fluctuation, leave local people alone, and speak up only when something drifts. Health centre supply chains have exactly that problem: documented stockouts, and little attention to the few facilities that need help now. Opsroom revives the idea as a decision layer, not a tracker.

Verify before citing in the pitch, and do not state as fact until confirmed:
- Historical details of Cybersyn (check Eden Medina, *Cybernetic Revolutionaries*).
- A 2019 study found essential drug availability at primary health centres below 50% nationally.
- Nigeria introduced OpenLMIS in 2021 and a routine immunisation module in 2023. Opsroom does not replace it. It would sit on top as a decision layer.

## 3. Scope

IN: synthetic data generator, statistical filter, stock-risk, silence, and data-quality signals, simple escalation, evaluation harness, Opsroom interface.
STRETCH: what-if stock projection (CHECO-lite).
OUT: real data, accounts, backend, runtime LLM, clinical advice, hardware, telex integration, sound.

## 4. The four pillars and build priority

| Pillar | Opsroom version | Priority |
| --- | --- | --- |
| Cyberstride (filter) | Per facility and commodity classification, stock-risk, silence, and data-quality signals | Build first, fully |
| Opsroom (interface) | Hexagon-themed calm control room, big-button navigation | Build second |
| Cybernet (reports) | Terse fixed-format report, validated on arrival, missing reports as a signal, telex-style ticker on screen | Thin |
| CHECO (what-if) | Deterministic stock projection if resupply is delayed | Stretch, cut if not working |

## 5. Data model (Cybernet)

Time is an integer period index. Core never reads a clock. The demo may label a period as a day. Real reporting is usually slower, and the write-up must say so.

```ts
type ReportEvent = {
  facilityId: string
  commodityId: string
  period: number       // integer, 0 or more
  stockOnHand: number  // units, 0 or more
  consumed: number     // units dispensed in the period, 0 or more
  received: number     // units received in the period, 0 or more
}
```

Validation rules:
- Invalid numbers (NaN, Infinity, negative, non-integer `period`) are ignored without throwing.
- A report for a period not later than that series' last accepted period is ignored (duplicate or out of order).
- A missing report is not an event. Silence is detected by reading the state as of a given period.

## 6. Cyberstride: the statistical filter

Runs per (facility, commodity) series on `consumed`.

- Baseline: an exponentially weighted mean and variance (`alpha`).
- The standard deviation used is never below `minSd`, so a flat series does not make every change a breach.
- Warm-up: the first `warmupReports` accepted reports raise no signal.
- A report is a breach when `consumed > mean + kSigma * sd`.
- Only `consumed` can cause a breach. `received` changes stock and never counts as consumption.
- Censored demand: when `stockOnHand` is 0, `consumed` is not a real demand measurement. Such a report does not update the baseline and does not count as a breach or a non-breach.
- Consecutive breaches are counted as `breachRun`.
  - `normal`: no breach.
  - `transientSpike`: `1 <= breachRun < persistK`. Watched quietly, never an alert.
  - `structuralShift`: `breachRun >= persistK`.
- The baseline is frozen during a breach run, so a spike does not teach the filter to ignore it. When a structural shift is confirmed, the baseline resets to the recent level.
- Forecast consumption is the larger of the baseline and the mean of the current breach run, and never below `minConsumption`.
- `daysOfStock = stockOnHand / forecastConsumption`. In code it is `periodsOfStock`, and the interface may show days.

Describe this honestly as a statistical filter. Do not call it Bayesian unless a real Bayesian method is built.

## 7. Signals (algedonic alerts)

Management by exception. Everything else is hidden and only counted.

| Kind | Tier | Raised when |
| --- | --- | --- |
| `stockout` | action | `stockOnHand` is 0 |
| `stockoutRisk` | action | `periodsOfStock < leadTimePeriods` |
| `silent` | action | no accepted report for `silencePeriods` or more as of the period being read |
| `consumptionShift` | advisory | a structural shift is confirmed |
| `dataQuality` | advisory | the stock balance fails (below) |

Stock balance check: when the previous accepted report for the series is for the period just before, the report is balanced if `abs(stockOnHand - (previousStock + received - consumed)) <= balanceTolerance`. An unbalanced report raises `dataQuality`. With a gap in periods, the check is skipped. Real reports are messy, and this is a data-quality signal, not a clinical one.

```ts
type Signal = {
  facilityId: string
  commodityId: string
  kind: 'stockout' | 'stockoutRisk' | 'silent' | 'consumptionShift' | 'dataQuality'
  tier: 'action' | 'advisory'
  periodsOfStock: number | null
  raisedPeriod: number
}
```

- At most one signal per (facility, commodity, kind) at a time. No duplicates.
- Urgency is a total order: kind rank (`stockout`, `stockoutRisk`, `silent`, `consumptionShift`, `dataQuality`), then ascending `periodsOfStock`, then `facilityId`, then `commodityId`.
- `signalsAt(state, period)` reads the state as of a period. Past periods must work, using only reports at or before that period.

## 8. Escalation

A single pure function in `src/core`. Two levels: LGA logistics officer (level 0) and state store officer (level 1). No animation.

- Lifecycle: `open`, `acknowledged`, `resolved`. A signal resolves when its condition clears.
- An `open` signal escalates one level if it stays open for more than `escalateAfterPeriods`.
- An `acknowledged` signal escalates if still unresolved after `ackGracePeriods`.
- Level 1 is the top. A signal still unresolved there is flagged `overdue` and never escalates further.
- Acknowledgement is an event: `{ type: 'ack', signalKey, period }`. Unknown or already resolved keys are ignored.

## 9. Synthetic data generator (`src/synth`)

- Seeded pseudo-random generator (mulberry32 or similar). Same seed, same data. Never `Math.random`.
- Defaults: 12 facilities, 4 illustrative commodities, 90 periods. Commodity names are illustrative and should be reviewed by a domain reviewer.
- Realistic noise on consumption, with periodic resupply.
- Injected faults, each with ground-truth labels:
  - demand surge (structural shift)
  - delayed resupply leading to stockout
  - silent facility
  - one-off spike (must not alert)
- Generated reports are balanced, except where a data-quality fault is injected on purpose.

## 10. Evaluation harness

- Baseline: a naive dashboard that flags any facility below a fixed stock level or with any consumption above a fixed limit.
- Metrics: signals per period, recall of injected stockouts (signalled before the stockout period), false action signals on clean series.
- Tune thresholds on seeds 1 to 20 and report results only on held-out seeds 101 to 120. Never report numbers tuned on the same data.
- Report whatever the results are, even if less impressive than hoped.
- Claim only what the numbers show, and always say the data is synthetic.

## 11. Opsroom interface

- A calm dark control room, hexagon motif. Quiet by default.
- Large buttons, usable by keyboard.
- Panels: facility grid for the LGA, signal queue ordered by urgency, facility detail (consumption series with control bands, periods of stock), summary of hidden normal series.
- A telex-style ticker shows incoming reports as terse lines. It is a visual identity and is cut first if time runs short.
- A signal pulses visibly. Never rely on color alone. No sound.
- Persistent label: "Synthetic data. Not clinical advice."
- Stretch: what-if panel. Delay resupply by N periods and see the first projected stockout per facility, using a deterministic stock projection. Do not call it System Dynamics unless it is built as one.

## 12. Config (starting values)

| Setting | Default |
| --- | --- |
| `alpha` | 0.2 |
| `kSigma` | 3 |
| `persistK` | 3 |
| `warmupReports` | 7 |
| `minSd` | 1 |
| `minConsumption` | 0.5 |
| `leadTimePeriods` | 7 |
| `silencePeriods` | 2 |
| `balanceTolerance` | 1 |
| `escalateAfterPeriods` | 2 |
| `ackGracePeriods` | 4 |

## 13. Property tests (fast-check)

- A stable series with ample stock never raises an action signal.
- A flat series with a tiny change never breaches, because of `minSd`.
- A single breach never becomes `structuralShift`. A run of `persistK` breaches always does.
- A report with `stockOnHand` of 0 never changes the baseline.
- A delivery (`received` above 0) never causes a consumption breach by itself.
- More stock never makes urgency worse: with the same history and higher latest `stockOnHand`, `periodsOfStock` is no lower.
- `silent` appears exactly once per silent stretch, never duplicated.
- `dataQuality` is raised exactly when consecutive-period reports are unbalanced beyond `balanceTolerance`.
- Signals contain no duplicate keys and are sorted by the total order.
- Escalation terminates: the level never exceeds 1, and every signal ends resolved or overdue.
- Reading the same state twice gives the same output, and ingesting never mutates its input.
- Invalid, duplicate, and out-of-order reports are ignored without throwing.
- The generator is deterministic: the same seed produces identical data.
- Reading a past period uses only reports at or before that period.

## 14. Schedule

See `docs/build-plan.md`. It holds the day-by-day plan, prompts, cut list, and submission checklist.

## 15. Definition of done (any task)

- `npm test`, `npm run build`, and `npm run lint` pass.
- No work outside the scope lock.
- No new dependency without approval.
- Core stays pure. No clock and no randomness outside the seeded generator.

## 16. Open items

- A domain reviewer for the commodity list, thresholds, and lead times (a pharmacist or LGA logistics officer).
- Final project name.
