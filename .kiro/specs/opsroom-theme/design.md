# Design Document

## Overview

The theme spec restyles the Opsroom Shell. The Cyberstride_View gets a CRT terminal look: dark panels, amber action, phosphor-green calm, a distinct advisory blue, a teletype Signal_Queue and a physical-style Play_Toggle. The Evaluation_Panel becomes two framed cards, one in CRT style and one in a modern neutral style. Only CSS, markup, class names and visible label text change. Props, hooks, selectors, data and tests stay as they are. Language: TypeScript (React) and CSS. No code is written in this spec stage.

## Architecture

```
index.css   Theme tokens (CRT palette + Naive_Card palette), body, focus ring, reduced motion
App.css     Layout and component styles (header, hexes, log cards, toggle, detail, evaluation cards)
App.tsx     Frame classes and label text only; same hook, selectors and props
opsroom/
  Header.tsx          toggle markup, Inspired_Label, hardware classes
  SignalQueue.tsx     log-line class names, same fields and order
  FacilityGrid.tsx    class names only
  DetailPanel.tsx     class names only
  ConsumptionChart.tsx class names only
  QuietSummary.tsx    class names only
  EvaluationPanel.tsx two cards from the same rows prop
  Announcer.tsx       class names only
```

Data flow is unchanged: `useSimulation` to selectors to components via props. The Naive_Card reads `row.naive` and the Opsroom_Card reads `row.opsroom` from the existing `rows` prop. No new selector, no live Naive panel.

## Components and Interfaces

No prop type changes. Planned markup and style changes:

- **Header**: title area shows `OPSROOM`, the Inspired_Label "Inspired by Project Cybersyn" (replacing the "LGA demo" label text if needed) and the Synthetic_Label. The Play_Toggle stays one `button` with `aria-pressed`. Inside it, a `span` track and a `span` knob (aria-hidden) sit beside the visible text "Play" or "Pause". Off state: dark control track, light knob at the left. On state: green track, dark knob at the right. The Step button and the selects get a raised hardware face (solid border, flat colour edges, no gradient). Knob movement uses a short transition that the reduced-motion rule removes.
- **SignalQueue**: each `li` keeps its `button` with `aria-pressed`. Cards are drawn as teletype blocks: monospace type, a left rule, tier text label `ACTION` or `ADVISORY`, the same shape and kind label, then the facts in the same order (Facility, Commodity, Stock cover, Raised). Action cards use a solid amber border, advisory cards a dashed blue border, as now. Empty text stays in the log frame.
- **FacilityGrid, DetailPanel, ConsumptionChart, QuietSummary, Announcer**: class names and CSS only. Hex outlines keep the tier-based distinction (calm green, blue advisory, amber action with badge). Chart strokes keep their dash patterns, so meaning is not carried by colour alone.
- **EvaluationPanel**: one `section` with the heading, then a `div` grid of two cards. Each card has its own heading, a `table` with Metric and Value columns, and rows in `rows` order. Opsroom_Card title: "Opsroom (Cyberstride view)". Naive_Card title: "Naive threshold dashboard". Below the grid: `seedsText` and `statement`. When `missingText` is not null: the frame shows `missingText`, `seedsText` and `statement`, with no cards.
- **App.tsx**: frame class names and label text only. The existing section headings stay.

## Data Models

None. No data type is added or changed.

## Theme Tokens and Contrast

Tokens are defined in `src/index.css`. Ratios are computed with the WCAG relative luminance formula.

| Token | Value | Role |
| --- | --- | --- |
| `--bg` | `#0a0f0a` | CRT background |
| `--panel` | `#111a11` | CRT panel |
| `--border` | `#4f7a4f` | panel and card edges |
| `--control` | `#2a3b2a` | switch track off, hardware face |
| `--text` | `#d9f0d0` | main text, knob off |
| `--muted` | `#93b98d` | secondary text |
| `--action` | `#ffb000` | amber, action signals |
| `--advisory` | `#7fc8e0` | blue, advisory signals |
| `--calm` | `#5fe07a` | phosphor green, calm and OK, focus ring |
| `--naive-bg` | `#f4f6f8` | Naive_Card body |
| `--naive-head` | `#e3e8ee` | Naive_Card heading band |
| `--naive-text` | `#1a2330` | Naive_Card text |
| `--naive-muted` | `#4a5565` | Naive_Card secondary text |
| `--naive-border` | `#6f7a8a` | Naive_Card edge |
| `--naive-accent` | `#1f5fbf` | Naive_Card title text |

Planned pairings:

| Foreground | Background | Use | Ratio | Needs |
| --- | --- | --- | --- | --- |
| `--text` | `--bg` | body text | 15.96 | 4.5 |
| `--text` | `--panel` | panel text | 14.69 | 4.5 |
| `--muted` | `--bg` | secondary text | 8.81 | 4.5 |
| `--muted` | `--panel` | secondary text in panels | 8.11 | 4.5 |
| `--action` | `--bg` | action text | 10.56 | 4.5 |
| `--action` | `--panel` | action label on cards | 9.72 | 4.5 |
| `--calm` | `--bg` | calm status text | 11.45 | 4.5 |
| `--calm` | `--panel` | calm status in panels | 10.54 | 4.5 |
| `--advisory` | `--bg` | advisory text | 10.35 | 4.5 |
| `--advisory` | `--panel` | advisory label on cards | 9.53 | 4.5 |
| `--bg` | `--action` | count badge text | 10.56 | 4.5 |
| `--text` | `--control` | text on hardware face | 9.86 | 4.5 |
| `--action` | `--control` | amber on hardware face | 6.52 | 4.5 |
| `--calm` | `--control` | calm on hardware face, focus ring | 7.07 | 3 |
| `--bg` | `--calm` | knob on, track on | 11.45 | 3 |
| `--text` | `--control` | knob off on track off | 9.86 | 3 |
| `--border` | `--panel` | panel edge | 3.58 | 3 |
| `--border` | `--bg` | control edge | 3.90 | 3 |
| `--naive-text` | `--naive-bg` | Naive_Card text | 14.61 | 4.5 |
| `--naive-text` | `--naive-head` | Naive_Card heading | 12.84 | 4.5 |
| `--naive-muted` | `--naive-bg` | Naive_Card secondary text | 6.98 | 4.5 |
| `--naive-muted` | `--naive-head` | Naive_Card caption | 6.13 | 4.5 |
| `--naive-accent` | `--naive-bg` | Naive_Card title | 5.62 | 4.5 |
| `--naive-border` | `--naive-bg` | Naive_Card edge | 4.02 | 3 |

Non-colour cues kept: kind shape and text label, tier text label, solid versus dashed card border, action count badge, `aria-pressed` underline and outline on selected items, and the toggle knob position plus the Play or Pause text.

## Error Handling

- Missing evaluation file: `missingText` renders inside the framed Evaluation_Panel with `seedsText` and `statement`.
- Empty signal list: `emptyText` renders in the log frame.
- Reduced motion: the global rule in `index.css` plus component rules turn the hex pulse and the knob transition into static styles (a 3 px action ring, a knob that jumps).
- Pre-existing failures: Check_Command shows 7 Known_Failures from synth task 13.2. They are reported and not fixed here.

## Testing Strategy

Property-based tests do not apply. This change is styling, markup and label text only, no function gains new logic, and the repository has no DOM test environment. The existing property tests act as a regression guard that the data path is untouched.

- Run `npm run check` (types, build, lint, unchanged tests) at the end of each top-level task. Seven Known_Failures from synth task 13.2 are expected and must be reported, not fixed. Any other failure must be fixed in Allowed_Files.
- Audit with `git status` and `git diff --stat` that only Allowed_Files changed.
- Search the changed files for forbidden label text ("1973", "Santiago"), `gradient`, `@import`, `url(` font loads and `blink` or `flicker` animation names.
- Review the contrast table against the final CSS values.
