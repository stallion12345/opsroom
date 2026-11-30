# Implementation Plan: Opsroom Panels

## Overview

Four steps: pure selectors, the hook change, the panel components with styles, then App wiring. Language is TypeScript. Follow the open-question recommendations in design.md (recommended, accepted by default). Do not change `src/core`, `src/synth`, `package.json`, `tsconfig*.json`, `vite.config.ts` or `eslint.config.js`, and add no dependencies. Conventions: strict TypeScript, no `any`, no semicolons, single quotes, 2-space indent, extensionless relative imports, `import type` for types, explicit `vitest` imports, and `.tsx` files export components only. Components do no grouping, counting, sorting or label building. Each top-level task ends with `npm run check` passing.

## Tasks

- [x] 1. Pure selectors
  - [x] 1.1 Implement `src/opsroom/selectors.ts`
    - Define `FacilityCell` and `QueueCard`, and implement `facilityCells`, `hexLabel`, `queueCards`, `newSignalCount`, `announcement` and `emptyMessage` as described in design.md, importing `pad3` from `./simulation` and types only from core and synth
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 2.1, 2.2, 2.3, 2.4, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 6.1, 7.1, 7.2, 7.3, 7.4, 9.2_

  - [x] 1.2 Write property test for facility cells
    - **Property 1: Facility cells partition the signals**
    - 100 runs; generate unique-id facility lists and Signal arrays with some unknown facility ids
    - **Validates: Requirements 1.1, 1.2, 1.3, 1.5, 1.6**

  - [x] 1.3 Write property test for hex labels
    - **Property 2: Hex label reports the counts**
    - 100 runs
    - **Validates: Requirements 2.1, 2.2, 2.3, 2.4**

  - [x] 1.4 Write property test for queue cards
    - **Property 3: Queue cards preserve order and carry labels**
    - 100 runs
    - **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6**

  - [x] 1.5 Write property test for new-signal count
    - **Property 4: New-signal count is bounded and consistent**
    - 100 runs; use small id pools so keys collide
    - **Validates: Requirements 7.1, 7.2**

  - [x]* 1.6 Write unit tests for selectors
    - Check label fallback, kind and tier label mapping, `announcement` for 0, 1 and 3, and `emptyMessage`
    - _Requirements: 1.4, 4.2, 4.3, 6.1, 7.3, 7.4_

  - [x] 1.7 Verify the task
    - Run `npm run check` and confirm test, build and lint pass
    - _Requirements: 9.5_

- [x] 2. Hook change for the previous signal list
  - [x] 2.1 Add `previousSignals` to `src/opsroom/useSimulation.ts`
    - Add `previousSim: Simulation | null` to the reducer state; set it to the old `sim` in `moveTo` when the period changed, keep it when unchanged, and set it to null in `setScenario` and `setSeed`
    - Return `previousSignals` from a `useMemo` over `signalsFor(previousSim)`, or null; extend `UseSimulation`
    - _Requirements: 7.6, 7.7, 9.3_

  - [x] 2.2 Verify the task
    - Run `npm run check` and confirm test, build and lint pass
    - _Requirements: 9.5_

- [x] 3. Panel components and styles
  - [x] 3.1 Implement `KindShape.tsx` and `Announcer.tsx`
    - `KindShape`: aria-hidden inline SVG with the five Kind_Shapes using `currentColor`
    - `Announcer`: always-mounted visually hidden `div` with `aria-live="polite"` and `role="status"`
    - _Requirements: 5.3, 7.5_

  - [x] 3.2 Implement `FacilityGrid.tsx`
    - Render one `button` per cell with `aria-label`, visible label, and an action-count badge only when the action count is above 0; set `hex-action`, `hex-advisory` or `hex-calm` classes; no click handler
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.11, 9.1_

  - [x] 3.3 Implement `SignalQueue.tsx`
    - Render an `ol` of cards in the given order with kind label, shape, tier label, facility, commodity, stock text and raised period; render the empty text in muted style when the list is empty; cards are `li` elements
    - _Requirements: 5.1, 5.2, 5.3, 5.6, 5.7, 6.1, 6.2, 6.3, 9.1_

  - [x] 3.4 Add panel styles to `src/App.css`
    - Hexagon shape, calm, advisory outline and action pulse (about 1.2 s) styles; static 3 px ring for the action hex under `prefers-reduced-motion: reduce`; solid action and dashed advisory card borders; 44 px minimum targets; visually hidden class; layout grid with three columns on wide viewports and Signals, Facilities, Detail stacking on narrow viewports; use Theme_Tokens only
    - _Requirements: 3.6, 3.7, 3.8, 3.9, 3.10, 5.4, 5.5, 8.2, 8.3_

  - [x] 3.5 Verify the task
    - Run `npm run check` and confirm test, build and lint pass
    - _Requirements: 9.5_

- [x] 4. Wire the Shell
  - [x] 4.1 Update `src/App.tsx`
    - Call `facilityCells`, `queueCards`, `newSignalCount`, `announcement` and `emptyMessage` with hook output and pass results as plain props; render `Announcer`, a `main` with Facilities and Signals `section` regions with `h2` headings, and the Detail placeholder stating the detail panel comes next without alert styling
    - _Requirements: 7.5, 7.6, 7.7, 8.1, 8.4, 8.5, 8.6, 9.1, 9.3_

  - [x] 4.2 Final verification
    - Run `npm run check` and confirm test, build and lint pass; confirm no files outside `src/opsroom/`, `src/App.tsx` and `src/App.css` changed
    - _Requirements: 9.4, 9.5_

## Notes

- Tasks marked with `*` are optional unit tests.
- Selector property tests use generated Signal arrays instead of full Datasets, so 100 runs stay fast.
- There is no DOM test environment; components are verified by build, lint, types and review.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "1.4", "1.5", "1.6", "2.1", "3.1"] },
    { "id": 2, "tasks": ["1.7", "2.2", "3.2", "3.3"] },
    { "id": 3, "tasks": ["3.4"] },
    { "id": 4, "tasks": ["3.5", "4.1"] },
    { "id": 5, "tasks": ["4.2"] }
  ]
}
```
