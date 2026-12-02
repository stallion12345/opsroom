import { describe, it, expect } from 'vitest'
import * as fc from 'fast-check'
import { generate, MAX_SERIES_DEMAND } from './generate'
import type { Dataset } from './generate'
import { defaultSynthConfig, buildSynthConfig } from './config'
import type { SynthConfig } from './config'
import {
  generateOrInfeasible,
  hasStockoutLabel,
  naturalDeclineViolations,
} from './test-support'

// Feature: synth, Property 3: Fault labels are consistent with the data
// **Validates: Requirements R6.2, R6.3, R6.8, R6.9, R9.3, R9.4, R9.5, R9.6, R9.9**

const MAX_SEED = 4294967295

const anySeed = fc.oneof(
  fc.integer({ min: 0, max: MAX_SEED }),
  fc.constantFrom(0, MAX_SEED),
)

// Minimum share of runs that must generate a Stockout_Label and check the
// natural-decline invariant (design Open Question 19).
const MIN_SHARE = 0.25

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

// Random valid grids that fit the faults. Counts are clamped in order to the
// capacity left, so no filtering is needed. Delay is clamped first so that it
// is not crowded out by the other faults.
const faultConfig: fc.Arbitrary<SynthConfig> = fc
  .record({
    facilityCount: fc.integer({ min: 2, max: 8 }),
    commodityCount: fc.integer({ min: 1, max: 4 }),
    periodCount: fc.integer({ min: 25, max: 90 }),
    resupplyIntervalPeriods: fc.integer({ min: 3, max: 10 }),
    safetyPeriods: fc.integer({ min: 7, max: 12 }),
    openingStock: openingStockArb,
    surgeCount: fc.integer({ min: 0, max: 2 }),
    delayCount: delayCountArb,
    spikeCount: fc.integer({ min: 0, max: 2 }),
    silentCount: fc.integer({ min: 0, max: 1 }),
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

const keyOf = (f: string, c: string): string => `${f}/${c}`

// Returns the number of delayedResupply labels whose natural-decline invariant
// was checked.
const checkDataset = (ds: Dataset, resupplyIntervalPeriods: number): number => {
  const last = ds.periodCount - 1
  const byKey = new Map<string, Dataset['reports'][number][]>()
  for (const r of ds.reports) {
    const k = keyOf(r.facilityId, r.commodityId)
    const list = byKey.get(k) ?? []
    list.push(r)
    byKey.set(k, list)
  }

  const stockoutKeys = new Set<string>()
  let delayChecked = 0

  // Plain boolean checks; the first few violations per check are collected and
  // asserted once per check at the end.
  const MAX_KEPT = 5
  const violations: Record<string, unknown[]> = {
    'label period bounds': [],
    'R9.3 stockout period holds stockOnHand 0': [],
    'R9.3 no earlier zero stock': [],
    'R9.5 silent facility has no reports in window': [],
    'R9.6 surge has reports before and during': [],
    'R9.6 surge mean consumption exceeds before': [],
    'R9.4 zero stock only in delayedResupply series': [],
    'R6.8 first affected period is a positive multiple of the interval': [],
    'R6.8 lastAffectedPeriod equals stockoutPeriod + 1': [],
    'R6.2 received is 0 from first affected period through stockoutPeriod': [],
    'R6.2 received is positive at stockoutPeriod + 1': [],
    'R6.3 stockOnHand is non-increasing from F - 1 through stockoutPeriod': [],
    'R6.9 consumed at stockoutPeriod equals stockOnHand before it': [],
    'R9.9 consumed at stockoutPeriod is at most MAX_SERIES_DEMAND': [],
  }
  const flag = (name: keyof typeof violations, ok: boolean, detail: () => unknown): void => {
    const list = violations[name]
    if (!ok && list.length < MAX_KEPT) list.push(detail())
  }

  for (const label of ds.faultLabels) {
    const lbl = {
      kind: label.kind,
      facilityId: label.facilityId,
      commodityId: label.commodityId,
      first: label.firstAffectedPeriod,
      last: label.lastAffectedPeriod,
    }
    flag(
      'label period bounds',
      label.firstAffectedPeriod <= label.lastAffectedPeriod &&
        label.firstAffectedPeriod >= 0 &&
        label.lastAffectedPeriod <= last,
      () => ({ ...lbl, gridLast: last }),
    )

    const k = keyOf(label.facilityId, label.commodityId)
    const reports = byKey.get(k) ?? []

    if (label.kind === 'delayedResupply') {
      stockoutKeys.add(k)
      const s = label.stockoutPeriod as number
      // R9.3
      const atS = reports.find((r) => r.period === s)
      flag(
        'R9.3 stockout period holds stockOnHand 0',
        s >= 0 && s <= last && atS !== undefined && atS.stockOnHand === 0,
        () => ({ ...lbl, stockoutPeriod: s, stockOnHand: atS?.stockOnHand }),
      )
      for (const r of reports) {
        flag('R9.3 no earlier zero stock', !(r.period < s && r.stockOnHand === 0), () => ({
          ...lbl,
          stockoutPeriod: s,
          period: r.period,
        }))
      }

      // Natural-decline invariant (R6.2, R6.3, R6.8, R6.9, R9.9).
      delayChecked++
      const f = label.firstAffectedPeriod
      const at = new Map<number, Dataset['reports'][number]>()
      for (const r of reports) at.set(r.period, r)
      flag(
        'R6.8 first affected period is a positive multiple of the interval',
        f > 0 && f % resupplyIntervalPeriods === 0,
        () => ({ ...lbl, interval: resupplyIntervalPeriods }),
      )
      flag(
        'R6.8 lastAffectedPeriod equals stockoutPeriod + 1',
        label.lastAffectedPeriod === s + 1,
        () => ({ ...lbl, stockoutPeriod: s }),
      )
      for (let p = f; p <= s; p++) {
        flag(
          'R6.2 received is 0 from first affected period through stockoutPeriod',
          at.get(p)?.received === 0,
          () => ({ ...lbl, period: p, received: at.get(p)?.received }),
        )
      }
      flag(
        'R6.2 received is positive at stockoutPeriod + 1',
        (at.get(s + 1)?.received ?? 0) > 0,
        () => ({ ...lbl, stockoutPeriod: s, received: at.get(s + 1)?.received }),
      )
      for (let p = f; p <= s; p++) {
        const prev = at.get(p - 1)
        const cur = at.get(p)
        flag(
          'R6.3 stockOnHand is non-increasing from F - 1 through stockoutPeriod',
          prev !== undefined && cur !== undefined && cur.stockOnHand <= prev.stockOnHand,
          () => ({ ...lbl, period: p, prev: prev?.stockOnHand, cur: cur?.stockOnHand }),
        )
      }
      const before = at.get(s - 1)
      flag(
        'R6.9 consumed at stockoutPeriod equals stockOnHand before it',
        atS !== undefined && before !== undefined && atS.consumed === before.stockOnHand,
        () => ({ ...lbl, stockoutPeriod: s, consumed: atS?.consumed, before: before?.stockOnHand }),
      )
      flag(
        'R9.9 consumed at stockoutPeriod is at most MAX_SERIES_DEMAND',
        atS !== undefined && atS.consumed <= MAX_SERIES_DEMAND,
        () => ({ ...lbl, stockoutPeriod: s, consumed: atS?.consumed, max: MAX_SERIES_DEMAND }),
      )
    } else if (label.kind === 'silentFacility') {
      // R9.5
      for (const r of reports) {
        const inside =
          r.period >= label.firstAffectedPeriod && r.period <= label.lastAffectedPeriod
        flag('R9.5 silent facility has no reports in window', !inside, () => ({
          ...lbl,
          period: r.period,
        }))
      }
    } else if (label.kind === 'demandSurge') {
      // R9.6
      const before = reports.filter((r) => r.period < label.firstAffectedPeriod)
      const affected = reports.filter(
        (r) =>
          r.period >= label.firstAffectedPeriod && r.period <= label.lastAffectedPeriod,
      )
      flag(
        'R9.6 surge has reports before and during',
        before.length > 0 && affected.length > 0,
        () => ({ ...lbl, before: before.length, affected: affected.length }),
      )
      const mean = (xs: typeof reports): number =>
        xs.reduce((a, r) => a + r.consumed, 0) / xs.length
      const meanAffected = mean(affected)
      const meanBefore = mean(before)
      flag(
        'R9.6 surge mean consumption exceeds before',
        meanAffected > meanBefore,
        () => ({ ...lbl, meanAffected, meanBefore }),
      )
    }
  }

  // R9.4
  for (const r of ds.reports) {
    if (r.stockOnHand === 0) {
      flag(
        'R9.4 zero stock only in delayedResupply series',
        stockoutKeys.has(keyOf(r.facilityId, r.commodityId)),
        () => ({ period: r.period, facilityId: r.facilityId, commodityId: r.commodityId }),
      )
    }
  }

  for (const name of Object.keys(violations)) expect(violations[name], name).toEqual([])
  return delayChecked
}

describe('Property 3: Fault labels are consistent with the data', () => {
  it('holds for random valid grids and any Seed', () => {
    let runs = 0
    let checkedRuns = 0
    fc.assert(
      fc.property(faultConfig, anySeed, (config, seed) => {
        runs++
        const ds = generateOrInfeasible(seed, config)
        if (ds === null) return
        const checked = checkDataset(ds, config.resupplyIntervalPeriods)
        if (hasStockoutLabel(ds) && checked > 0) checkedRuns++
      }),
      { numRuns: 100 },
    )
    console.log(`P3 random grids: ${checkedRuns}/${runs} runs reached a delay label`)
    expect(checkedRuns).toBeGreaterThanOrEqual(Math.ceil(MIN_SHARE * runs))
  })

  it('holds for the default config and any Seed', () => {
    fc.assert(
      fc.property(anySeed, (seed) => {
        checkDataset(generate(seed, defaultSynthConfig), defaultSynthConfig.resupplyIntervalPeriods)
      }),
      { numRuns: 100 },
    )
  })

  it('default config on Tuning_Seeds 1 to 20 generates delayCount delay labels that pass the checks', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const ds = generate(seed, defaultSynthConfig)
      const delays = ds.faultLabels.filter((l) => l.kind === 'delayedResupply')
      expect(delays.length, `seed ${seed}`).toBe(defaultSynthConfig.delayCount)
      const checked = checkDataset(ds, defaultSynthConfig.resupplyIntervalPeriods)
      expect(checked, `seed ${seed}`).toBe(defaultSynthConfig.delayCount)
    }
  })

  it('default config on Tuning_Seeds 1 to 20 satisfies the natural-decline invariant for every label', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const ds = generate(seed, defaultSynthConfig)
      expect(
        naturalDeclineViolations(ds, defaultSynthConfig.resupplyIntervalPeriods),
        `seed ${seed}`,
      ).toEqual([])
    }
  })
})

// Feature: synth, Property 4: Clean and spike series never stock out, and fault counts partition the grid
// **Validates: Requirements R4.4, R9.1, R9.2, R9.7**

// Not checked: for each Spike_Series, consumed outside the spike period equal
// to the same Series generated with spikeCount 0. Fault selection depends on
// spikeCount, so the same Series cannot be identified across the two runs.

const checkPartition = (
  seed: number,
  config: SynthConfig,
  ds: Dataset,
  again: Dataset,
): void => {
  const last = ds.periodCount - 1
  const interval = config.resupplyIntervalPeriods
  const kinds = ['delayedResupply', 'demandSurge', 'oneOffSpike', 'silentFacility']

  // R9.1: at most one label per Series; silent facility Series carry exactly one
  // silentFacility label.
  const labelsByKey = new Map<string, string[]>()
  for (const l of ds.faultLabels) {
    const k = keyOf(l.facilityId, l.commodityId)
    const list = labelsByKey.get(k) ?? []
    list.push(l.kind)
    labelsByKey.set(k, list)
  }
  for (const kindsOfSeries of labelsByKey.values()) {
    expect(kindsOfSeries.length).toBe(1)
  }

  // Label counts per kind equal the configured counts.
  const countOf = (kind: string): number =>
    ds.faultLabels.filter((l) => l.kind === kind).length
  expect(countOf('demandSurge')).toBe(config.surgeCount)
  expect(countOf('delayedResupply')).toBe(config.delayCount)
  expect(countOf('oneOffSpike')).toBe(config.spikeCount)
  expect(countOf('silentFacility')).toBe(config.commodityCount * config.silentCount)

  // Silent facilities: every one of their Series has the label.
  const silentFacilities = new Set(
    ds.faultLabels.filter((l) => l.kind === 'silentFacility').map((l) => l.facilityId),
  )
  expect(silentFacilities.size).toBe(config.silentCount)
  for (const f of silentFacilities) {
    for (const c of ds.commodities) {
      expect(labelsByKey.get(keyOf(f, c.id))).toEqual(['silentFacility'])
    }
  }

  // R9.2: Clean_Series count.
  const total = config.facilityCount * config.commodityCount
  const clean = total - labelsByKey.size
  expect(clean).toBe(
    total -
      (config.surgeCount +
        config.delayCount +
        config.spikeCount +
        config.commodityCount * config.silentCount),
  )

  // Per-Series report lookup.
  const byKey = new Map<string, Dataset['reports'][number][]>()
  for (const r of ds.reports) {
    const k = keyOf(r.facilityId, r.commodityId)
    const list = byKey.get(k) ?? []
    list.push(r)
    byKey.set(k, list)
  }

  // Plain boolean checks; the first few violations per check are collected and
  // asserted once per check after the loops.
  const MAX_KEPT = 5
  const violations: Record<string, unknown[]> = {
    'R4.4 report count equals periodCount': [],
    'R4.4 every period has a report': [],
    'R4.4 stockOnHand > 0': [],
    'R4.2/R8.8/R5.6 periodic delivery schedule': [],
    'R9.7 labels sorted by kind, facilityId, commodityId': [],
    'label kind is known': [],
  }
  const flag = (name: keyof typeof violations, ok: boolean, detail: () => unknown): void => {
    const list = violations[name]
    if (!ok && list.length < MAX_KEPT) list.push(detail())
  }

  for (const f of ds.facilities) {
    for (const c of ds.commodities) {
      const k = keyOf(f.id, c.id)
      const kind = labelsByKey.get(k)?.[0]
      if (kind !== undefined && kind !== 'oneOffSpike' && kind !== 'demandSurge') continue
      const reports = byKey.get(k) ?? []
      if (kind === undefined || kind === 'oneOffSpike') {
        // R4.4
        flag('R4.4 report count equals periodCount', reports.length === ds.periodCount, () => ({
          series: k,
          count: reports.length,
          periodCount: ds.periodCount,
        }))
        const periods = new Set(reports.map((r) => r.period))
        for (let p = 0; p <= last; p++) {
          flag('R4.4 every period has a report', periods.has(p), () => ({ series: k, period: p }))
        }
        for (const r of reports) {
          flag('R4.4 stockOnHand > 0', r.stockOnHand > 0, () => ({
            series: k,
            period: r.period,
            stockOnHand: r.stockOnHand,
          }))
        }
      }
      // R4.2, R8.8, R5.6: periodic delivery schedule.
      for (const r of reports) {
        const scheduled = r.period > 0 && r.period % interval === 0
        flag('R4.2/R8.8/R5.6 periodic delivery schedule', r.received > 0 === scheduled, () => ({
          series: k,
          period: r.period,
          received: r.received,
          scheduled,
        }))
      }
    }
  }

  // R9.7: sorted by kind, facilityId, commodityId; deterministic for a Seed.
  const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
  for (let i = 1; i < ds.faultLabels.length; i++) {
    const a = ds.faultLabels[i - 1]
    const b = ds.faultLabels[i]
    const order =
      cmp(a.kind, b.kind) || cmp(a.facilityId, b.facilityId) || cmp(a.commodityId, b.commodityId)
    flag('R9.7 labels sorted by kind, facilityId, commodityId', order <= 0, () => ({
      index: i,
      a,
      b,
    }))
  }
  for (const l of ds.faultLabels) {
    flag('label kind is known', kinds.includes(l.kind), () => ({ kind: l.kind }))
  }

  for (const name of Object.keys(violations)) expect(violations[name], name).toEqual([])
  expect(again.faultLabels).toEqual(ds.faultLabels)
  expect(seed).toBe(ds.seed)
}

describe('Property 4: Clean and spike series never stock out, and fault counts partition the grid', () => {
  it('holds for random valid grids and any Seed', () => {
    let runs = 0
    let checkedRuns = 0
    fc.assert(
      fc.property(faultConfig, anySeed, (config, seed) => {
        runs++
        const ds = generateOrInfeasible(seed, config)
        if (ds === null) return
        const again = generateOrInfeasible(seed, config)
        // Generation is deterministic, so a second rejection cannot differ.
        expect(again).not.toBeNull()
        checkPartition(seed, config, ds, again as Dataset)
        if (hasStockoutLabel(ds)) {
          expect(naturalDeclineViolations(ds, config.resupplyIntervalPeriods)).toEqual([])
          checkedRuns++
        }
      }),
      { numRuns: 100 },
    )
    console.log(`P4 random grids: ${checkedRuns}/${runs} runs reached a delay label`)
    expect(checkedRuns).toBeGreaterThanOrEqual(Math.ceil(MIN_SHARE * runs))
  }, 60000)

  it('holds for the default config and any Seed', () => {
    fc.assert(
      fc.property(anySeed, (seed) => {
        const ds = generate(seed, defaultSynthConfig)
        checkPartition(seed, defaultSynthConfig, ds, generate(seed, defaultSynthConfig))
        const labelled = new Set(ds.faultLabels.map((l) => keyOf(l.facilityId, l.commodityId)))
        expect(48 - labelled.size).toBe(37)
      }),
      { numRuns: 100 },
    )
  }, 60000)
})
