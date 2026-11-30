import { describe, it, expect } from 'vitest'
import * as fc from 'fast-check'
import { generate } from './generate'
import { defaultSynthConfig, buildSynthConfig } from './config'
import type { ReportEvent } from '../core/types'

// Feature: synth, Property 1: Determinism and distinctness
// **Validates: Requirements R1.1, R1.2, R1.4, R1.5, R1.6**

const MAX_SEED = 4294967295

const anySeed = fc.oneof(
  fc.integer({ min: 0, max: MAX_SEED }),
  fc.constantFrom(0, MAX_SEED),
)

const SEED_POOL: number[] = [
  ...Array.from({ length: 20 }, (_, i) => i + 1),
  ...Array.from({ length: 20 }, (_, i) => i + 101),
]

describe('Property 1: Determinism and distinctness', () => {
  it('same Seed gives deeply equal datasets and leaves the config untouched', () => {
    fc.assert(
      fc.property(anySeed, (seed) => {
        const snapshot = structuredClone(defaultSynthConfig)
        const a = generate(seed, defaultSynthConfig)
        const b = generate(seed, defaultSynthConfig)
        expect(b).toEqual(a)
        expect(b.reports).toEqual(a.reports)
        expect(defaultSynthConfig).toEqual(snapshot)
      }),
      { numRuns: 100 },
    )
  }, 60_000)

  it('two different Seeds from 1..20 and 101..120 give different reports', () => {
    fc.assert(
      fc.property(
        fc
          .tuple(fc.constantFrom(...SEED_POOL), fc.constantFrom(...SEED_POOL))
          .filter(([a, b]) => a !== b),
        ([a, b]) => {
          const ra = generate(a, defaultSynthConfig).reports
          const rb = generate(b, defaultSynthConfig).reports
          expect(ra).not.toEqual(rb)
        },
      ),
      { numRuns: 100 },
    )
  })

  it('all 40 pooled Seeds produce pairwise distinct reports', () => {
    const byFingerprint = new Map<string, number[]>()
    const reportsBySeed = new Map<number, unknown>()
    for (const seed of SEED_POOL) {
      const { reports } = generate(seed, defaultSynthConfig)
      reportsBySeed.set(seed, reports)
      const fp = JSON.stringify(reports)
      const list = byFingerprint.get(fp) ?? []
      list.push(seed)
      byFingerprint.set(fp, list)
    }
    for (const seeds of byFingerprint.values()) {
      for (let i = 0; i < seeds.length; i++) {
        for (let j = i + 1; j < seeds.length; j++) {
          expect(reportsBySeed.get(seeds[i])).not.toEqual(
            reportsBySeed.get(seeds[j]),
          )
        }
      }
    }
    expect(byFingerprint.size).toBe(SEED_POOL.length)
  })

  it.each([
    NaN,
    Infinity,
    -Infinity,
    -1,
    2.5,
    4294967296,
    '3',
    null,
    undefined,
    {},
  ] as unknown[])('rejects invalid Seed %s with an Error and leaves config unchanged', (bad) => {
    const snapshot = structuredClone(defaultSynthConfig)
    let caught: unknown
    try {
      generate(bad as number, defaultSynthConfig)
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(Error)
    expect((caught as Error).message).toContain(String(bad))
    expect(defaultSynthConfig).toEqual(snapshot)
  })
})

// Feature: synth, Property 2: Reports are valid and balanced
// **Validates: Requirements R3.1, R3.2, R3.3, R3.4**

const MAX_STOCK_VALUE = 999_999_999

// Small valid grids. Fault counts are 0 because faults do not exist yet.
// openingStock starts at 1 (0 is covered by a separate documented edge case).
const smallConfig = fc
  .record({
    facilityCount: fc.integer({ min: 1, max: 5 }),
    commodityCount: fc.integer({ min: 1, max: 4 }),
    periodCount: fc.integer({ min: 1, max: 40 }),
    resupplyIntervalPeriods: fc.integer({ min: 1, max: 10 }),
    safetyPeriods: fc.integer({ min: 7, max: 14 }),
    openingStock: fc.integer({ min: 1, max: 2000 }),
  })
  .map((o) =>
    buildSynthConfig({
      ...o,
      surgeCount: 0,
      delayCount: 0,
      silentCount: 0,
      spikeCount: 0,
    }),
  )

describe('Property 2: Reports are valid and balanced', () => {
  it('every report is in range, balanced, positive and follows the resupply schedule', () => {
    fc.assert(
      fc.property(smallConfig, anySeed, (config, seed) => {
        const ds = generate(seed, config)
        const opening = config.openingStock as number
        const interval = config.resupplyIntervalPeriods
        const idPattern = /^[A-Za-z0-9_-]{1,64}$/
        const lastBySeries = new Map<string, ReportEvent>()
        let prevPeriod = -1

        // Plain boolean checks; the first few violations are collected and
        // asserted once per check after the loop.
        const MAX_KEPT = 5
        const names = [
          'R3.1 period is an integer in range',
          'R3.2 ids match the id pattern',
          'R3.1 stock values are integers in range',
          'reports are non-decreasing by period',
          'first report balances against opening stock',
          'at most one report per series per period',
          'consecutive reports balance',
          'R4.4 stockOnHand > 0',
          'R4.2 delivery exactly on schedule',
          'weak R4.3 lower bound after delivery',
        ] as const
        const violations: Record<string, unknown[]> = {}
        for (const n of names) violations[n] = []
        const flag = (
          name: (typeof names)[number],
          ok: boolean,
          detail: () => unknown,
        ): void => {
          const list = violations[name]
          if (!ok && list.length < MAX_KEPT) list.push(detail())
        }

        for (const r of ds.reports) {
          const where = { period: r.period, facilityId: r.facilityId, commodityId: r.commodityId }
          // R3.1 / R3.2: value ranges and ids
          flag(
            names[0],
            Number.isInteger(r.period) && r.period >= 0 && r.period <= config.periodCount - 1,
            () => ({ ...where, last: config.periodCount - 1 }),
          )
          flag(
            names[1],
            idPattern.test(r.facilityId) && idPattern.test(r.commodityId),
            () => where,
          )
          flag(
            names[2],
            [r.stockOnHand, r.consumed, r.received].every(
              (v) => Number.isInteger(v) && v >= 0 && v <= MAX_STOCK_VALUE,
            ),
            () => ({ ...where, stockOnHand: r.stockOnHand, consumed: r.consumed, received: r.received }),
          )

          // non-decreasing by period
          flag(names[3], r.period >= prevPeriod, () => ({ ...where, prevPeriod }))
          prevPeriod = r.period

          const key = `${r.facilityId}|${r.commodityId}`
          const last = lastBySeries.get(key)
          if (last === undefined) {
            // first report balances against the configured opening stock
            flag(
              names[4],
              Math.abs(r.stockOnHand - (opening + r.received - r.consumed)) === 0,
              () => ({ ...where, opening, stockOnHand: r.stockOnHand, received: r.received, consumed: r.consumed }),
            )
          } else {
            // at most one report per series per period
            flag(names[5], r.period > last.period, () => ({ ...where, lastPeriod: last.period }))
            if (r.period === last.period + 1) {
              flag(
                names[6],
                Math.abs(r.stockOnHand - (last.stockOnHand + r.received - r.consumed)) === 0,
                () => ({
                  ...where,
                  lastStock: last.stockOnHand,
                  stockOnHand: r.stockOnHand,
                  received: r.received,
                  consumed: r.consumed,
                }),
              )
            }
          }
          lastBySeries.set(key, r)

          // R4.4 for fault-free series
          flag(names[7], r.stockOnHand > 0, () => ({ ...where, stockOnHand: r.stockOnHand }))

          // R4.2: deliveries exactly at p > 0 with p % interval === 0
          const isDelivery = r.period > 0 && r.period % interval === 0
          flag(names[8], r.received > 0 === isDelivery, () => ({
            ...where,
            received: r.received,
            isDelivery,
          }))

          // Weak R4.3 lower bound: stock right after delivery is at least
          // safetyPeriods * baseRate with baseRate >= 1. The exact bound needs
          // the per-series base rate, which is not exported.
          if (isDelivery) {
            flag(names[9], r.stockOnHand + r.consumed >= config.safetyPeriods, () => ({
              ...where,
              stockOnHand: r.stockOnHand,
              consumed: r.consumed,
              safetyPeriods: config.safetyPeriods,
            }))
          }
        }

        for (const n of names) expect(violations[n], n).toEqual([])
      }),
      { numRuns: 100 },
    )
  }, 60_000)

  // Known edge case, pending a user decision: with openingStock 0 and no
  // delivery at period 0 (R4.2), a series reports stockOnHand 0 until its
  // first delivery. This asserts what the code currently does.
  it('documents openingStock 0: stockOnHand is 0 before the first delivery', () => {
    const config = buildSynthConfig({
      facilityCount: 2,
      commodityCount: 2,
      periodCount: 10,
      resupplyIntervalPeriods: 5,
      openingStock: 0,
      surgeCount: 0,
      delayCount: 0,
      silentCount: 0,
      spikeCount: 0,
    })
    const { reports } = generate(1, config)
    const early = reports.filter((r) => r.period < 5)
    expect(early.length).toBeGreaterThan(0)
    for (const r of early) {
      expect(r.stockOnHand).toBe(0)
      expect(r.consumed).toBe(0)
      expect(r.received).toBe(0)
    }
  })
})

// Feature: synth, Property 5: Every generated Report is accepted by Cyberstride
// **Validates: Requirements R16.3, R16.4**

import { emptyState, ingest } from '../core/index'
import { defaultConfig } from '../core/config'

describe('Property 5: Every generated Report is accepted by Cyberstride', () => {
  it('ingest never returns the same State reference for any generated report', () => {
    fc.assert(
      fc.property(anySeed, (seed) => {
        const ds = generate(seed, defaultSynthConfig)
        let state = emptyState()
        ds.reports.forEach((report, index) => {
          const next = ingest(state, report, defaultConfig)
          expect(
            next !== state,
            `seed ${seed}: report at index ${index} was rejected: ${JSON.stringify(report)}`,
          ).toBe(true)
          state = next
        })
      }),
      { numRuns: 20 },
    )
  }, 120_000)
})
