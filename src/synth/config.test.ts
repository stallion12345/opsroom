import { describe, expect, it } from 'vitest'
import { defaultConfig } from '../core/config'
import {
  buildSynthConfig,
  defaultSynthConfig,
  validateSynthConfig,
} from './config'
import type { SynthConfig } from './config'
import { generate, MAX_BASE_RATE, MIN_BASE_RATE } from './generate'

describe('synth defaults (Decisions 32 and 34)', () => {
  it('has safetyPeriods 10 and openingStock deliveryTarget', () => {
    expect(defaultSynthConfig.safetyPeriods).toBe(10)
    expect(defaultSynthConfig.openingStock).toBe('deliveryTarget')
  })

  it('rejects safetyPeriods below leadTimePeriods, naming safetyPeriods', () => {
    const bad: SynthConfig = {
      ...defaultSynthConfig,
      safetyPeriods: defaultConfig.leadTimePeriods - 1,
    }
    expect(() => validateSynthConfig(bad)).toThrow(/safetyPeriods/)
  })

  it('rejects an unknown openingStock string, naming openingStock', () => {
    const bad = {
      ...defaultSynthConfig,
      openingStock: 'target',
    } as unknown as SynthConfig
    expect(() => validateSynthConfig(bad)).toThrow(/openingStock/)
  })

  it('accepts a number and an array of the right length', () => {
    expect(() => buildSynthConfig({ openingStock: 400 })).not.toThrow()
    expect(() =>
      buildSynthConfig({
        facilityCount: 2,
        commodityCount: 2,
        openingStock: [10, 20, 30, 40],
      }),
    ).not.toThrow()
  })

  it('starts each series at the delivery target of an integer base rate', () => {
    const config = buildSynthConfig({
      facilityCount: 3,
      commodityCount: 2,
      periodCount: 10,
      surgeCount: 0,
      delayCount: 0,
      silentCount: 0,
      spikeCount: 0,
    })
    const ds = generate(1, config)
    const targets = new Set<number>()
    for (let r = MIN_BASE_RATE; r <= MAX_BASE_RATE; r++) {
      targets.add(
        Math.ceil(
          r * config.resupplyIntervalPeriods + config.safetyPeriods * r,
        ),
      )
    }
    const first = ds.reports.filter((r) => r.period === 0)
    expect(first.length).toBe(6)
    for (const r of first) {
      expect(targets.has(r.stockOnHand + r.consumed)).toBe(true)
    }
  })
})
