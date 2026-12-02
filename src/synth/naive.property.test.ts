import { describe, it, expect } from 'vitest'
import * as fc from 'fast-check'
import { buildSynthConfig } from './config'
import type { SynthConfig } from './config'
import { naiveFlagsAt, naiveFlagSweep } from './naive'
import type { NaiveFlag } from './naive'
import {
  generateOrInfeasible,
  hasStockoutLabel,
  naturalDeclineViolations,
} from './test-support'

// Feature: synth, Property 6: Naive dashboard reads only past reports
// **Validates: Requirements R10.1, R10.2, R10.5**

const MAX_SEED = 4294967295

const anySeed = fc.oneof(
  fc.integer({ min: 0, max: MAX_SEED }),
  fc.constantFrom(0, MAX_SEED),
)

// openingStock is mostly the real default 'deliveryTarget', with numeric values
// still drawn.
const openingStockArb = fc.oneof(
  { weight: 4, arbitrary: fc.constant('deliveryTarget' as const) },
  { weight: 1, arbitrary: fc.integer({ min: 200, max: 2000 }) },
)

// delayCount is at least 1 in most runs; 0 stays possible.
const delayCountArb = fc.oneof(
  { weight: 1, arbitrary: fc.constant(0) },
  { weight: 3, arbitrary: fc.integer({ min: 1, max: 2 }) },
)

// Small valid grids. Fault counts are clamped to the capacity left, delay first
// so that it is not crowded out by the other faults. periodCount reaches 50 so a
// stockout window fits with 'deliveryTarget'.
const smallConfig: fc.Arbitrary<SynthConfig> = fc
  .record({
    facilityCount: fc.integer({ min: 1, max: 4 }),
    commodityCount: fc.integer({ min: 1, max: 3 }),
    periodCount: fc.integer({ min: 20, max: 50 }),
    resupplyIntervalPeriods: fc.integer({ min: 3, max: 10 }),
    safetyPeriods: fc.integer({ min: 7, max: 12 }),
    openingStock: openingStockArb,
    surgeCount: fc.integer({ min: 0, max: 2 }),
    delayCount: delayCountArb,
    spikeCount: fc.integer({ min: 0, max: 2 }),
    silentCount: fc.integer({ min: 0, max: 1 }),
    naiveStockLevel: fc.integer({ min: 0, max: 3000 }),
    naiveConsumptionLimit: fc.integer({ min: 0, max: 100 }),
  })
  .map((r) => {
    const silentCount = Math.min(r.silentCount, r.facilityCount - 1)
    let room = (r.facilityCount - silentCount) * r.commodityCount
    const delayCount = Math.min(r.delayCount, room)
    room -= delayCount
    const surgeCount = Math.min(r.surgeCount, room)
    room -= surgeCount
    const spikeCount = Math.min(r.spikeCount, room)
    return buildSynthConfig({ ...r, silentCount, surgeCount, delayCount, spikeCount })
  })

const scenario = smallConfig.chain((config) =>
  fc.record({
    config: fc.constant(config),
    seed: anySeed,
    period: fc.integer({ min: -1, max: config.periodCount + 2 }),
  }),
)

// Minimum share of runs that must generate a Stockout_Label and check the
// natural-decline invariant (design Open Question 19).
const MIN_SHARE = 0.25

describe('Property 6: Naive dashboard reads only past reports', () => {
  it('ignores later reports, matches an independent oracle, and agrees with the sweep', () => {
    let runs = 0
    let checkedRuns = 0
    fc.assert(
      fc.property(scenario, ({ config, seed, period }) => {
        runs++
        const dataset = generateOrInfeasible(seed, config)
        if (dataset === null) return
        if (hasStockoutLabel(dataset)) {
          expect(naturalDeclineViolations(dataset, config.resupplyIntervalPeriods)).toEqual([])
          checkedRuns++
        }
        const flags = naiveFlagsAt(dataset, period, config)

        // (1) Withholding later reports changes nothing.
        const past = { ...dataset, reports: dataset.reports.filter((r) => r.period <= period) }
        expect(naiveFlagsAt(past, period, config)).toEqual(flags)

        // (2) Independent oracle over each Series' latest report at or before period.
        const expected: NaiveFlag[] = []
        for (const f of dataset.facilities) {
          for (const c of dataset.commodities) {
            let latest: (typeof dataset.reports)[number] | undefined
            for (const r of dataset.reports) {
              if (r.facilityId !== f.id || r.commodityId !== c.id) continue
              if (r.period > period) continue
              if (latest === undefined || r.period > latest.period) latest = r
            }
            if (latest === undefined) continue
            const lowStock = latest.stockOnHand < config.naiveStockLevel
            const highConsumption = latest.consumed > config.naiveConsumptionLimit
            if (lowStock || highConsumption) {
              expected.push({
                facilityId: f.id,
                commodityId: c.id,
                lowStock,
                highConsumption,
              })
            }
          }
        }
        expect(flags).toEqual(expected)

        const seen = new Set<string>()
        for (const fl of flags) {
          const k = `${fl.facilityId}/${fl.commodityId}`
          expect(seen.has(k)).toBe(false)
          seen.add(k)
          expect(fl.lowStock || fl.highConsumption).toBe(true)
        }

        // (3) Sweep equals per-period calls.
        const sweep = naiveFlagSweep(dataset, config)
        expect(sweep.length).toBe(dataset.periodCount)
        for (let p = 0; p < dataset.periodCount; p++) {
          expect(sweep[p]).toEqual(naiveFlagsAt(dataset, p, config))
        }
      }),
      { numRuns: 100 },
    )
    console.log(`P6 small grids: ${checkedRuns}/${runs} runs reached a delay label`)
    expect(checkedRuns).toBeGreaterThanOrEqual(Math.ceil(MIN_SHARE * runs))
  }, 60000)
})
