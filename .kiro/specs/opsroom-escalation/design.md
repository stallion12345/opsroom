# Design Document: opsroom-escalation

## Overview

This feature wires the existing pure `escalate` function into the Opsroom React layer, with zero changes to `src/core` or `src/synth`. Three files change under `src/opsroom`:

- `simulation.ts` or `useSimulation.ts` — add an `Escalation_History` array and an `Ack_List` array to the hook's state, appended to as periods are ingested and as acknowledgements happen.
- `selectors.ts` — add an `escalationView` selector that calls `escalate` with the filtered History/Acks, and a `selectedEscalation` selector that picks the one result matching the current selection.
- `detail.ts` + `DetailPanel.tsx` — add a pure view-model function that turns an `EscalationResult | null` into display strings and a button state, and render it.

Language: TypeScript (strict, no `any`), matching the existing codebase exactly (no semicolons, single quotes, 2-space indent, extensionless relative imports, `import type` for types).

## Architecture

```
useSimulation (reducer state)
  ├── sim: Simulation              (unchanged fields)
  ├── escalationHistory: Observation[]   (new)
  └── ackList: AckEvent[]                (new)
        │
        ▼
selectors.ts
  escalationView(escalationHistory, ackList, period, config?) -> EscalationResult[]
  selectedEscalation(view, selection, signals) -> EscalationResult | null
        │
        ▼
detail.ts
  escalationViewModel(result: EscalationResult | null) -> EscalationViewModel
        │
        ▼
DetailPanel.tsx  (renders EscalationViewModel, calls onAcknowledge)
```

`App.tsx` passes `onAcknowledge` down from `useSimulation`'s `acknowledge` action, mirroring how `select` is already threaded through.

## Components and Interfaces

### `useSimulation.ts` / `HookState`

```ts
export type HookState = {
  readonly sim: Simulation
  readonly previousSim: Simulation | null
  readonly playing: boolean
  readonly speed: Speed
  readonly selection: Selection
  readonly escalationHistory: ReadonlyArray<Observation>
  readonly ackList: ReadonlyArray<AckEvent>
}
```

`Observation` and `AckEvent` are imported as types from `../core/escalation`.

New action:

```ts
type Action =
  | ... // existing actions unchanged
  | { readonly type: 'acknowledge'; readonly signalKey: string }
```

`init()` seeds `escalationHistory` with one Observation for period 0 (`{ period: 0, signals: signalsFor(sim) }`) and `ackList` with `[]`, mirroring `initSimulation`'s eager ingestion of period 0.

A helper, `appendObservations(history, sim, fromPeriodExclusive, toPeriodInclusive)`, builds the Observations for any newly ingested periods by calling `signalsFor` on the simulation state *as of* each of those periods. Because `Simulation` only exposes the state after ingesting through `sim.ingestedThrough`, and `signalsFor` reads `sim.state` at `sim.period`, the hook computes each intermediate Observation using `advanceTo` internally one period at a time when periods are skipped (e.g., scrubbing from period 2 directly to period 9 after a seed change) — same approach `simulation.ts`'s own `advanceTo` already uses for ingestion. This keeps the signal computation identical to what `signalsFor` would produce if the user had stepped through those periods one at a time, because signal computation only depends on `state` and `period`, not on how many steps were taken to reach them.

`moveTo(state, target)` is extended:

```ts
const moveTo = (state: HookState, target: number): HookState => {
  const sim = advanceTo(state.sim, target)
  const atEnd = sim.period >= lastPeriod(sim)
  const previousSim =
    sim.period !== state.sim.period ? state.sim : state.previousSim
  const escalationHistory = growHistory(state.escalationHistory, sim, state.sim.ingestedThrough)
  return {
    ...state,
    sim,
    previousSim,
    escalationHistory,
    playing: atEnd ? false : state.playing,
  }
}
```

`growHistory(history, sim, previousIngestedThrough)` appends one Observation per period in `(previousIngestedThrough, sim.ingestedThrough]` that is not already the last entry's period (guards against a no-op `advanceTo` call), computed by re-deriving the state at each intermediate period via the same `ingestAll` loop `simulation.ts` already performs inside `advanceTo`. In practice this is implemented by exposing a small pure helper from `simulation.ts` is avoided (no core changes needed; `simulation.ts` is in `src/opsroom`, not `src/core`, so it may be extended) — add a non-exported helper `statesThrough` inside `simulation.ts` that yields the `Simulation` after each newly ingested period, reusing the existing `ingestAll`/`byPeriod` fields already on `Simulation`. `useSimulation.ts` calls this helper to build one Observation per newly ingested period without duplicating ingestion logic.

Reducer changes:

```ts
case 'setScenario':
  return {
    ...state,
    playing: false,
    previousSim: null,
    selection: null,
    sim: initSimulation(state.sim.seed, action.scenario),
    escalationHistory: initialHistory(initSimulation(state.sim.seed, action.scenario)),
    ackList: [],
  }
case 'setSeed':
  if (!seeds.includes(action.seed)) return state
  return {
    ...state,
    playing: false,
    previousSim: null,
    selection: null,
    sim: initSimulation(action.seed, state.sim.scenario),
    escalationHistory: initialHistory(initSimulation(action.seed, state.sim.scenario)),
    ackList: [],
  }
case 'acknowledge':
  return {
    ...state,
    ackList: [...state.ackList, { type: 'ack', signalKey: action.signalKey, period: state.sim.period } as const],
  }
```

(The double `initSimulation` call in `setScenario`/`setSeed` is folded into a single local `const next = initSimulation(...)` in the actual implementation to avoid recomputation; shown twice above only for clarity of which value feeds which field.)

`UseSimulation` gains:

```ts
escalationHistory: ReadonlyArray<Observation>
ackList: ReadonlyArray<AckEvent>
acknowledge(signalKey: string): void
```

returned from the hook alongside the existing fields, with `acknowledge` built via `useCallback` like `select`.

### `selectors.ts`

```ts
import { escalate, signalKey as buildSignalKey } from '../core/escalation'
import type { AckEvent, EscalationResult, Observation } from '../core/escalation'
import { defaultConfig } from '../core/config'

export const escalationView = (
  history: ReadonlyArray<Observation>,
  acks: ReadonlyArray<AckEvent>,
  period: number,
): ReadonlyArray<EscalationResult> =>
  escalate(
    history.filter((o) => o.period <= period),
    acks.filter((a) => a.period <= period),
    period,
    defaultConfig,
  )

export const selectedEscalation = (
  view: ReadonlyArray<EscalationResult>,
  resolved: ResolvedSelection | null,
): EscalationResult | null => {
  if (resolved === null || resolved.signal === null) return null
  const key = buildSignalKey(resolved.signal)
  return view.find((r) => r.signalKey === key) ?? null
}
```

`ResolvedSelection` is imported as a type from `./detail` (already defined there). `selectedEscalation` takes the already-resolved signal (from `detail.ts`'s `resolveSelection`) rather than the raw `Selection`, avoiding a second signal lookup.

This is the only place in `src/opsroom` that imports `escalate` — `App.tsx` and `DetailPanel.tsx` never import it.

### `detail.ts`

Add a pure view-model function so `DetailPanel.tsx` never branches on raw `EscalationResult` fields:

```ts
export type EscalationViewModel = {
  readonly stateLabel: 'Open' | 'Acknowledged' | 'Resolved'
  readonly levelLabel: 'LGA logistics officer' | 'State store officer'
  readonly overdueLabel: string | null
  readonly canAcknowledge: boolean
}

const STATE_LABELS: Readonly<Record<LifecycleState, EscalationViewModel['stateLabel']>> = {
  open: 'Open',
  acknowledged: 'Acknowledged',
  resolved: 'Resolved',
}

const LEVEL_LABELS: Readonly<Record<Level, EscalationViewModel['levelLabel']>> = {
  0: 'LGA logistics officer',
  1: 'State store officer',
}

export const escalationViewModel = (
  result: EscalationResult | null,
): EscalationViewModel | null => {
  if (result === null) return null
  return {
    stateLabel: STATE_LABELS[result.state],
    levelLabel: LEVEL_LABELS[result.level],
    overdueLabel: result.overdue ? 'Overdue' : null,
    canAcknowledge: result.state === 'open',
  }
}
```

`LifecycleState` and `Level` are imported as types from `../core/escalation`.

`detailContent`'s signature gains the resolved `EscalationResult | null` so `DetailContent` carries an `escalation: EscalationViewModel | null` field alongside the existing `facts`, `why`, etc. The existing `stockFacts` "Escalation: not built yet" row is replaced — see Open Questions resolution below.

### `DetailPanel.tsx`

```tsx
export type DetailPanelProps = {
  readonly content: DetailContent | null
  readonly emptyText: string
  readonly onAcknowledge: (signalKey: string) => void
}
```

Renders, when `content.escalation !== null`:

```tsx
<div className="detail-escalation">
  <p className="detail-escalation-state">
    State: {content.escalation.stateLabel} — Level: {content.escalation.levelLabel}
    {content.escalation.overdueLabel !== null && (
      <span className="detail-overdue"> — {content.escalation.overdueLabel}</span>
    )}
  </p>
  <button
    type="button"
    className="ack-button"
    disabled={!content.escalation.canAcknowledge}
    onClick={() => onAcknowledge(content.signalKey)}
  >
    {content.escalation.canAcknowledge ? 'Acknowledge' : content.escalation.stateLabel}
  </button>
</div>
```

`content.signalKey` is added to `DetailContent` (the Signal_Key of the resolved signal, or `''`/omitted when there is none — the button is only rendered when `content.escalation !== null`, which already implies a resolved signal existed when the view was computed, so `signalKey` is always meaningful in that branch).

CSS: a new `.ack-button` rule in `App.css` reuses the existing `.hw`/`.toggle` button pattern (`min-height: 44px`, `min-width: 44px`, visible border, CRT monospace font) and a `.ack-button:focus-visible` rule matching the existing `.hex:focus-visible` pattern (`outline: 2px dashed var(--calm); outline-offset: 3px;`). `.detail-overdue` uses bold text plus the existing `--action` color variable, never color alone (the word "Overdue" itself is the primary signal).

### `App.tsx`

Wires `sim.escalationHistory`, `sim.ackList`, `sim.acknowledge`, and passes `selectedEscalation(escalationView(...), resolved)` into `detailContent`, and `sim.acknowledge` into `DetailPanel`'s `onAcknowledge`.

## Data Models

No new persisted data models. Reused types from `src/core/escalation.ts`: `Observation`, `AckEvent`, `EscalationResult`, `LifecycleState`, `Level`, and the exported `signalKey` function. No type in `src/core` is modified.

## Error Handling

- `escalate` already never throws (per its own spec); the selector passes its filtered arrays straight through and does not add defensive try/catch.
- `acknowledge(signalKey)` is only ever invoked by the Acknowledge button, which is only rendered when a `Selected_Escalation` with `state === 'open'` exists, so a stray call with an unknown `signalKey` cannot happen from the UI; if it did, `escalate` ignores an `AckEvent` with an unmatched `signalKey` per its own R4.1, so no error path is needed in the interface.
- Scenario/seed change always resets `escalationHistory` and `ackList` atomically with `sim`, so there is no intermediate state where `sim.period` is 0 but `escalationHistory` still holds stale, later-period Observations.

## Open Questions Resolution (from requirements.md Decisions)

Design follows all four recommended defaults as stated in requirements.md: Decision 1 (filter both History and Acks by `period <= Display_Period`), Decision 2 (Acks are never removed by scrubbing), Decision 3 (Acknowledge enabled only in `open` state), Decision 4 (disabled button with a replaced label, not omitted). The existing "Escalation: not built yet" row in `stockFacts` (`detail.ts`) is removed now that real escalation state is shown in its own section; this is a direct consequence of this feature's scope and not a new open question.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: History has one entry per ingested period, strictly increasing, no duplicates

For any sequence of hook actions (step, scrubTo, setSeed, setScenario) applied starting from `init()`, the resulting `escalationHistory` has strictly increasing `period` values with no two entries sharing a `period`, and its length equals the number of distinct periods ingested so far (i.e., `sim.ingestedThrough + 1` immediately after any reset).

**Validates: Requirements 1.3, 1.4, 4.2**

### Property 2: Scrub consistency (selector matches filtered escalate)

For any `escalationHistory`, `ackList`, and `period`, calling `escalationView(escalationHistory, ackList, period)` returns a result deeply equal to calling `escalate` directly on `escalationHistory.filter(o => o.period <= period)` and `ackList.filter(a => a.period <= period)` with `currentPeriod = period`.

**Validates: Requirements 3.2, 4.1**

### Property 3: Scrubbing backward then forward preserves history and ack prefixes

For any sequence of hook actions that includes at least one scrub backward followed by a scrub forward to a previously ingested period, the `escalationHistory` and `ackList` after the forward scrub are deeply equal, entry for entry, to their state immediately before the backward scrub, for every period up to the previously reached `ingestedThrough`.

**Validates: Requirements 1.3, 4.2, 4.3**

### Property 4: Acknowledging appends exactly one well-formed ack and preserves prior acks

For any `HookState` and any `signalKey`, dispatching `{ type: 'acknowledge', signalKey }` produces a new `ackList` equal to the previous `ackList` with exactly one new entry appended, that entry being `{ type: 'ack', signalKey, period: sim.period }`, and every prior entry unchanged in value and order.

**Validates: Requirements 2.1, 2.2**

### Property 5: Reset clears history and acks

For any `HookState` reached by an arbitrary sequence of actions, dispatching `setScenario` or `setSeed` (with a seed in `seeds`) produces a new state whose `escalationHistory` is exactly one Observation for period 0 and whose `ackList` is empty.

**Validates: Requirements 1.5, 2.3**

### Property 6: Selector purity

For any two deeply-equal pairs of `(escalationHistory, ackList, period)`, `escalationView` returns deeply equal output on both calls, and neither call mutates its input arrays or their elements.

**Validates: Requirements 3.1, 3.2**

### Property 7: Selected escalation matches by signal key or is null

For any `escalationView` result and any resolved selection, `selectedEscalation` returns the unique element of the view whose `signalKey` equals the Signal_Key of the resolved signal when one exists, and returns `null` when the resolved selection is `null`, has no signal, or no element of the view matches.

**Validates: Requirements 3.3, 3.4**

## Testing Strategy

**Unit tests** (Vitest, `describe`/`it`/`expect` imported explicitly):
- `escalationViewModel`: one example per `(state, level, overdue)` combination that actually arises from `escalate`'s contract (open/level0/not-overdue, open/level1/overdue, acknowledged/level0/not-overdue, acknowledged/level1/overdue, resolved/level0/not-overdue, resolved/level1/not-overdue — resolved is never overdue per R7.3), asserting `stateLabel`, `levelLabel`, `overdueLabel`, and `canAcknowledge`.
- `escalationViewModel(null)` returns `null`.
- `selectedEscalation` with a `null` resolved selection and with a resolved selection whose `signal` is `null`.
- Reducer `acknowledge` action on a concrete `HookState` fixture.
- Reducer `setScenario`/`setSeed` reset on a concrete fixture with non-empty `escalationHistory`/`ackList`.

**Property tests** (`fast-check`, ≥ 100 runs each, tagged with feature name and property number):
- Properties 1–7 above, each as its own `it` block in `useSimulation` / `selectors` property test files, generating random action sequences (reusing the existing `actionArb` pattern from `simulation.property.test.ts`, extended with an `acknowledge` action) and random `(history, acks, period)` triples for Properties 2 and 6.
- No DOM test environment is configured, so all tests exercise the reducer (`HookState`/`Action`/the reducer function, exported for testing if not already) and the selector/view-model functions directly, never through rendered React output.
