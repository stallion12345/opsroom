# Implementation Plan: Opsroom Shell

## Overview

Four steps: theme and starter removal, scenarios with pure simulation functions, the hook, then the header and app wiring. Language is TypeScript. Follow the open-question recommendations in design.md (pending user confirmation). Do not change `src/core`, `src/synth`, `package.json`, `tsconfig*.json`, `vite.config.ts` or `eslint.config.js`, and add no dependencies. Conventions: strict TypeScript, no `any`, no semicolons, single quotes, 2-space indent, extensionless relative imports, `import type` for types, explicit `vitest` imports. Each top-level task ends with `npm run check` passing.

## Tasks

- [x] 1. Theme tokens and starter removal
  - [x] 1.1 Replace the Vite starter styles and content
    - Rewrite `src/index.css` with the Theme_Tokens as CSS variables, system font stack, base styles, `:focus-visible` ring, 44 px minimum targets and a `prefers-reduced-motion` rule
    - Empty `src/App.css` of starter rules (keep only shell layout rules if needed) and replace the starter content of `src/App.tsx` with a minimal placeholder component
    - Change the import in `src/main.tsx` from `./App.tsx` to `./App`
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7_

  - [x] 1.2 Verify the task
    - Run `npm run check` and confirm test, build and lint pass
    - _Requirements: 6.5_

- [x] 2. Scenarios and pure simulation functions
  - [x] 2.1 Implement `src/opsroom/scenarios.ts`
    - Define `ScenarioId`, `Scenario`, `scenarios` (five presets with plain-text labels), `seeds` (101..120) and `synthConfigFor` using `buildSynthConfig` overrides
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 6.2_

  - [x] 2.2 Implement `src/opsroom/simulation.ts`
    - Implement `Simulation`, `initSimulation`, `advanceTo`, `signalsFor`, `lastPeriod` and a `pad3` helper, using only the allowed core and synth imports
    - _Requirements: 2.7, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 6.1, 6.3_

  - [x] 2.3 Write property test for simulation invariants
    - **Property 1: Simulation invariants over action sequences**
    - 20 runs; memoize Datasets per (scenario, seed); generate action sequences of step, scrubTo, setSeed and setScenario
    - **Validates: Requirements 3.2, 3.3, 3.4, 3.5, 3.6**

  - [x] 2.4 Write property test for reset on seed or scenario change
    - **Property 2: Seed or scenario change resets**
    - 20 runs
    - **Validates: Requirements 3.1, 3.7**

  - [x]* 2.5 Write unit tests for scenarios and helpers
    - Check each preset's fault counts, the default 12 x 4 x 90 grid, labels, the seed list and `pad3`
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 2.7_

  - [x] 2.6 Verify the task
    - Run `npm run check` and confirm test, build and lint pass
    - _Requirements: 6.5_

- [x] 3. Implement the `useSimulation` hook
  - [x] 3.1 Implement `src/opsroom/useSimulation.ts`
    - Use `useReducer` for `{ sim, playing, speed }`; expose the values and actions listed in design.md; compute signals once per current period with `useMemo`
    - Run the playback timer in a `useEffect` keyed on `playing` and `speed` with a 500 ms base tick divided by speed; stop at the last period; clear the interval on cleanup; pause on `setScenario` and `setSeed`; ignore seeds outside the list
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7_

  - [x] 3.2 Verify the task
    - Run `npm run check` and confirm test, build and lint pass
    - _Requirements: 6.5_

- [x] 4. Header and app shell wiring
  - [x] 4.1 Implement `src/opsroom/Header.tsx`
    - Render the title "OPSROOM", "LGA demo", the always-visible Synthetic_Label, labelled Scenario select, Seed select (default 101), Play/Pause toggle, Step button, Speed select (1x, 2x, 4x), scrubber (0 to Last_Period) and the "Period NNN / MMM" display, all from plain props
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8_

  - [x] 4.2 Wire `src/App.tsx`
    - Call `useSimulation`, pass plain props to `Header`, and render the Placeholder_Area stating that the panels come next with no alert styling
    - _Requirements: 2.9, 4.1, 6.3_

  - [x] 4.3 Final verification
    - Run `npm run check` and confirm test, build and lint pass; confirm no files outside `src/index.css`, `src/App.tsx`, `src/App.css`, `src/main.tsx` and `src/opsroom/` changed
    - _Requirements: 6.4, 6.5_

## Notes

- Tasks marked with `*` are optional unit or property tests.
- Property tests use 20 runs because each case generates a full default-grid Dataset.
- One default-grid `signalsAt` call takes about 4 ms, so computing it once per render of the current period is acceptable.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1"] },
    { "id": 1, "tasks": ["1.2", "2.2"] },
    { "id": 2, "tasks": ["2.3", "2.4", "2.5", "3.1"] },
    { "id": 3, "tasks": ["2.6", "3.2", "4.1"] },
    { "id": 4, "tasks": ["4.2"] },
    { "id": 5, "tasks": ["4.3"] }
  ]
}
```

