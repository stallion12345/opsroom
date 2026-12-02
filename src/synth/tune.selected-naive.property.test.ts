import { describe, it, expect } from 'vitest'
import * as fc from 'fast-check'
import { buildSynthConfig } from './config'
import { buildCandidateGrid, tune } from './tune'
import type { NaiveCandidate, TuningResult } from './tune'

// Feature: synth, Property 14: The selected naive candidate satisfies the limit and has the highest recall
// **Validates: Requirements 20.3, 20.4, 20.5, 14.5**

// Small grid: 2 facilities x 2 commodities x 20 periods, 2 Cyberstride candidates.
// The default grid and 12 candidates are never used (R14.9).
const buildSmall = (maxFalseActionRate: number) =>
  buildSynthConfig({
    facilityCount: 2,
    commodityCount: 2,
    periodCount: 20,
    resupplyIntervalPeriods: 5,
    safetyPeriods: 8,
    openingStock: 400,
    surgeCount: 1,
    delayCount: 0,
    spikeCount: 1,
    silentCount: 0,
    tuningCandidateCount: 2,
    maxFalseActionRate,
  })

const candidates = buildCandidateGrid(2)

// Thresholds spread from "never flags" to "flags almost everything", so some
// candidates qualify and some do not.
const naiveCandidateArb: fc.Arbitrary<NaiveCandidate> = fc.record({
  naiveStockLevel: fc.constantFrom(0, 20, 100, 400, 1500),
  naiveConsumptionLimit: fc.constantFrom(1, 20, 60, 500),
})

const scenarioArb = fc.record({
  naive: fc.array(naiveCandidateArb, { minLength: 2, maxLength: 3 }),
  seeds: fc.uniqueArray(fc.integer({ min: 1, max: 20 }), {
    minLength: 1,
    maxLength: 3,
  }),
  maxFalseActionRate: fc.oneof(
    fc.constantFrom(0, 1),
    fc.double({ min: 0, max: 1, noNaN: true }),
  ),
})

describe('Property 14: selected naive candidate', () => {
  it('satisfies the limit, has the highest recall, and is null only when none qualify', () => {
    let nonNullRuns = 0
    let nullRuns = 0

    fc.assert(
      fc.property(scenarioArb, ({ naive, seeds, maxFalseActionRate }) => {
        const synth = buildSmall(maxFalseActionRate)

        let a: TuningResult | undefined
        expect(() => {
          a = tune(candidates, naive, seeds, synth)
        }).not.toThrow()
        const result = a as TuningResult
        const b = tune(candidates, naive, seeds, synth)
        expect(result).toEqual(b)

        const qualifies = (rate: number | null): boolean =>
          rate !== null && rate <= maxFalseActionRate
        const qualifying = result.perNaiveCandidate.filter((e) =>
          qualifies(e.naive.falseActionRate),
        )

        if (result.selectedNaive === null) {
          nullRuns++
          expect(qualifying).toHaveLength(0)
          return
        }

        nonNullRuns++
        const chosen = result.perNaiveCandidate.find(
          (e) => e.candidate === result.selectedNaive,
        )
        expect(chosen).toBeDefined()
        if (chosen === undefined) return
        expect(qualifies(chosen.naive.falseActionRate)).toBe(true)

        const rank = (r: number | null): number => r ?? -1
        const chosenRecall = rank(chosen.naive.recall)
        for (const e of qualifying) {
          expect(chosenRecall).toBeGreaterThanOrEqual(rank(e.naive.recall))
          if (rank(e.naive.recall) === chosenRecall) {
            expect(chosen.naive.signalsPerPeriodAll).toBeLessThanOrEqual(
              e.naive.signalsPerPeriodAll,
            )
          }
        }
      }),
      { numRuns: 20 },
    )

    expect(nonNullRuns).toBeGreaterThan(0)
    expect(nullRuns).toBeGreaterThan(0)
  })
})
