import { useCallback, useEffect, useMemo, useReducer } from 'react'
import type { AckEvent, Observation } from '../core/escalation'
import type { Signal, State } from '../core/types'
import type { Dataset } from '../synth/generate'
import { toggleSelection } from './detail'
import type { Selection } from './detail'
import { DEFAULT_SCENARIO, DEFAULT_SEED, seeds } from './scenarios'
import type { ScenarioId } from './scenarios'
import {
  advanceTo,
  initSimulation,
  lastPeriod,
  signalsFor,
  statesThrough,
} from './simulation'
import type { Simulation } from './simulation'

export type Speed = 1 | 2 | 4

export const BASE_TICK_MS = 500

export type UseSimulation = {
  period: number
  periodCount: number
  signals: ReadonlyArray<Signal>
  previousSignals: ReadonlyArray<Signal> | null
  dataset: Dataset
  state: State
  selection: Selection
  playing: boolean
  speed: Speed
  scenario: ScenarioId
  seed: number
  escalationHistory: ReadonlyArray<Observation>
  ackList: ReadonlyArray<AckEvent>
  select(next: NonNullable<Selection>): void
  play(): void
  pause(): void
  step(): void
  setSpeed(s: Speed): void
  scrubTo(p: number): void
  setScenario(id: ScenarioId): void
  setSeed(n: number): void
  acknowledge(signalKey: string): void
}

export type HookState = {
  readonly sim: Simulation
  readonly previousSim: Simulation | null
  readonly playing: boolean
  readonly speed: Speed
  readonly selection: Selection
  readonly escalationHistory: ReadonlyArray<Observation>
  readonly ackList: ReadonlyArray<AckEvent>
}

export type Action =
  | { readonly type: 'select'; readonly next: NonNullable<Selection> }
  | { readonly type: 'play' }
  | { readonly type: 'pause' }
  | { readonly type: 'step' }
  | { readonly type: 'setSpeed'; readonly speed: Speed }
  | { readonly type: 'scrubTo'; readonly period: number }
  | { readonly type: 'setScenario'; readonly scenario: ScenarioId }
  | { readonly type: 'setSeed'; readonly seed: number }
  | { readonly type: 'acknowledge'; readonly signalKey: string }

const observationFor = (sim: Simulation): Observation => ({
  period: sim.period,
  signals: signalsFor(sim),
})

export const init = (): HookState => {
  const sim = initSimulation(DEFAULT_SEED, DEFAULT_SCENARIO)
  return {
    sim,
    previousSim: null,
    playing: false,
    speed: 1,
    selection: null,
    escalationHistory: [observationFor(sim)],
    ackList: [],
  }
}

const moveTo = (state: HookState, target: number): HookState => {
  const sim = advanceTo(state.sim, target)
  const atEnd = sim.period >= lastPeriod(sim)
  const previousSim =
    sim.period !== state.sim.period ? state.sim : state.previousSim
  const added = statesThrough(state.sim, target).map(observationFor)
  return {
    ...state,
    sim,
    previousSim,
    escalationHistory:
      added.length === 0
        ? state.escalationHistory
        : [...state.escalationHistory, ...added],
    playing: atEnd ? false : state.playing,
  }
}

export const reducer = (state: HookState, action: Action): HookState => {
  switch (action.type) {
    case 'play':
      if (state.sim.period >= lastPeriod(state.sim)) return state
      return { ...state, playing: true }
    case 'pause':
      return { ...state, playing: false }
    case 'step':
      if (state.sim.period >= lastPeriod(state.sim)) {
        return { ...state, playing: false }
      }
      return moveTo(state, state.sim.period + 1)
    case 'setSpeed':
      return { ...state, speed: action.speed }
    case 'scrubTo':
      return moveTo(state, action.period)
    case 'setScenario': {
      const next = initSimulation(state.sim.seed, action.scenario)
      return {
        ...state,
        playing: false,
        previousSim: null,
        selection: null,
        sim: next,
        escalationHistory: [observationFor(next)],
        ackList: [],
      }
    }
    case 'setSeed': {
      if (!seeds.includes(action.seed)) return state
      const next = initSimulation(action.seed, state.sim.scenario)
      return {
        ...state,
        playing: false,
        previousSim: null,
        selection: null,
        sim: next,
        escalationHistory: [observationFor(next)],
        ackList: [],
      }
    }
    case 'select':
      return { ...state, selection: toggleSelection(state.selection, action.next) }
    case 'acknowledge':
      return {
        ...state,
        ackList: [
          ...state.ackList,
          { type: 'ack', signalKey: action.signalKey, period: state.sim.period },
        ],
      }
  }
}

export const useSimulation = (): UseSimulation => {
  const [state, dispatch] = useReducer(reducer, undefined, init)
  const {
    sim,
    previousSim,
    playing,
    speed,
    selection,
    escalationHistory,
    ackList,
  } = state

  useEffect(() => {
    if (!playing) return undefined
    const id = setInterval(() => {
      dispatch({ type: 'step' })
    }, BASE_TICK_MS / speed)
    return () => {
      clearInterval(id)
    }
  }, [playing, speed])

  const signals = useMemo(() => signalsFor(sim), [sim])
  const previousSignals = useMemo(
    () => (previousSim === null ? null : signalsFor(previousSim)),
    [previousSim],
  )

  const select = useCallback((next: NonNullable<Selection>) => {
    dispatch({ type: 'select', next })
  }, [])
  const play = useCallback(() => {
    dispatch({ type: 'play' })
  }, [])
  const pause = useCallback(() => {
    dispatch({ type: 'pause' })
  }, [])
  const step = useCallback(() => {
    dispatch({ type: 'step' })
  }, [])
  const setSpeed = useCallback((s: Speed) => {
    dispatch({ type: 'setSpeed', speed: s })
  }, [])
  const scrubTo = useCallback((p: number) => {
    dispatch({ type: 'scrubTo', period: p })
  }, [])
  const setScenario = useCallback((id: ScenarioId) => {
    dispatch({ type: 'setScenario', scenario: id })
  }, [])
  const setSeed = useCallback((n: number) => {
    dispatch({ type: 'setSeed', seed: n })
  }, [])
  const acknowledge = useCallback((signalKey: string) => {
    dispatch({ type: 'acknowledge', signalKey })
  }, [])

  return {
    period: sim.period,
    periodCount: sim.dataset.periodCount,
    signals,
    previousSignals,
    dataset: sim.dataset,
    state: sim.state,
    selection,
    playing,
    speed,
    scenario: sim.scenario,
    seed: sim.seed,
    escalationHistory,
    ackList,
    select,
    play,
    pause,
    step,
    setSpeed,
    scrubTo,
    setScenario,
    setSeed,
    acknowledge,
  }
}
