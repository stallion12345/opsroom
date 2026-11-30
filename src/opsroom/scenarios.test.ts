import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SCENARIO,
  DEFAULT_SEED,
  scenarios,
  seeds,
  synthConfigFor,
} from './scenarios'
import type { ScenarioId } from './scenarios'

const counts = (id: ScenarioId) => {
  const c = synthConfigFor(id)
  return [c.surgeCount, c.delayCount, c.silentCount, c.spikeCount]
}

describe('scenario presets', () => {
  it('calm sets all fault counts to 0', () => {
    expect(counts('calm')).toEqual([0, 0, 0, 0])
  })

  it('demandSurge sets only surgeCount to 1', () => {
    expect(counts('demandSurge')).toEqual([1, 0, 0, 0])
  })

  it('delayedResupply sets only delayCount to 1', () => {
    expect(counts('delayedResupply')).toEqual([0, 1, 0, 0])
  })

  it('silentFacility sets only silentCount to 1', () => {
    expect(counts('silentFacility')).toEqual([0, 0, 1, 0])
  })

  it('oneOffSpike sets only spikeCount to 1', () => {
    expect(counts('oneOffSpike')).toEqual([0, 0, 0, 1])
  })

  it('keeps the 12 x 4 x 90 grid for every preset', () => {
    for (const s of scenarios) {
      const c = synthConfigFor(s.id)
      expect(c.facilityCount).toBe(12)
      expect(c.commodityCount).toBe(4)
      expect(c.periodCount).toBe(90)
    }
  })

  it('has five presets with unique ids and non-empty plain-text labels', () => {
    expect(scenarios).toHaveLength(5)
    expect(new Set(scenarios.map((s) => s.id)).size).toBe(5)
    for (const s of scenarios) {
      expect(s.label.trim().length).toBeGreaterThan(0)
      expect(s.label).not.toMatch(/[<>]/)
    }
    expect(scenarios.map((s) => s.label)).toEqual([
      'Calm',
      'Demand surge',
      'Delayed resupply',
      'Silent facility',
      'One-off spike',
    ])
  })

  it('throws for an unknown scenario id', () => {
    expect(() => synthConfigFor('nope' as ScenarioId)).toThrow()
  })
})

describe('seeds and defaults', () => {
  it('lists seeds 101 to 120', () => {
    expect(seeds).toHaveLength(20)
    expect(seeds[0]).toBe(101)
    expect(seeds[19]).toBe(120)
    expect(seeds).toEqual(Array.from({ length: 20 }, (_, i) => 101 + i))
  })

  it('defaults to seed 101 and calm', () => {
    expect(DEFAULT_SEED).toBe(101)
    expect(DEFAULT_SCENARIO).toBe('calm')
  })
})
