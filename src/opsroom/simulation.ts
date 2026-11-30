import { defaultConfig } from '../core/config'
import { emptyState, ingest, signalsAt } from '../core/index'
import type { ReportEvent, Signal, State } from '../core/types'
import { generate } from '../synth/generate'
import type { Dataset } from '../synth/generate'
import { synthConfigFor } from './scenarios'
import type { ScenarioId } from './scenarios'

export type Simulation = {
  readonly scenario: ScenarioId
  readonly seed: number
  readonly dataset: Dataset
  readonly byPeriod: ReadonlyArray<ReadonlyArray<ReportEvent>>
  readonly period: number
  readonly ingestedThrough: number
  readonly state: State
}

const ingestAll = (
  state: State,
  reports: ReadonlyArray<ReportEvent>,
): State => {
  let next = state
  for (const r of reports) {
    next = ingest(next, r, defaultConfig)
  }
  return next
}

export const initSimulation = (
  seed: number,
  scenario: ScenarioId,
): Simulation => {
  const dataset = generate(seed, synthConfigFor(scenario))
  const groups: ReportEvent[][] = Array.from(
    { length: dataset.periodCount },
    () => [],
  )
  for (const r of dataset.reports) {
    const group = groups[r.period]
    if (group !== undefined) group.push(r)
  }
  const state = ingestAll(emptyState(), groups[0] ?? [])
  return {
    scenario,
    seed,
    dataset,
    byPeriod: groups,
    period: 0,
    ingestedThrough: 0,
    state,
  }
}

export const lastPeriod = (sim: Simulation): number =>
  sim.dataset.periodCount - 1

export const advanceTo = (sim: Simulation, target: number): Simulation => {
  const last = lastPeriod(sim)
  const requested = Number.isFinite(target) ? Math.floor(target) : sim.period
  const clamped = Math.min(Math.max(requested, 0), last)

  if (clamped > sim.ingestedThrough) {
    let state = sim.state
    for (let p = sim.ingestedThrough + 1; p <= clamped; p++) {
      state = ingestAll(state, sim.byPeriod[p] ?? [])
    }
    return { ...sim, period: clamped, ingestedThrough: clamped, state }
  }
  if (clamped === sim.period) return sim
  return { ...sim, period: clamped }
}

export const step = (sim: Simulation): Simulation =>
  advanceTo(sim, sim.period + 1)

export const signalsFor = (sim: Simulation): ReadonlyArray<Signal> =>
  signalsAt(sim.state, sim.period, defaultConfig)

export const pad3 = (n: number): string => String(n).padStart(3, '0')
