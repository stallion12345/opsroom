# Design Document

## Overview

The panels spec adds two panels to the Shell: the Facility_Grid and the Signal_Queue. All grouping, counting and text building lives in a pure `src/opsroom/selectors.ts`. Components take plain props and render them. The Simulation_Hook gains one field, `previousSignals`, so the Announcer can compare the displayed list with the one shown immediately before. Language: TypeScript (strict). No code is written in this spec stage.

## Architecture

```
App.tsx -> Header
        -> Announcer (aria-live) 
        -> main layout
             FacilityGrid (FacilityCell[])  
             SignalQueue  (QueueCard[], period)
             Detail placeholder
   |
useSimulation.ts  (adds previousSignals)
   |
selectors.ts      (pure: facilityCells, hexLabel, queueCards, newSignalCount, announcement, emptyMessage)
   |
core types (Signal), synth type (Dataset)
```

Files:
- New: `src/opsroom/selectors.ts`, `src/opsroom/FacilityGrid.tsx`, `src/opsroom/SignalQueue.tsx`, `src/opsroom/KindShape.tsx`, `src/opsroom/Announcer.tsx`, plus tests `selectors.test.ts` and `selectors.property.test.ts`.
- Changed: `src/App.tsx` (layout and wiring), `src/App.css` (panel and layout styles), `src/opsroom/useSimulation.ts` (previousSignals), `src/opsroom/simulation.ts` is unchanged.
- Each `.tsx` file exports components only (react-refresh rule). Shape-to-kind mapping data is therefore a switch inside `KindShape.tsx` and exports nothing else.

## Components and Interfaces

```ts
// selectors.ts (pure, imports types only from core and synth)
import type { Signal, SignalKind, Tier } from '../core/types'
import type { Dataset } from '../synth/generate'

export type FacilityCell = {
  readonly id: string
  readonly label: string
  readonly actionCount: number
  readonly advisoryCount: number
  readonly ariaLabel: string
}
export type QueueCard = {
  readonly signal: Signal
  readonly kindLabel: string
  readonly tierLabel: 'ACTION' | 'ADVISORY'
  readonly stockText: string
}

export const facilityCells: (dataset: Dataset, signals: ReadonlyArray<Signal>) => ReadonlyArray<FacilityCell>
export const hexLabel: (label: string, actionCount: number, advisoryCount: number) => string
export const queueCards: (signals: ReadonlyArray<Signal>) => ReadonlyArray<QueueCard>
export const newSignalCount: (current: ReadonlyArray<Signal>, previous: ReadonlyArray<Signal> | null) => number
export const announcement: (count: number, period: number) => string
export const emptyMessage: (period: number) => string
```

Selector rules:
- `facilityCells` builds a count map keyed by facilityId in one pass over the signals, then maps the Dataset facilities in order. `label` is `facility.label ?? facility.id`. Signals with an unknown facilityId touch no cell.
- `hexLabel` returns "Facility {label}, no signals" when both counts are 0. Otherwise it joins parts with ", ": an action part when actionCount > 0, then an advisory part when advisoryCount > 0, each as "{n} action signal(s)" or "{m} advisory signal(s)" with the singular for 1. `facilityCells` fills `ariaLabel` with this.
- `queueCards` maps each Signal in input order and never sorts. Kind labels: stockout "Stockout", stockoutRisk "Stockout risk", silent "Silent facility", consumptionShift "Consumption shift", dataQuality "Data quality". Tier labels "ACTION" and "ADVISORY". `stockText` is `periodsOfStock.toFixed(1) + ' periods'`, or "n/a" for null (a plain-text word, readable by screen readers, chosen over an em dash).
- `newSignalCount` returns 0 for a null previous list. Otherwise it builds a Set of Signal_Keys (`facilityId`, `commodityId`, `kind` joined with a NUL character, as core keys do) from the previous list and counts current Signals whose key is not in the set. A key repeated in the current list counts each time it appears, so the result stays at most the current length.
- `announcement(0, p)` returns an empty string. Otherwise "{n} new signal(s) at period {pad3(p)}". `pad3` is imported from `simulation.ts`, which already exports it.
- `emptyMessage(p)` returns "All series normal. No signals at period {pad3(p)}."

Hook change: the reducer state gains `previousSim: Simulation | null`. `moveTo` sets `previousSim` to the old `sim` when the period actually changed, and keeps the old value when it did not. `setScenario` and `setSeed` set it to null. The hook returns `previousSignals = useMemo(() => previousSim === null ? null : signalsFor(previousSim), [previousSim])`. This calls the existing core-backed `signalsFor` and does no new computation. The extra `signalsAt` call costs about 4 ms per period change.

```tsx
// FacilityGrid.tsx
export type FacilityGridProps = { cells: ReadonlyArray<FacilityCell> }
// SignalQueue.tsx
export type SignalQueueProps = { cards: ReadonlyArray<QueueCard>; emptyText: string }
// KindShape.tsx
export type KindShapeProps = { kind: SignalKind }
// Announcer.tsx
export type AnnouncerProps = { message: string }
```

FacilityGrid renders an unordered grid of `button type="button"` elements, each with `aria-label={cell.ariaLabel}`, the visible facility label, and a badge `span` with the action count only when `actionCount > 0`. Classes: `hex hex-action` (pulse), `hex hex-advisory` (quiet advisory outline), `hex hex-calm`. The hexagon shape uses `clip-path: polygon(...)` on an inner element, with the ring drawn by an SVG-free `filter: drop-shadow` or a pseudo-element so the glow is not clipped. Buttons have `min-height` and `min-width` of 44 px, and focus uses the global `:focus-visible` ring. The click handler is absent, so activation does nothing.

The pulse is a CSS `@keyframes` animation of about 1.2 s alternating a glow in `--action`. Under `@media (prefers-reduced-motion: reduce)`, `.hex-action` sets `animation: none` and a static 3 px `--action` ring. The global reduced-motion rule from the shell already shortens animation durations; the explicit static ring makes the emphasis visible.

SignalQueue renders `ol` with one `li` per card, or a `p` with `emptyText` in muted color when `cards` is empty. A card shows, in order: `KindShape` with the kind label, the tier label, "Facility {id}", "Commodity {id}", stockText with the caption "Stock cover", and "Raised P{pad3}". Card border: `2px solid var(--action)` for ACTION and `2px dashed var(--advisory)` for ADVISORY. Cards are `li` elements and not buttons until the detail panel exists.

KindShape renders a 20 px `svg` with `aria-hidden="true"` and `focusable="false"`: filled square (stockout), triangle (stockoutRisk), hollow circle (silent), diamond (consumptionShift), cross (dataQuality). Fill and stroke use `currentColor`, set from the tier class.

Announcer renders `div` with `aria-live="polite"`, `role="status"` and a visually hidden class, always mounted, containing `message`. App computes `message = announcement(newSignalCount(sim.signals, sim.previousSignals), sim.period)`, so a reset (previousSignals null) gives an empty message. App calls selectors but holds no logic beyond passing results.

Layout: `main.panels` is a CSS grid. Wide viewports (min-width 960 px) use `grid-template-columns: 1fr 1.4fr 1fr` with areas Facilities, Signals, Detail. Narrow viewports use one column with the order Signals, Facilities, Detail through `grid-template-areas`. Each region is a `section` with an `h2` heading. The Detail region shows "Detail panel comes next." in muted text.

## Data Models

`FacilityCell` and `QueueCard` above are the only new models. `Signal` and `Dataset` come from core and synth types.

## Error Handling

- Selectors never throw. Unknown facility ids in signals are ignored by `facilityCells`. A null `periodsOfStock` gives "n/a".
- A null previous list gives a count of 0, so a reset never announces.
- Components receive validated data from selectors and have no error paths.

## Open Questions

1. Text for null periods of stock: "n/a" or an em dash? Recommended: "n/a", because screen readers read it clearly. (recommended, accepted by default)
2. Where does the previous signal list live? Recommended: in the hook as `previousSim`, set on period changes and cleared on reset, with signals derived by the existing `signalsFor`. (recommended, accepted by default)
3. Should hexes and cards be focusable no-op buttons now? Recommended: hexes are buttons (required), cards are list items until the detail panel exists. (recommended, accepted by default)
4. Hex badge content? Recommended: action count only, with advisory shown by a quiet outline and in the aria-label. (recommended, accepted by default)
5. Does stepping backward announce? Recommended: yes, relative to the list shown immediately before, so scrubbing back to a period with signals the previous period lacked announces them. A step back to a quieter period announces nothing. This follows requirement 7.7. (recommended, new)
6. How is a repeated Signal_Key counted? Recommended: each occurrence counts, which keeps the count at most the current length. Core emits one signal per key, so the case does not occur in practice. (recommended, new)
7. Is the announcement visually hidden? Recommended: yes, using a visually hidden class, since the queue already shows the signals. (recommended, new)
8. Hex label text: facility `label` if present, otherwise `id`? Recommended: yes, as in requirement 1.4. The brief's "F03" style depends on the generator's labels. (recommended, new)

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Facility cells partition the signals

For any Dataset facility list (unique ids) and any signal list that may contain unknown facility ids, `facilityCells` returns one cell per Dataset facility in Dataset order, every count is a non-negative integer, and the sum of action counts and the sum of advisory counts equal the number of input Signals with a known facilityId and tier action or advisory respectively.

**Validates: Requirements 1.1, 1.2, 1.3, 1.5, 1.6**

### Property 2: Hex label reports the counts

For any label and any non-negative action and advisory counts, `hexLabel` starts with "Facility {label}", contains "no signals" exactly when both counts are 0, contains "{n} action signal" followed by "s" exactly when n is not 1 whenever n is above 0, and contains the matching advisory phrase whenever m is above 0.

**Validates: Requirements 2.1, 2.2, 2.3, 2.4**

### Property 3: Queue cards preserve order and carry labels

For any signal list, `queueCards` returns a list of the same length whose i-th card holds a signal equal to the i-th input Signal, with a non-empty kind label, a tier label of "ACTION" or "ADVISORY" matching the tier, and a stock text of "n/a" exactly when periodsOfStock is null and otherwise ending in " periods".

**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6**

### Property 4: New-signal count is bounded and consistent

For any current and previous signal lists, `newSignalCount` returns an integer from 0 to the current length, returns 0 when the current list equals the previous list or the previous list is null, returns the current length when the previous list is empty, and returns the same value when the previous list is reordered.

**Validates: Requirements 7.1, 7.2**

## Testing Strategy

- Property tests with fast-check, 100 runs each, in `src/opsroom/selectors.property.test.ts`. Generators build Signal arrays directly (small id pools so keys collide) and facility lists with unique ids. Tag format: **Feature: opsroom-panels, Property N: title**.
- Unit tests in `src/opsroom/selectors.test.ts` with explicit `vitest` imports: label fallback (1.4), kind and tier mapping (4.2, 4.3), `announcement` for 0, 1 and 3 (7.3, 7.4), `emptyMessage` (6.1), and a hook-independent check that `newSignalCount` of a signal list against itself is 0.
- No jsdom or testing-library. Components, the hook change, layout and styles (requirements 3, 5, 6.2, 6.3, 7.5 to 7.7, 8, 9) are verified by `npm run check` (test, build, lint) and review.
