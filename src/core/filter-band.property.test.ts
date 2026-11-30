import fc from 'fast-check'
import { describe, it, expect } from 'vitest'
import { configArb } from './arbitraries'
import { controlBand } from './filter'
import type { Baseline } from './types'

// Feature: opsroom-detail, Property 1: Control band bounds
// Validates: Requirements 1.1, 1.2, 1.4
//
// The mean could be any finite number, but consumption is never negative, so
// EWMA means are non-negative in practice. We generate means in 0 to 1e6.
// `lower <= mean` holds for any mean >= 0: the clamp max(0, mean - d) with
// d >= 0 can never exceed mean. (With a negative mean the clamp would push
// lower above the mean.)
const baselineArb: fc.Arbitrary<Baseline> = fc.record({
  mean: fc.double({ min: 0, max: 1e6, noNaN: true, noDefaultInfinity: true }),
  variance: fc.double({ min: 0, max: 1e6, noNaN: true, noDefaultInfinity: true }),
})

const REL_TOL = 1e-9

describe('controlBand', () => {
  it('Property 1: Control band bounds', () => {
    fc.assert(
      fc.property(baselineArb, configArb, (baseline, config) => {
        const baselineBefore = structuredClone(baseline)
        const configBefore = structuredClone(config)

        const band = controlBand(baseline, config)

        // Exact formulas (requirements 1.1, 1.2).
        const effectiveSd = Math.max(Math.sqrt(baseline.variance), config.minSd)
        expect(band.upper).toBe(baseline.mean + config.kSigma * effectiveSd)
        expect(band.lower).toBe(Math.max(0, baseline.mean - config.kSigma * effectiveSd))

        // Bounds, with a relative tolerance on the minSd floor.
        const floor = baseline.mean + config.kSigma * config.minSd
        expect(band.upper).toBeGreaterThanOrEqual(floor - REL_TOL * Math.max(1, Math.abs(floor)))
        expect(band.lower).toBeLessThanOrEqual(baseline.mean)
        expect(band.lower).toBeGreaterThanOrEqual(0)
        expect(band.upper).toBeGreaterThanOrEqual(band.lower)

        // Inputs unchanged (requirement 1.4).
        expect(baseline).toEqual(baselineBefore)
        expect(config).toEqual(configBefore)
      }),
      { numRuns: 100 },
    )
  })
})
