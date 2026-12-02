import { describe, it, expect, afterAll } from 'vitest'
import * as fc from 'fast-check'
import { defaultConfig } from '../core/config'
import { configArb } from '../core/arbitraries'
import type { Dataset } from './generate'
import { buildSynthConfig } from './config'
import type { SynthConfig } from './config'
import {
  evaluateSeed,
  evaluateNaiveSeed,
  aggregate,
  aggregateNaive,
} from './evaluate'
import type { KindBreakdown, ToolMetrics, ToolAggregate } from './evaluate'
import {
  generateOrInfeasible,
  hasStockoutLabel,
  naturalDeclineViolations,
} from './test-support'

const MAX_SEED = 4294967295

const anySeed = fc.oneof(
  fc.integer({ min: 0, max: MAX_SEED }),
  fc.constantFrom(0, MAX_SEED),
)

// 2 to 3 distinct Seeds per scenario, for the aggregate parts.
const seedList = fc.uniqueArray(anySeed, { minLength: 2, maxLength: 3 })

// openingStock is mostly the real default 'deliveryTarget', with numeric values
// still drawn.
const openingStockArb = fc.oneof(
  { weight: 4, arbitrary: fc.constant('deliveryTarget' as const) },
  { weight: 1, arbitrary: fc.integer({ min: 200, max: 1000 }) },
)

// delayCount is 1 in most runs; 0 stays possible.
const delayCountArb = fc.oneof(
  { weight: 1, arbitrary: fc.constant(0) },
  { weight: 3, arbitrary: fc.constant(1) },
)

// 2 facilities x 2 commodities = 4 Series. A silent fault takes a whole facility
// (2 Series), so surge + delay + spike is clamped to 2 when silentCount is 1.
// Delay is clamped first so that it is not crowded out. periodCount reaches 30
// so a stockout window fits with 'deliveryTarget'.
const smallConfig: fc.Arbitrary<SynthConfig> = fc
  .record({
    periodCount: fc.integer({ min: 20, max: 30 }),
    resupplyIntervalPeriods: fc.integer({ min: 3, max: 7 }),
    safetyPeriods: fc.integer({ min: 7, max: 10 }),
    openingStock: openingStockArb,
    surgeCount: fc.integer({ min: 0, max: 1 }),
    delayCount: delayCountArb,
    spikeCount: fc.integer({ min: 0, max: 1 }),
    silentCount: fc.integer({ min: 0, max: 1 }),
  })
  .map((r) => {
    let room = r.silentCount === 1 ? 2 : 4
    const delayCount = Math.min(r.delayCount, room)
    room -= delayCount
    const surgeCount = Math.min(r.surgeCount, room)
    room -= surgeCount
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

// The default Config, or an arbitrary valid Cyberstride Config.
const coreConfigArb = fc.oneof(fc.constant(defaultConfig), configArb)

const scenario = fc.record({
  synth: smallConfig,
  core: coreConfigArb,
  seeds: seedList,
})

const sum = (values: ReadonlyArray<number>): number => {
  let total = 0
  for (const v of values) total += v
  return total
}

const seriesOf = (b: KindBreakdown): number => b.series.clean + b.series.spike
const signalsOf = (b: KindBreakdown): number => b.signals.clean + b.signals.spike

// Minimum share of runs that must generate a Stockout_Label and check the
// natural-decline invariant (design Open Question 19).
const MIN_SHARE = 0.25

// Generates the Datasets of one run. A Seed whose generation is rejected with the
// documented R6.7 error is dropped; any other error fails. Returns the Datasets
// and whether the run generated a Stockout_Label and checked the invariant.
const generateRun = (
  seeds: ReadonlyArray<number>,
  synth: SynthConfig,
): { datasets: Dataset[]; kept: number[]; reachedDelay: boolean } => {
  const datasets: Dataset[] = []
  const kept: number[] = []
  let reachedDelay = false
  for (const seed of seeds) {
    const ds = generateOrInfeasible(seed, synth)
    if (ds === null) continue
    datasets.push(ds)
    kept.push(seed)
    if (hasStockoutLabel(ds)) {
      expect(naturalDeclineViolations(ds, synth.resupplyIntervalPeriods)).toEqual([])
      reachedDelay = true
    }
  }
  return { datasets, kept, reachedDelay }
}

// Non-vacuity counters, filled across the runs of the properties below.
let runsWithMissedStockout = 0
let runsWithFalseActionCyber = 0
let runsWithFalseActionNaive = 0
let runsTotal = 0

afterAll(() => {
  console.log(
    `non-vacuity: runs=${runsTotal} missedStockout=${runsWithMissedStockout} ` +
      `falseActionCyber=${runsWithFalseActionCyber} falseActionNaive=${runsWithFalseActionNaive}`,
  )
})

const checkBreakdown = (tool: 'cyberstride' | 'naive', m: ToolMetrics): void => {
  const bySeries = m.falseActionByKind.map(seriesOf)
  for (const n of bySeries) {
    expect(n).toBeLessThanOrEqual(m.falseActionSeriesCount)
  }
  expect(sum(bySeries)).toBeGreaterThanOrEqual(m.falseActionSeriesCount)
  const bySignals = m.falseActionByKind.map(signalsOf)
  if (tool === 'cyberstride') {
    expect(sum(bySignals)).toBe(m.falseActionSignalsTotal)
  } else {
    for (const n of bySignals) {
      expect(n).toBeLessThanOrEqual(m.falseActionSignalsTotal)
    }
    expect(sum(bySignals)).toBeGreaterThanOrEqual(m.falseActionSignalsTotal)
  }
}

const checkAggregateBreakdown = (
  agg: ToolAggregate,
  perSeed: ReadonlyArray<ToolMetrics>,
): void => {
  expect(agg.falseActionSignalsTotal).toBe(
    sum(perSeed.map((m) => m.falseActionSignalsTotal)),
  )
  expect(agg.falseActionSeriesCount).toBe(
    sum(perSeed.map((m) => m.falseActionSeriesCount)),
  )
  for (const entry of agg.falseActionByKind) {
    const parts = perSeed.map((m) => {
      const found = m.falseActionByKind.find((b) => b.kind === entry.kind)
      expect(found).toBeDefined()
      return found as KindBreakdown
    })
    expect(entry.signals.clean).toBe(sum(parts.map((b) => b.signals.clean)))
    expect(entry.signals.spike).toBe(sum(parts.map((b) => b.signals.spike)))
    expect(entry.series.clean).toBe(sum(parts.map((b) => b.series.clean)))
    expect(entry.series.spike).toBe(sum(parts.map((b) => b.series.spike)))
  }
}

// Feature: synth, Property 11: By-kind false action breakdowns are consistent
// **Validates: Requirements 19.4, 19.5, 19.6, 19.10**
describe('Property 11: By-kind false action breakdowns are consistent', () => {
  it('per-kind counts are bounded by the totals and aggregate sums the per-Seed counts', () => {
    let runs = 0
    let checkedRuns = 0
    fc.assert(
      fc.property(scenario, ({ synth, core, seeds }) => {
        runs++
        const run = generateRun(seeds, synth)
        if (run.reachedDelay) checkedRuns++
        if (run.datasets.length === 0) return
        const results = run.datasets.map((ds) => evaluateSeed(ds, core, synth))
        runsTotal++
        if (results.some((r) => r.cyberstride.falseActionSignalsTotal > 0)) {
          runsWithFalseActionCyber++
        }
        if (results.some((r) => r.naive.falseActionSignalsTotal > 0)) {
          runsWithFalseActionNaive++
        }
        for (const r of results) {
          checkBreakdown('cyberstride', r.cyberstride)
          checkBreakdown('naive', r.naive)
        }
        const agg = aggregate(results)
        checkAggregateBreakdown(agg.cyberstride, results.map((r) => r.cyberstride))
        checkAggregateBreakdown(agg.naive, results.map((r) => r.naive))
      }),
      { numRuns: 20 },
    )
    console.log(`P11 small grids: ${checkedRuns}/${runs} runs reached a delay label`)
    expect(checkedRuns).toBeGreaterThanOrEqual(Math.ceil(MIN_SHARE * runs))
  })

  it('is not vacuous: some false action counts are greater than 0', () => {
    expect(runsWithFalseActionCyber).toBeGreaterThan(0)
    expect(runsWithFalseActionNaive).toBeGreaterThan(0)
  })
})

const checkPartition = (
  m: ToolMetrics | ToolAggregate,
  missedExpected: number,
): void => {
  for (const c of m.missedStockouts) {
    expect(Number.isInteger(c.count)).toBe(true)
    expect(c.count).toBeGreaterThanOrEqual(0)
  }
  expect(sum(m.missedStockouts.map((c) => c.count))).toBe(missedExpected)
  for (const c of m.missedStockouts) {
    for (const k of c.kinds ?? []) {
      expect(Number.isInteger(k.count)).toBe(true)
      expect(k.count).toBeGreaterThanOrEqual(0)
      expect(k.count).toBeLessThanOrEqual(c.count)
    }
  }
}

// Feature: synth, Property 12: Missed-stockout classes partition the missed stockouts
// **Validates: Requirements 19.7, 19.8, 19.9, 19.10**
describe('Property 12: Missed-stockout classes partition the missed stockouts', () => {
  it('class counts sum to labels minus early-signalled, per Seed and after aggregate', () => {
    let runs = 0
    let checkedRuns = 0
    fc.assert(
      fc.property(scenario, ({ synth, core, seeds }) => {
        runs++
        const run = generateRun(seeds, synth)
        if (run.reachedDelay) checkedRuns++
        if (run.datasets.length === 0) return
        const results = run.datasets.map((ds) => evaluateSeed(ds, core, synth))
        let anyMissed = false
        for (const r of results) {
          for (const m of [r.cyberstride, r.naive]) {
            const missed = m.stockoutLabelsTotal - m.stockoutLabelsSignalledEarly
            if (missed > 0) anyMissed = true
            checkPartition(m, missed)
          }
        }
        if (anyMissed) runsWithMissedStockout++
        const agg = aggregate(results)
        for (const tool of ['cyberstride', 'naive'] as const) {
          const a = agg[tool]
          checkPartition(a, a.stockoutLabelsTotal - a.stockoutLabelsSignalledEarly)
        }
      }),
      { numRuns: 20 },
    )
    console.log(`P12 small grids: ${checkedRuns}/${runs} runs reached a delay label`)
    expect(checkedRuns).toBeGreaterThanOrEqual(Math.ceil(MIN_SHARE * runs))
  })

  it('is not vacuous: some run misses at least one Stockout_Label', () => {
    expect(runsWithMissedStockout).toBeGreaterThan(0)
  })
})

// Feature: synth, Property 13: The naive-only evaluation equals the naive part of the full evaluation
// **Validates: Requirements 20.7**
describe('Property 13: The naive-only evaluation equals the naive part of the full evaluation', () => {
  it('evaluateNaiveSeed matches evaluateSeed naive, and aggregateNaive matches aggregate naive', () => {
    let runs = 0
    let checkedRuns = 0
    fc.assert(
      fc.property(scenario, ({ synth, core, seeds }) => {
        runs++
        const run = generateRun(seeds, synth)
        if (run.reachedDelay) checkedRuns++
        if (run.datasets.length === 0) return
        const datasets = run.datasets
        const full = datasets.map((ds) => evaluateSeed(ds, core, synth))
        const naiveOnly = datasets.map((ds) => evaluateNaiveSeed(ds, synth))
        full.forEach((f, i) => {
          expect(naiveOnly[i].naive).toEqual(f.naive)
        })
        expect(aggregateNaive(naiveOnly)).toEqual(aggregate(full).naive)
      }),
      { numRuns: 20 },
    )
    console.log(`P13 small grids: ${checkedRuns}/${runs} runs reached a delay label`)
    expect(checkedRuns).toBeGreaterThanOrEqual(Math.ceil(MIN_SHARE * runs))
  })
})
