import { buildSynthConfig } from '../synth/config'
import type { SynthConfig } from '../synth/config'

export type ScenarioId =
  | 'calm'
  | 'demandSurge'
  | 'delayedResupply'
  | 'silentFacility'
  | 'oneOffSpike'

export type Scenario = {
  readonly id: ScenarioId
  readonly label: string
  readonly overrides: Partial<SynthConfig>
}

export const scenarios: ReadonlyArray<Scenario> = [
  {
    id: 'calm',
    label: 'Calm',
    overrides: { surgeCount: 0, delayCount: 0, silentCount: 0, spikeCount: 0 },
  },
  {
    id: 'demandSurge',
    label: 'Demand surge',
    overrides: { surgeCount: 1, delayCount: 0, silentCount: 0, spikeCount: 0 },
  },
  {
    id: 'delayedResupply',
    label: 'Delayed resupply',
    overrides: { surgeCount: 0, delayCount: 1, silentCount: 0, spikeCount: 0 },
  },
  {
    id: 'silentFacility',
    label: 'Silent facility',
    overrides: { surgeCount: 0, delayCount: 0, silentCount: 1, spikeCount: 0 },
  },
  {
    id: 'oneOffSpike',
    label: 'One-off spike',
    overrides: { surgeCount: 0, delayCount: 0, silentCount: 0, spikeCount: 1 },
  },
]

export const seeds: ReadonlyArray<number> = Array.from(
  { length: 20 },
  (_, i) => 101 + i,
)

export const DEFAULT_SEED = 101

export const DEFAULT_SCENARIO: ScenarioId = 'calm'

export const synthConfigFor = (id: ScenarioId): SynthConfig => {
  const scenario = scenarios.find((s) => s.id === id)
  if (scenario === undefined) {
    throw new Error(`Unknown scenario: ${String(id)}`)
  }
  return buildSynthConfig(scenario.overrides)
}
