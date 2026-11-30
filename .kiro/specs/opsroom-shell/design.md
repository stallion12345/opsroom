# Design Document

## Overview

The shell adds theme tokens, a header, a pure simulation module, scenario presets and a thin `useSimulation` hook under `src/opsroom`. It reads `src/core` and `src/synth` only through the allowed imports and computes nothing itself. Language: TypeScript (strict). No code is written in this spec stage.

## Architecture

```
App.tsx -> Header (plain props) + Placeholder_Area
   |
useSimulation.ts  (useReducer + timer effect)
   |
simulation.ts     (pure: initSimulation, advanceTo, ...)
   |            |
scenarios.ts   core: emptyState, ingest, signalsAt, defaultConfig
   |
synth: generate, buildSynthConfig, defaultSynthConfig
```

Files: `src/index.css` (tokens, base styles), `src/App.tsx`, `src/App.css` (removed or reduced to shell layout), `src/main.tsx` (import `./App`), `src/opsroom/{scenarios,simulation,useSimulation}.ts`, `src/opsroom/Header.tsx`.

## Components and Interfaces

```ts
// scenarios.ts
export type ScenarioId = 'calm' | 'demandSurge' | 'delayedResupply' | 'silentFacility' | 'oneOffSpike'
export type Scenario = { readonly id: ScenarioId; readonly label: string; readonly overrides: Partial<SynthConfig> }
export const scenarios: ReadonlyArray<Scenario>
export const seeds: ReadonlyArray<number> // 101..120
export const synthConfigFor: (id: ScenarioId) => SynthConfig // buildSynthConfig(overrides)

// simulation.ts (pure, no React, no timers)
export type Simulation = {
  readonly scenario: ScenarioId
  readonly seed: number
  readonly dataset: Dataset
  readonly period: number          // Current_Period, 0..Last_Period
  readonly ingestedThrough: number // highest ingested period
  readonly state: State
}
export const initSimulation: (seed: number, scenario: ScenarioId) => Simulation
export const advanceTo: (sim: Simulation, period: number) => Simulation // clamps; ingests only forward
export const signalsFor: (sim: Simulation) => ReadonlyArray<Signal> // signalsAt(sim.state, sim.period, defaultConfig)
export const lastPeriod: (sim: Simulation) => number
```

`advanceTo` clamps the request to `0..lastPeriod` (non-integers are floored, NaN becomes the current period). Forward moves ingest the reports of each missing period in ascending order. Reports are grouped by period once per Dataset (a lookup built in `initSimulation`, or a filter by period) so that no per-step re-sorting is needed. Backward moves keep `state` and `ingestedThrough` and only change `period`. Changing seed or scenario calls `initSimulation`.

```ts
// useSimulation.ts
export type UseSimulation = {
  period: number; periodCount: number; signals: ReadonlyArray<Signal>
  dataset: Dataset; playing: boolean; speed: 1 | 2 | 4
  scenario: ScenarioId; seed: number
  play(): void; pause(): void; step(): void; setSpeed(s: 1 | 2 | 4): void
  scrubTo(p: number): void; setScenario(id: ScenarioId): void; setSeed(n: number): void
}
```

The hook keeps `{ sim, playing, speed }` in `useReducer`. A `useEffect` keyed on `playing` and `speed` runs `setInterval` with `BASE_TICK_MS / speed` (base 500 ms) that dispatches a step. The reducer sets `playing` to false when a step lands on the last period, and `play` at the last period is a no-op. The effect cleanup clears the interval, which covers unmount. Signals are computed once per render of the current period with `useMemo` on `sim` (about 4 ms per default-grid call).

`Header.tsx` takes plain props (values and callbacks). The period display is `Period ${pad3(period)} / ${pad3(periodCount)}` using the 0-based index. Controls are native `select`, `button` and `input type="range"` elements, each with a `label` or `aria-label`, so keyboard operation comes from the platform. The Play/Pause button uses `aria-pressed` and a text label. The Synthetic_Label is rendered unconditionally in the Header. The Placeholder_Area is a `main` element with muted text and no alert colors.

CSS: tokens as `--bg`, `--panel`, `--border`, `--text`, `--muted`, `--action`, `--advisory`, `--calm` on `:root`. Controls use `min-height: 44px` and `min-width: 44px`. `:focus-visible` draws a 2 px outline in `--calm` with an offset. `@media (prefers-reduced-motion: reduce)` sets animation and transition durations to near zero. Text uses `--text` or `--muted` on `--bg` or `--panel`; all four pairings exceed 4.5:1.

## Data Models

`Simulation` above is the only new model. `Dataset`, `State`, `Signal` and `SynthConfig` come from core and synth types.

## Error Handling

- `advanceTo` never throws for out-of-range or non-finite periods; it clamps.
- Seeds come from the fixed list 101..120, and presets are valid, so `generate` and `buildSynthConfig` do not throw for UI-driven input. The `setSeed` action ignores values outside the list.
- `ingest` already returns the unchanged state for invalid or duplicate reports; the shell relies on that.

## Open Questions

1. Period display base: show the 0-based index, or 1-based? Recommended: 0-based index padded to 3 digits over periodCount, matching the brief's "042 / 090". (pending user confirmation)
2. Base tick interval at 1x? Recommended: 500 ms, so 4x runs at 125 ms and a full run takes about 45 s at 1x. (pending user confirmation)
3. Should pressing Play at the last period restart from 0? Recommended: no; Play does nothing at the last period and the user scrubs back. (pending user confirmation)
4. Should the Scenario and Seed selects keep their value when playing? Recommended: changing either pauses and resets to period 0, as stated in requirement 4.6. (pending user confirmation)

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Simulation invariants over action sequences

For any scenario, any seed in 101..120 and any sequence of step, scrubTo, setSeed and setScenario actions applied to the pure Simulation, the ingested periods are exactly 0 through the highest period reached since the last reset, the current period stays within 0..Last_Period, and the signals equal `signalsAt` of a state built by ingesting only the reports with period at most the highest ingested period, read at the current period.

**Validates: Requirements 3.2, 3.3, 3.4, 3.5, 3.6**

### Property 2: Seed or scenario change resets

For any Simulation at any period, any new seed in 101..120 and any scenario, changing the seed or scenario yields a Simulation at period 0 with only period 0 ingested and a Dataset equal to `generate(seed, synthConfigFor(scenario))`.

**Validates: Requirements 3.1, 3.7**

Tests run 20 cases each because every case generates a full default-grid Dataset. Example-based unit tests cover the five preset fault counts, the default grid, the labels and the period padding helper (requirements 5.1 to 5.7, 2.7). Requirements 1, 2 and 4 and 6 are verified by `npm run check` and review, since the repository has no DOM test environment.

## Testing Strategy

- Property tests with fast-check, 20 runs each, in `src/opsroom/simulation.property.test.ts`. Datasets are memoized per (scenario, seed) inside the test file to keep the suite fast. Tag format: **Feature: opsroom-shell, Property N: title**.
- Unit tests in `src/opsroom/scenarios.test.ts` and `src/opsroom/simulation.test.ts` with explicit `vitest` imports.
- No jsdom or testing-library; the hook and Header are covered by build, lint and type checks.
