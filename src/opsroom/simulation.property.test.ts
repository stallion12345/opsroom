import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { defaultConfig } from '../core/config'
import { emptyState, ingest, signalsAt } from '../core/index'
import type { State } from '../core/types'
import { generate } from '../synth/generate'
import { seeds, scenarios, synthConfigFor } from './scenarios'
import type { ScenarioId } from './scenarios'
import { advanceTo, initSimulation, lastPeriod, signalsFor, step } from './simulation'
import type { Simulation } from './simulation'

const initCache = new Map<string, Simulation>()

// Initial simulations are immutable, so one per (scenario, seed) is shared.
const cachedInit = (seed: number, scenario: ScenarioId): Simulation => {
  const key = `${scenario}:${String(seed)}`
  const hit = initCache.get(key)
  if (hit !== undefined) return hit
  const sim = initSimulation(seed, scenario)
  initCache.set(key, sim)
  return sim
}

type Action =
  | { readonly kind: 'step' }
  | { readonly kind: 'scrubTo'; readonly target: number }
  | { readonly kind: 'setSeed'; readonly seed: number }
  | { readonly kind: 'setScenario'; readonly scenario: ScenarioId }

const scenarioIds = scenarios.map((s) => s.id)

const actionArb: fc.Arbitrary<Action> = fc.oneof(
  { weight: 4, arbitrary: fc.constant<Action>({ kind: 'step' }) },
  {
    weight: 4,
    arbitrary: fc
      .oneof(
        fc.integer({ min: -10, max: 100 }),
        fc.double({ min: -10, max: 100, noNaN: true }),
        fc.constantFrom(Number.NaN, Infinity, -Infinity),
      )
      .map((target): Action => ({ kind: 'scrubTo', target })),
  },
  {
    weight: 1,
    arbitrary: fc
      .constantFrom(...seeds)
      .map((seed): Action => ({ kind: 'setSeed', seed })),
  },
  {
    weight: 1,
    arbitrary: fc
      .constantFrom(...scenarioIds)
      .map((scenario): Action => ({ kind: 'setScenario', scenario })),
  },
)

// Per-action checks that are cheap; signals are compared at the end.
const checkCheap = (sim: Simulation, highest: number): void => {
  expect(sim.period).toBeGreaterThanOrEqual(0)
  expect(sim.period).toBeLessThanOrEqual(lastPeriod(sim))
  expect(Number.isInteger(sim.period)).toBe(true)
  expect(sim.ingestedThrough).toBe(highest)
  expect(sim.period).toBeLessThanOrEqual(sim.ingestedThrough)
}

const referenceState = (sim: Simulation): State => {
  let state = emptyState()
  for (const r of sim.dataset.reports) {
    if (r.period <= sim.ingestedThrough) {
      state = ingest(state, r, defaultConfig)
    }
  }
  return state
}

describe('simulation properties', () => {
  // Feature: opsroom-shell, Property 1: Simulation invariants over action sequences
  // **Validates: Requirements 3.2, 3.3, 3.4, 3.5, 3.6**
  it(
    'keeps ingestion, clamping and signals consistent over action sequences',
    () => {
      fc.assert(
        fc.property(
          fc.constantFrom(...scenarioIds),
          fc.constantFrom(...seeds),
          fc.array(actionArb, { minLength: 0, maxLength: 25 }),
          (scenario, seed, actions) => {
            let sim = cachedInit(seed, scenario)
            let highest = 0
            checkCheap(sim, highest)
            for (const action of actions) {
              switch (action.kind) {
                case 'step':
                  sim = step(sim)
                  highest = Math.max(highest, sim.period)
                  break
                case 'scrubTo':
                  sim = advanceTo(sim, action.target)
                  highest = Math.max(highest, sim.period)
                  break
                case 'setSeed':
                  sim = cachedInit(action.seed, sim.scenario)
                  highest = 0
                  break
                case 'setScenario':
                  sim = cachedInit(sim.seed, action.scenario)
                  highest = 0
                  break
              }
              checkCheap(sim, highest)
            }
            const expected = signalsAt(
              referenceState(sim),
              sim.period,
              defaultConfig,
            )
            expect(signalsFor(sim)).toEqual(expected)
          },
        ),
        { numRuns: 20 },
      )
    },
    60_000,
  )

  // Feature: opsroom-shell, Property 2: Seed or scenario change resets
  // **Validates: Requirements 3.1, 3.7**
  it(
    'resets to period 0 with only period 0 ingested on seed or scenario change',
    () => {
      fc.assert(
        fc.property(
          fc.constantFrom(...scenarioIds),
          fc.constantFrom(...seeds),
          fc.integer({ min: 0, max: 100 }),
          fc.constantFrom(...seeds),
          fc.constantFrom(...scenarioIds),
          (scenario, seed, target, newSeed, newScenario) => {
            const advanced = advanceTo(cachedInit(seed, scenario), target)
            expect(advanced.period).toBeGreaterThanOrEqual(0)

            const reset = initSimulation(newSeed, newScenario)
            expect(reset.period).toBe(0)
            expect(reset.ingestedThrough).toBe(0)
            expect(reset.seed).toBe(newSeed)
            expect(reset.scenario).toBe(newScenario)
            expect(reset.dataset).toEqual(
              generate(newSeed, synthConfigFor(newScenario)),
            )

            let expectedState = emptyState()
            for (const r of reset.dataset.reports) {
              if (r.period === 0) {
                expectedState = ingest(expectedState, r, defaultConfig)
              }
            }
            expect(reset.state).toEqual(expectedState)
            expect(signalsFor(reset)).toEqual(
              signalsAt(expectedState, 0, defaultConfig),
            )
          },
        ),
        { numRuns: 20 },
      )
    },
    60_000,
  )
})
