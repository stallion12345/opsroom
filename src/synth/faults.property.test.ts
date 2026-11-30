import { describe, it, expect } from 'vitest'
import * as fc from 'fast-check'
import { generate } from './generate'
import type { Dataset } from './generate'
import { defaultSynthConfig, buildSynthConfig } from './config'
import type { SynthConfig } from './config'

// Feature: synth, Property 3: Fault labels are consistent with the data
// **Validates: Requirements R9.3, R9.4, R9.5, R9.6**

const MAX_SEED = 4294967295

const anySeed = fc.oneof(
  fc.integer({ min: 0, max: MAX_SEED }),
  fc.constantFrom(0, MAX_SEED),
)

// Random valid grids that fit the faults. Counts are clamped in order to the
// capacity left, so no filtering is needed.
const faultConfig: fc.Arbitrary<SynthConfig> = fc
  .record({
    facilityCount: fc.integer({ min: 2, max: 8 }),
    commodityCount: fc.integer({ min: 1, max: 4 }),
    periodCount: fc.integer({ min: 25, max: 90 }),
    resupplyIntervalPeriods: fc.integer({ min: 3, max: 10 }),
    safetyPeriods: fc.integer({ min: 7, max: 12 }),
    openingStock: fc.integer({ min: 200, max: 2000 }),
    surgeCount: fc.integer({ min: 0, max: 2 }),
    delayCount: fc.integer({ min: 0, max: 2 }),
    spikeCount: fc.integer({ min: 0, max: 2 }),
    silentCount: fc.integer({ min: 0, max: 1 }),
  })
  .map((r) => {
    const silentCount = Math.min(r.silentCount, r.facilityCount - 1)
    let room = (r.facilityCount - silentCount) * r.commodityCount
    const surgeCount = Math.min(r.surgeCount, room)
    room -= surgeCount
    const delayCount = Math.min(r.delayCount, room)
    room -= delayCount
    const spikeCount = Math.min(r.spikeCount, room)
    return buildSynthConfig({ ...r, silentCount, surgeCount, delayCount, spikeCount })
  })

const keyOf = (f: string, c: string): string => `${f}/${c}`

const checkDataset = (ds: Dataset): void => {
  const last = ds.periodCount - 1
  const byKey = new Map<string, Dataset['reports'][number][]>()
  for (const r of ds.reports) {
    const k = keyOf(r.facilityId, r.commodityId)
    const list = byKey.get(k) ?? []
    list.push(r)
    byKey.set(k, list)
  }

  const stockoutKeys = new Set<string>()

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
}

describe('Property 3: Fault labels are consistent with the data', () => {
  it('holds for random valid grids and any Seed', () => {
    fc.assert(
      fc.property(faultConfig, anySeed, (config, seed) => {
        checkDataset(generate(seed, config))
      }),
      { numRuns: 100 },
    )
  })

  it('holds for the default config and any Seed', () => {
    fc.assert(
      fc.property(anySeed, (seed) => {
        checkDataset(generate(seed, defaultSynthConfig))
      }),
      { numRuns: 100 },
    )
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
    fc.assert(
      fc.property(faultConfig, anySeed, (config, seed) => {
        checkPartition(seed, config, generate(seed, config), generate(seed, config))
      }),
      { numRuns: 100 },
    )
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
