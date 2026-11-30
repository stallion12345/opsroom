# Opsroom: UI Brief

Place this file at `docs/ui-brief.md`. It extends section 11 of `docs/spec.md`. Where they differ, this brief wins.

## 1. What the screen must prove in 60 seconds

1. Most of the system is calm. Normal series are hidden and only counted.
2. A fault appears in the data, and a signal pulses.
3. The user can see why it is a structural shift and not a blip.
4. The user sees which facility to call first, and what happens if nobody acts.
5. The evaluation numbers show it beats a naive dashboard on held-out seeds.

Everything on the screen serves one of these five points. Anything else is cut.

## 2. Layout (one screen, desktop first)

```
+------------------------------------------------------------------+
| OPSROOM   LGA demo   SYNTHETIC DATA. NOT CLINICAL ADVICE.        |
| Scenario [Calm v]  Seed [101 v]   [Play] [Step] [Speed 1x]       |
| Period 042 / 090  [======scrubber==========-----]                |
+--------------+--------------------------+------------------------+
| FACILITIES   | SIGNALS (most urgent     | DETAIL                 |
| 12 hex cells | first)                   | chart, why, facts,     |
| calm unless  | ranked cards             | escalation status      |
| a signal     |                          |                        |
+--------------+--------------------------+------------------------+
| Quiet summary: 37 series normal, 2 spikes watched, 3 signals     |
| Telex ticker (stretch): FAC07 ACT P042 S0120 C018 R000           |
+------------------------------------------------------------------+
| Evaluation: naive vs Opsroom on held-out seeds (stored results)  |
+------------------------------------------------------------------+
```

On narrow screens the three columns stack: signals first, then facilities, then detail.

## 3. Components and their data sources

| Component | Shows | Reads from |
| --- | --- | --- |
| Header controls | Scenario, seed, play, step, speed, scrubber, period | Simulation hook |
| Facility hex grid | 12 hexagons, one per facility. Calm by default. A hexagon pulses and shows a count badge when it has action signals. | `signalsAt` output grouped by facility |
| Signal queue | Cards ordered by urgency: kind, facility, commodity, periods of stock, raised period, tier | `signalsAt` output (already ordered) |
| Detail panel | Selected signal or facility: consumption chart with control band, stock level, plain-language "why you are seeing this", owner level, escalation status | Series from core state, selectors |
| Quiet summary | Counts of normal series, watched spikes, advisory and action signals | Selectors over core state |
| Telex ticker (stretch) | Latest reports as terse lines | Reports from the simulation |
| Evaluation panel | Naive vs Opsroom metrics on seeds 101 to 120 | `src/synth/evaluation-results.json` written by the evaluation script |

## 4. Interactions

- **Play, pause, step, speed, scrub:** the simulation ingests reports period by period. Scrubbing backwards uses `signalsAt` for the past period, which is already supported.
- **Scenario selector:** presets for Calm (no faults), Demand surge, Delayed resupply, Silent facility, and One-off spike. A preset sets the generator's fault counts. If the generator cannot do this, use fixed seeds that contain one fault each and label them.
- **Select a signal or facility:** fills the detail panel. Keyboard and click both work.
- **Acknowledge (only if escalation is built):** a button in the detail panel.
- **One-off spike scenario:** the detail panel must show that a single spike was watched quietly and never alerted. This is the proof that the filter is not just a threshold.

## 5. Visual direction

- A calm, dark control room. Hexagon motif for facilities and a few accents. Quiet by default.
- Colors (starting values, adjust for contrast):
  - background `#0E1317`, panel `#151C22`, border `#26323B`
  - text `#E9EEF1`, muted text `#A3B0BA`
  - action signal `#F5B942`, advisory `#8FB4D9`, calm accent `#6CCBC1`
- System font stack, with no external font requests.
- A signal pulses with a slow glow (about 1.2 s). Honor `prefers-reduced-motion` by showing a static emphasized ring instead.
- Never rely on color alone. Each signal kind has a text label and a distinct shape or icon.
- Contrast at least 4.5:1 for text. Touch targets at least 44 px.
- No emoji, no decorative gradients, no stock imagery.

## 6. Accessibility

- Everything works with the keyboard, with a visible focus ring.
- New signals are announced in an `aria-live="polite"` region.
- Charts have a text alternative describing the trend.
- Hexagons are real buttons with labels such as "Facility F03, 2 action signals".

## 7. Data and code rules

- The UI reads from `src/core` and `src/synth` only. Components never compute statistics, urgency, or escalation.
- Anything derived (control band, counts of normal series, grouping by facility) lives in `src/opsroom/selectors.ts`, built from exported core functions. If core lacks an export you need, ask before touching `src/core`.
- One simulation hook, `useSimulation`, owns the state. Components receive plain props.
- No new dependencies. Charts are inline SVG. No router, no state library, no network requests.
- The persistent label "Synthetic data. Not clinical advice." is always visible.
- The evaluation panel states the seeds used and that the data is synthetic.

## 8. Build order

1. Shell, theme tokens, and the simulation hook with play, step, scrub, and scenario.
2. Facility hex grid and signal queue.
3. Detail panel with the chart, why-text, and quiet summary.
4. Evaluation panel.
5. Escalation status in the detail panel, and the telex ticker (stretch).

## 9. Acceptance checklist

- [ ] The five proof points in section 1 are visible in a 60-second walkthrough.
- [ ] The Calm scenario shows no signals and an empty-state message.
- [ ] The One-off spike scenario shows a watched spike and no alert.
- [ ] Keyboard-only use works end to end.
- [ ] No text is below 4.5:1 contrast.
- [ ] The synthetic data label is visible on every view.
- [ ] `npm run check` passes.
