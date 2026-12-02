# Opsroom

A calm control room for the medicine and vaccine stock of primary health centres in one local government area.

Synthetic data. Not clinical advice.

Opsroom has no affiliation with any health agency or real facility.

## What Opsroom is

Opsroom is designed to hide routine noise and raise a signal only when a facility's stock is heading for trouble. The evaluation below shows how far the current version gets: on synthetic data it raises far more signals than a naive dashboard. It is an entry in Kiroween 2026, in the Resurrection category.

It contains:

- A statistical filter (called Cyberstride) that tracks an exponentially weighted baseline and classes each report as normal, a transient spike or a structural shift.
- Stock-risk, silence and data-quality signals.
- Simple two-level escalation.
- An evaluation harness that compares Opsroom against a naive baseline dashboard.

The interface has a facility hex grid, a signal queue, a detail panel, a quiet summary, a comparison strip, a telex-style report ticker and an evaluation panel.

## Running it

Install the dependencies, then use the scripts below.

```
npm install
npm run dev
npm run check
npm run evaluate
```

- `npm install` installs the dependencies.
- `npm run dev` starts the Vite development server.
- `npm run check` runs the tests, then the build, then the lint, in that order.
- `npm run evaluate` runs `scripts/evaluate.script.ts` and writes `docs/evaluation-results.md` and `src/synth/evaluation-results.json`.

Windows PowerShell note: on Windows PowerShell 5.1, `&&` is not valid in the shell, so run commands one at a time. The `check` script itself works because npm runs it. If npm fails with a certificate error, set `$env:NODE_OPTIONS="--use-system-ca"`.

## Synthetic data

All data comes from a seeded generator in `src/synth`. It produces 12 facilities, 4 illustrative commodities and 90 periods, with injected faults: demand surge, delayed resupply leading to stockout, silent facility and one-off spike.

A period may be labelled a day in the demo, but real reporting is usually slower than one report per period. The data is not clinical advice.

## Evaluation

Thresholds were tuned on seeds 1 to 20 and evaluated on held-out seeds 101 to 120. The numbers below are copied from `docs/evaluation-results-v1.md` and `docs/evaluation-results.md`.

### v1

In v1 the selected candidate did not meet the `maxFalseActionRate` limit of 0.05. The lowest tuning false action rate was 0.1154, and the selection rule was `lowestFalseActionRate`. Held-out results:

| Metric | Naive | Cyberstride |
| --- | --- | --- |
| Action signals per period | 0.1517 | 2.1239 |
| All signals per period | 0.1517 | 2.1494 |
| Recall | 1.0000 (60/60) | 1.0000 (60/60) |
| Mean lead time (periods) | 2.6833 | 7.8000 |
| False action rate | 0.0141 (11/780) | 0.1436 (112/780) |
| Spike consumptionShift false alerts | 0 | 0 |

### v2

This run came after the Cyberstride forecast rule was changed. The selected candidate met the `maxFalseActionRate` limit of 0.05 on the tuning seeds (tuning false action rate 0.0321, selection rule `maxRecallWithinLimit`). The chosen configuration is alpha 0.1, kSigma 3 and persistK 3, with naive thresholds of stock below 30 or consumption above 60. Held-out results:

| Metric | Naive | Cyberstride |
| --- | --- | --- |
| Action signals per period | 0.1517 | 2.0556 |
| All signals per period | 0.1517 | 2.0811 |
| Recall | 1.0000 (60/60) | 1.0000 (60/60) |
| Mean lead time (periods) | 2.6833 | 6.7833 |
| False action rate | 0.0141 (11/780) | 0.0346 (27/780) |
| Spike consumptionShift false alerts | 0 | 0 |

### Disclosure

Held-out seeds 101 to 120 were evaluated once before the Cyberstride forecast rule was changed (see docs/evaluation-results-v1.md), so this run is not an untouched held-out test.

### What the numbers support

- On these synthetic held-out seeds, both tools warned before every injected stockout (60/60).
- Cyberstride warned earlier on average (6.78 periods versus 2.68 periods in v2).
- The naive dashboard raised far fewer signals, about 0.15 action signals per period against about 2.06 for Cyberstride, and had a lower false action rate (0.0141 versus 0.0346 in v2).
- Neither tool raised a consumption-shift false alert on one-off spikes.

The trade-off is earlier warning at the cost of more signals and a higher false action rate. These results come from synthetic data only.

## How Kiro was used

- **Steering:** `steering/opsroom-kiro-steering.md` sets scope, architecture boundaries, conventions, testing rules and honesty rules. The file is in `steering/`, not in `.kiro/steering/`, which is empty, so Kiro did not load it automatically. Spec prompts referred to it explicitly instead.
- **Specs:** there are 12 specs in `.kiro/specs/`: cyberstride, synth, escalation, opsroom-shell, opsroom-theme, opsroom-panels, opsroom-detail, opsroom-escalation, opsroom-comparison, opsroom-ticker, opsroom-readme and scenario-stress-test. Each has requirements, design and tasks, except scenario-stress-test, which has requirements only. The requirements list ambiguities as numbered questions with recommended answers.
- **Hook:** `.kiro/hooks/run-all-gates-after-spec-task.json` uses the `PostTaskExec` trigger and runs `npm run check` after each spec task.
- **Property-based tests:** the tests use `fast-check` with Vitest. There are 56 property test files out of 72 test files, and the last full run passed 353 tests. Property tests have caught real bugs. For example, a property test showed that the ticker's line order depended on input order when two reports tied, and the sort was fixed.

## Inspiration

Inspired by Stafford Beer's Project Cybersyn (Chile, 1971 to 1973), which aimed to filter out normal fluctuation and speak up only when something drifts.

## Pre-existing work

The project started from the Vite React TypeScript template. Some configuration files were copied from an earlier project of the author's called "ghost".
