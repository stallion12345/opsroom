import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { scenarios, seeds } from './scenarios'
import { advanceTo, initSimulation, signalsFor } from './simulation'
import { init, reducer } from './useSimulation'
import type { Action, HookState } from './useSimulation'

const scenarioIds = scenarios.map((s) => s.id)

const actionArb: fc.Arbitrary<Action> = fc.oneof(
  { weight: 4, arbitrary: fc.constant<Action>({ type: 'step' }) },
  {
    weight: 4,
    arbitrary: fc
      .oneof(
        fc.integer({ min: -10, max: 100 }),
        fc.double({ min: -10, max: 100, noNaN: true }),
        fc.constantFrom(Number.NaN, Infinity, -Infinity),
      )
      .map((period): Action => ({ type: 'scrubTo', period })),
  },
  { weight: 1, arbitrary: fc.constant<Action>({ type: 'play' }) },
  { weight: 1, arbitrary: fc.constant<Action>({ type: 'pause' }) },
  {
    weight: 1,
    arbitrary: fc
      .constantFrom<1 | 2 | 4>(1, 2, 4)
      .map((speed): Action => ({ type: 'setSpeed', speed })),
  },
  {
    weight: 1,
    arbitrary: fc
      .oneof(
        fc.constantFrom(...seeds),
        fc.integer({ min: -5, max: 500 }),
        fc.constantFrom(Number.NaN, Infinity),
      )
      .map((seed): Action => ({ type: 'setSeed', seed })),
  },
  {
    weight: 1,
    arbitrary: fc
      .constantFrom(...scenarioIds)
      .map((scenario): Action => ({ type: 'setScenario', scenario })),
  },
  {
    weight: 1,
    arbitrary: fc
      .string({ maxLength: 8 })
      .map((signalKey): Action => ({ type: 'acknowledge', signalKey })),
  },
)

const actionsArb = fc.array(actionArb, { minLength: 0, maxLength: 12 })

const run = (actions: ReadonlyArray<Action>): HookState =>
  actions.reduce(reducer, init())

describe('useSimulation reducer properties', () => {
  // Feature: opsroom-escalation, Property 1: History has one entry per ingested period, strictly increasing, no duplicates
  // **Validates: Requirements 1.3, 1.4, 4.2**
  it(
    'keeps escalationHistory as one strictly increasing entry per ingested period',
    () => {
      fc.assert(
        fc.property(actionsArb, (actions) => {
          const state = run(actions)
          const periods = state.escalationHistory.map((o) => o.period)
          const through = state.sim.ingestedThrough

          // Dataset starts at period 0, so history is exactly 0..ingestedThrough.
          expect(periods).toEqual(
            Array.from({ length: through + 1 }, (_, i) => i),
          )
          expect(new Set(periods).size).toBe(periods.length)
          expect(periods[0]).toBe(0)
          expect(periods[periods.length - 1]).toBe(through)
          for (let i = 1; i < periods.length; i++) {
            expect(periods[i]).toBeGreaterThan(periods[i - 1] ?? Infinity)
          }

          // Cross-check sample entries against a fresh simulation.
          const sample = new Set([
            0,
            Math.floor(through / 2),
            through,
          ])
          for (const p of sample) {
            const fresh = advanceTo(
              initSimulation(state.sim.seed, state.sim.scenario),
              p,
            )
            expect(state.escalationHistory[p]).toEqual({
              period: p,
              signals: signalsFor(fresh),
            })
          }
        }),
        { numRuns: 100 },
      )
    },
    120_000,
  )

  // Feature: opsroom-escalation, Property 3: Scrubbing backward then forward preserves history and ack prefixes
  // **Validates: Requirements 1.3, 4.2, 4.3**
  it(
    'preserves history and ack prefixes across a backward then forward scrub',
    () => {
      type MidOp =
        | { readonly kind: 'ack'; readonly signalKey: string }
        | { readonly kind: 'step' }

      const midOpArb: fc.Arbitrary<MidOp> = fc.oneof(
        fc
          .string({ maxLength: 8 })
          .map((signalKey): MidOp => ({ kind: 'ack', signalKey })),
        fc.constant<MidOp>({ kind: 'step' }),
      )

      fc.assert(
        fc.property(
          actionsArb,
          fc.nat(),
          fc.array(midOpArb, { minLength: 0, maxLength: 4 }),
          fc.nat(),
          fc.integer({ min: 1, max: 30 }),
          (prefix, qSeed, midOps, fSeed, extra) => {
            const start = run(prefix)
            fc.pre(start.sim.period > 0)

            const history = start.escalationHistory
            const acks = start.ackList
            const through = start.sim.ingestedThrough

            // Scrub backward to some q < period.
            const q = qSeed % start.sim.period
            let state = reducer(start, { type: 'scrubTo', period: q })
            expect(state.sim.period).toBe(q)
            expect(state.escalationHistory).toEqual(history)

            // Acknowledge / step, staying within the previously ingested range.
            for (const op of midOps) {
              if (op.kind === 'ack') {
                state = reducer(state, {
                  type: 'acknowledge',
                  signalKey: op.signalKey,
                })
              } else if (state.sim.period < through) {
                state = reducer(state, { type: 'step' })
              }
            }
            expect(state.sim.ingestedThrough).toBe(through)
            expect(state.escalationHistory).toEqual(history)

            // Scrub forward to a period <= previous ingestedThrough.
            const cur = state.sim.period
            const f = cur + (fSeed % (through - cur + 1))
            const forward = reducer(state, { type: 'scrubTo', period: f })
            expect(forward.sim.period).toBe(f)
            expect(forward.escalationHistory).toEqual(history)
            expect(forward.ackList.slice(0, acks.length)).toEqual(acks)

            // Scrub forward past the previous ingestedThrough.
            const beyond = reducer(forward, {
              type: 'scrubTo',
              period: through + extra,
            })
            expect(beyond.escalationHistory.length).toBeGreaterThanOrEqual(
              history.length,
            )
            expect(beyond.escalationHistory.slice(0, history.length)).toEqual(
              history,
            )
            expect(beyond.ackList.slice(0, acks.length)).toEqual(acks)
          },
        ),
        { numRuns: 100 },
      )
    },
    120_000,
  )

  // Feature: opsroom-escalation, Property 4: Acknowledging appends exactly one well-formed ack and preserves prior acks
  // **Validates: Requirements 2.1, 2.2**
  it(
    'appends exactly one well-formed ack and preserves prior acks',
    () => {
      fc.assert(
        fc.property(actionsArb, fc.string({ maxLength: 12 }), (actions, signalKey) => {
          const state = run(actions)
          const before = state.ackList
          const snapshot = structuredClone(before)
          const simRef = state.sim
          const historyRef = state.escalationHistory
          const selectionRef = state.selection
          const selectionSnap = structuredClone(selection(state))

          const next = reducer(state, { type: 'acknowledge', signalKey })

          expect(next.ackList).toHaveLength(snapshot.length + 1)
          expect(next.ackList[next.ackList.length - 1]).toEqual({
            type: 'ack',
            signalKey,
            period: state.sim.period,
          })
          expect(next.ackList.slice(0, snapshot.length)).toEqual(snapshot)

          // Input state is not mutated.
          expect(before).toEqual(snapshot)
          expect(state.ackList).toBe(before)

          // Other slices unchanged.
          expect(next.sim).toEqual(simRef)
          expect(next.escalationHistory).toEqual(historyRef)
          expect(next.selection).toEqual(selectionRef)
          expect(selection(state)).toEqual(selectionSnap)
        }),
        { numRuns: 100 },
      )
    },
    120_000,
  )

  // Feature: opsroom-escalation, Property 5: Reset clears history and acks
  // **Validates: Requirements 1.5, 2.3**
  it(
    'resets history and acks on setScenario/setSeed and ignores invalid seeds',
    () => {
      const resetArb: fc.Arbitrary<Action> = fc.oneof(
        fc
          .constantFrom(...scenarioIds)
          .map((scenario): Action => ({ type: 'setScenario', scenario })),
        fc
          .constantFrom(...seeds)
          .map((seed): Action => ({ type: 'setSeed', seed })),
      )
      const invalidSeedArb = fc
        .oneof(
          fc.integer({ min: -1000, max: 100000 }),
          fc.constantFrom(Number.NaN, Infinity, -Infinity),
        )
        .filter((n) => !seeds.includes(n))

      let nonVacuous = 0

      fc.assert(
        fc.property(actionsArb, resetArb, invalidSeedArb, (actions, reset, bad) => {
          const state = run(actions)
          if (state.ackList.length > 0 || state.escalationHistory.length > 1) {
            nonVacuous++
          }

          const next = reducer(state, reset)
          const sim = initSimulation(
            reset.type === 'setSeed' ? reset.seed : state.sim.seed,
            reset.type === 'setScenario' ? reset.scenario : state.sim.scenario,
          )
          expect(next.escalationHistory).toEqual([
            { period: 0, signals: signalsFor(sim) },
          ])
          expect(next.ackList).toEqual([])

          // Invalid seed: same reference, history and acks untouched.
          const unchanged = reducer(state, { type: 'setSeed', seed: bad })
          expect(unchanged).toBe(state)
          expect(unchanged.escalationHistory).toBe(state.escalationHistory)
          expect(unchanged.ackList).toBe(state.ackList)
        }),
        { numRuns: 100 },
      )

      expect(nonVacuous).toBeGreaterThan(0)
    },
    120_000,
  )
})

const selection = (s: HookState): unknown => s.selection
