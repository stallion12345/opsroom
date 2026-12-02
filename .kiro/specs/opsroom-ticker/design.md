# Design Document: opsroom-ticker

## Overview

A pure helper, `tickerLines(dataset, period)`, in `src/opsroom/ticker.ts` builds the lines. A presentational component, `Ticker`, in `src/opsroom/TelexTicker.tsx` renders them. (The file is named `TelexTicker.tsx` because `Ticker.tsx` and `ticker.ts` differ only in case and collide on Windows and with git's default `core.ignorecase`.) `App.tsx` computes the lines with `useMemo` over `[dataset, period]` and renders `<Ticker />` right after `<QuietSummary />`. This follows the brief: components get plain props, and derived data lives in pure helpers under `src/opsroom`.

Language: TypeScript, matching the existing conventions (strict mode, no `any`, no semicolons, single quotes, extensionless relative imports, `vitest` and `fast-check`).

## Decisions

- **D1 Line format.** `F<nn> C<n> P<ppp> S<ssss> C<ccc> R<rrr>` exactly as the user wrote it. The letter "C" appears twice: the first is commodity, the second is consumed. Position disambiguates them, and the Legend states it. The format is kept unchanged.
- **D2 Numbers from roster order.** The facility and commodity numbers are the 1-based index of the id in `dataset.facilities` and `dataset.commodities`. Generated ids are `F01` and `C1` style, with width depending on the count, so parsing ids would depend on the id format. Roster position does not.
- **D3 No truncation.** `padStart` never shortens. A value wider than its pad prints in full, so a line can be longer than the nominal width.
- **D4 Reports only.** `tickerLines` filters `dataset.reports`. It does not call `ingest`, `signalsAt` or the synth generator, and adds no engine.
- **D5 Stable order.** Sort a copy by facility number then commodity number. Input is never mutated.
- **D6 Unknown ids.** A Report whose facility or commodity id is not in the roster has no number and is skipped. Generated data never has this case.
- **D7 CSS-only scroll.** The block scrolls with a `@keyframes` animation. `prefers-reduced-motion: reduce` sets `animation: none`. `:hover` and `:focus-within` set `animation-play-state: paused`. The container is focusable (`tabIndex={0}`) so keyboard users can pause it.
- **D8 Accessibility.** One copy of the text, no duplicate for a seamless loop (the scroll restarts instead). No `aria-live`, because the Announcer covers new signals. The label and Legend are visible text. Text colours use existing `--text` and `--muted` variables.

## Architecture

```
useSimulation -> { dataset, period }
App: useMemo(() => tickerLines(dataset, period), [dataset, period])
  -> <Ticker period={period} lines={lines} />   (after <QuietSummary />)
```

## Components and Interfaces

```ts
// src/opsroom/ticker.ts
import type { Dataset } from '../synth/generate'

export const TICKER_EMPTY_TEXT = 'No reports this period.'
export const TICKER_LEGEND =
  'Fields: F facility, C commodity, P period, S stock on hand, C consumed, R received.'
export const tickerLabel = (period: number): string // 'Telex: reports for period 042'
export const tickerLines = (dataset: Dataset, period: number): ReadonlyArray<string>
```

```tsx
// src/opsroom/TelexTicker.tsx
export type TickerProps = {
  readonly period: number
  readonly lines: ReadonlyArray<string>
}
export function Ticker(props: TickerProps): JSX.Element
```

Markup: `<section className="ticker" aria-label="Telex ticker">` holding a label `<p>`, a legend `<p>`, and either an empty-message `<p>` or a `<div className="ticker-scroll" tabIndex={0}>` containing `<pre className="ticker-lines">` with the lines joined by newlines. Styles go in `src/App.css`, additive and scoped under `.ticker`, with a `@media (prefers-reduced-motion: reduce)` rule setting `.ticker-lines { animation: none }`.

The helper reuses `pad3` from `src/opsroom/simulation.ts` for the 3-digit fields and uses `padStart` for the others.

## Data Models

Input is the existing `Dataset` and `ReportEvent`. Output is `ReadonlyArray<string>`. No new stored data.

## Error Handling

- Empty period: empty list, and the component shows `TICKER_EMPTY_TEXT`.
- Unknown id: Report skipped (D6).
- Wide values: printed in full (D3).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Every line matches the format

For any dataset and period, every returned line matches `^F\d{2,} C\d+ P\d{3,} S\d{4,} C\d{3,} R\d{3,}$`.

**Validates: Requirements 1.1, 1.2, 1.3**

### Property 2: One line per report at the period

For any dataset and period, the number of lines equals the number of Reports with that period, and no line comes from another period.

**Validates: Requirements 2.1, 2.3, 3.1**

### Property 3: Stable order

For any dataset and period, the lines are sorted by facility number then commodity number, and the output is identical for repeated calls and for a shuffled copy of the reports.

**Validates: Requirements 2.2, 3.2**

### Property 4: Padding round-trips the numbers

For any dataset and period, parsing each line's numeric fields gives back the facility index, commodity index, period, stockOnHand, consumed and received of a distinct Report, including values wider than the pad.

**Validates: Requirements 1.1, 1.2, 1.3, 1.4**

### Property 5: Input is not mutated

For any dataset and period, a deep copy of the dataset taken before the call equals the dataset after the call.

**Validates: Requirements 2.4**

## Testing Strategy

- Property tests (`fast-check`, at least 100 runs each) for Properties 1 to 5 in `src/opsroom/ticker.property.test.ts`. Generators build small `Dataset` objects with wide values, plus periods with and without reports. Tag each test with `Feature: opsroom-ticker, Property N`.
- Unit tests in `src/opsroom/TelexTicker.test.tsx` using `renderToStaticMarkup`: label text, Legend text, empty-period message, one copy of the lines, and no `aria-live` in the markup.
- A CSS test in `src/opsroom/ticker-css.test.ts` that reads `src/App.css` and checks that a `prefers-reduced-motion: reduce` block disables the ticker animation, and that `:hover` and `:focus-within` pause it.
