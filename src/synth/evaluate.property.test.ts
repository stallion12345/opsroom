import { describe, it, expect } from 'vitest'
import * as fc from 'fast-check'
import { buildConfig, defaultConfig } from '../core/config'
import { generate } from './generate'
import { buildSynthConfig } from './config'
import type { SynthConfig } from './config'
import { evaluateSeed, aggregate } from './evaluate'

// Feature: synth, Property 10: Harness purity and reproducibility
// **Validates: Requirements R15.5, R16.3**

const MAX_SEED = 4294967295

const anySeed = fc.oneof(
  fc.integer({ min: 0, max: MAX_SEED }),
  fc.constantFrom(0, MAX_SEED),
)

// 2 facilities x 2 commodities = 4 Series. A silent fault takes a whole facility
// (2 Series), so surge + delay + spike is clamped to 2 when silentCount is 1.
const smallConfig: fc.Arbitrary<SynthConfig> = fc
  .record({
    periodCount: fc.integer({ min: 20, max: 24 }),
    resupplyIntervalPeriods: fc.integer({ min: 3, max: 7 }),
    safetyPeriods: fc.integer({ min: 7, max: 10 }),
    openingStock: fc.integer({ min: 200, max: 1000 }),
    surgeCount: fc.integer({ min: 0, max: 1 }),
    delayCount: fc.integer({ min: 0, max: 1 }),
    spikeCount: fc.integer({ min: 0, max: 1 }),
    silentCount: fc.integer({ min: 0, max: 1 }),
  })
  .map((r) => {
    let room = r.silentCount === 1 ? 2 : 4
    const surgeCount = Math.min(r.surgeCount, room)
    room -= surgeCount
    const delayCount = Math.min(r.delayCount, room)
    room -= delayCount
    const spikeCount = Math.min(r.spikeCount, room)
    return buildSynthConfig({
      ...r,
      facilityCount: 2,
      commodityCount: 2,
      surgeCount,
      delayCount,
      spikeCount,
    })
  })

const coreConfigArb = fc.oneof(
  fc.constant(defaultConfig),
  fc
    .record({
      alpha: fc.double({ min: 0.1, max: 0.5, noNaN: true }),
      kSigma: fc.integer({ min: 1, max: 4 }),
      persistK: fc.integer({ min: 2, max: 3 }),
    })
    .map((o) => buildConfig(o)),
)

const scenario = fc.record({
  synth: smallConfig,
  core: coreConfigArb,
  seed: anySeed,
})

describe('Property 10: Harness purity and reproducibility', () => {
  it('evaluateSeed and aggregate are pure, deterministic, and return fresh outputs', () => {
    fc.assert(
      fc.property(scenario, ({ synth, core, seed }) => {
        const ds = generate(seed, synth)

        const dsBefore = structuredClone(ds)
        const coreBefore = structuredClone(core)
        const synthBefore = structuredClone(synth)

        const a = evaluateSeed(ds, core, synth)
        const b = evaluateSeed(ds, core, synth)

        expect(a).toEqual(b)

        // Inputs unchanged.
        expect(ds).toEqual(dsBefore)
        expect(core).toEqual(coreBefore)
        expect(synth).toEqual(synthBefore)

        // Fresh outputs: no shared array references between runs.
        expect(a).not.toBe(b)
        expect(a.cyberstride).not.toBe(b.cyberstride)
        expect(a.naive).not.toBe(b.naive)
        expect(a.cyberstride.leadTimes).not.toBe(b.cyberstride.leadTimes)
        expect(a.naive.leadTimes).not.toBe(b.naive.leadTimes)
        expect(a.cyberstride.falseActionPerPeriod).not.toBe(
          b.cyberstride.falseActionPerPeriod,
        )
        expect(a.naive.falseActionPerPeriod).not.toBe(b.naive.falseActionPerPeriod)

        // aggregate is pure and leaves its input unchanged.
        const input = [a]
        const inputBefore = structuredClone(input)
        const g1 = aggregate(input)
        const g2 = aggregate(input)
        expect(g1).toEqual(g2)
        expect(input).toEqual(inputBefore)
        expect(g1).not.toBe(g2)
        expect(g1.cyberstride.falseActionPerPeriodMean).not.toBe(
          g2.cyberstride.falseActionPerPeriodMean,
        )
      }),
      { numRuns: 20 },
    )
  })
})
