import { describe, expect, it } from 'vitest'
import { defaultConfig } from './config'
import { emptySeries, forecastConsumption, stepSeries } from './filter'
import {
  consumptionShiftSignal,
  dataQualitySignal,
  orderByUrgency,
  silentSignal,
  stockSignals,
} from './signals'
import type { ReportEvent, Series, Signal } from './types'

const FAC = 'F'
const COM = 'C'

type R = readonly [period: number, stock: number, consumed: number, received: number]

const rep = ([period, stockOnHand, consumed, received]: R): ReportEvent => ({
  facilityId: FAC,
  commodityId: COM,
  period,
  stockOnHand,
  consumed,
  received,
})

const build = (rows: ReadonlyArray<R>): Series =>
  rows.reduce(
    (s, row) => stepSeries(s, rep(row), defaultConfig).series,
    emptySeries(FAC, COM),
  )

// n balanced reports, periods 1..n: stock 1000, consumed 10, received 10.
const steady = (n: number): R[] =>
  Array.from({ length: n }, (_, i): R => [i + 1, 1000, 10, 10])

const cfg = defaultConfig

describe('stockout', () => {
  it('raised at the start of the zero-stock run with periodsOfStock 0', () => {
    const s = build([...steady(5), [6, 0, 0, 0], [7, 0, 0, 0]])
    const out = stockSignals(s, 7, cfg)
    expect(out).toHaveLength(1)
    expect(out[0].kind).toBe('stockout')
    expect(out[0].periodsOfStock).toBe(0)
    expect(out[0].raisedPeriod).toBe(6)
  })
  it('absent with ample stock', () => {
    expect(stockSignals(build(steady(8)), 8, cfg)).toEqual([])
  })
  it('stockout wins over stockoutRisk at stock 0: exactly one signal', () => {
    const s = build([...steady(8), [9, 0, 0, 0]])
    const out = stockSignals(s, 9, cfg)
    expect(out).toHaveLength(1)
    expect(out[0].kind).toBe('stockout')
  })
})

describe('stockoutRisk', () => {
  it('raised when stock is low versus lead time', () => {
    const s = build([...steady(8), [9, 50, 10, 0]])
    const out = stockSignals(s, 9, cfg)
    expect(out).toHaveLength(1)
    expect(out[0].kind).toBe('stockoutRisk')
    expect(out[0].periodsOfStock).toBeCloseTo(5)
    expect(out[0].raisedPeriod).toBe(9)
  })
  it('absent with ample stock', () => {
    const out = stockSignals(build(steady(9)), 9, cfg)
    expect(out).toEqual([])
  })
})

describe('silent', () => {
  const s = build(steady(4))
  it('raised at latest + silencePeriods, stable at later reading periods', () => {
    const a = silentSignal(s, 6, cfg)
    expect(a?.kind).toBe('silent')
    expect(a?.raisedPeriod).toBe(6)
    expect(silentSignal(s, 9, cfg)?.raisedPeriod).toBe(6)
  })
  it('absent when gap < silencePeriods', () => {
    expect(silentSignal(s, 5, cfg)).toBeNull()
  })
})

describe('consumptionShift', () => {
  const shifted = build([...steady(7), [8, 1000, 20, 20], [9, 1000, 20, 20], [10, 1000, 20, 20]])
  it('active at the confirming period and at a later reading period', () => {
    const a = consumptionShiftSignal(shifted, 10, cfg)
    expect(a?.kind).toBe('consumptionShift')
    expect(a?.raisedPeriod).toBe(10)
    expect(consumptionShiftSignal(shifted, 13, cfg)?.raisedPeriod).toBe(10)
  })
  it('gone once the next accepted report exists', () => {
    const next = build([
      ...steady(7),
      [8, 1000, 20, 20],
      [9, 1000, 20, 20],
      [10, 1000, 20, 20],
      [11, 1000, 20, 20],
    ])
    expect(consumptionShiftSignal(next, 11, cfg)).toBeNull()
    expect(consumptionShiftSignal(next, 13, cfg)).toBeNull()
  })
  it('transient spikes (1 or 2 breaches) raise nothing', () => {
    const one = build([...steady(7), [8, 1000, 20, 20]])
    const two = build([...steady(7), [8, 1000, 20, 20], [9, 1000, 20, 20]])
    expect(consumptionShiftSignal(one, 8, cfg)).toBeNull()
    expect(consumptionShiftSignal(two, 9, cfg)).toBeNull()
  })
})

describe('dataQuality', () => {
  it('raised when unbalanced by more than tolerance', () => {
    // expected 1000 + 0 - 10 = 990; actual 1000; diff 10 > 1
    const s = build([...steady(3), [4, 1000, 10, 0]])
    const out = dataQualitySignal(s, 4, cfg)
    expect(out?.kind).toBe('dataQuality')
    expect(out?.raisedPeriod).toBe(4)
  })
  it('absent when difference equals tolerance', () => {
    const s = build([...steady(3), [4, 991, 10, 0]])
    expect(dataQualitySignal(s, 4, cfg)).toBeNull()
  })
  it('absent when periods are not consecutive', () => {
    const s = build([...steady(3), [5, 1000, 10, 0]])
    expect(dataQualitySignal(s, 5, cfg)).toBeNull()
  })
})

describe('no reports at or before the reading period', () => {
  it('every function gives no signal', () => {
    const empty = emptySeries(FAC, COM)
    const later = build(steady(3))
    for (const [s, p] of [[empty, 5] as const, [later, 0] as const]) {
      expect(stockSignals(s, p, cfg)).toEqual([])
      expect(silentSignal(s, p, cfg)).toBeNull()
      expect(consumptionShiftSignal(s, p, cfg)).toBeNull()
      expect(dataQualitySignal(s, p, cfg)).toBeNull()
    }
  })
})

describe('orderByUrgency', () => {
  const mk = (
    kind: Signal['kind'],
    periodsOfStock: number | null,
    facilityId: string,
    commodityId = 'c',
  ): Signal => ({
    facilityId,
    commodityId,
    kind,
    tier: kind === 'consumptionShift' || kind === 'dataQuality' ? 'advisory' : 'action',
    periodsOfStock,
    raisedPeriod: 1,
  })
  const sorted: Signal[] = [
    mk('stockout', 0, 'a'),
    mk('stockoutRisk', 2, 'z'),
    mk('stockoutRisk', 3, 'B'), // 'B' < 'a' in code-unit order (localeCompare differs)
    mk('stockoutRisk', 3, 'a', 'Z'), // 'Z' < 'z' in code-unit order
    mk('stockoutRisk', 3, 'a', 'z'),
    mk('silent', null, 'a'),
    mk('consumptionShift', 1, 'a'),
    mk('consumptionShift', null, 'a'),
    mk('dataQuality', null, 'a'),
  ]
  it('sorts by kind, periodsOfStock (null last), facilityId, commodityId', () => {
    const shuffled = [sorted[5], sorted[2], sorted[8], sorted[0], sorted[4], sorted[7], sorted[1], sorted[6], sorted[3]]
    expect(orderByUrgency(shuffled)).toEqual(sorted)
  })
  it('is independent of input order and does not mutate input', () => {
    const a = [...sorted].reverse()
    const b = [...sorted.slice(4), ...sorted.slice(0, 4)]
    const aCopy = [...a]
    expect(orderByUrgency(a)).toEqual(orderByUrgency(b))
    expect(a).toEqual(aCopy)
  })
})

describe('R17.2: raisedPeriod follows the filter replay, not a stock-only scan', () => {
  // Balanced series (received 0, stock falls by consumed each period).
  // p1..p7: consumed 10, stock 150,140,...,90 -> baseline mean 10, variance 0.
  // p8..p10: consumed 20 (> 10 + 3*max(0,1) = 13): breach runs 1,2, then 3 = persistK,
  //   so a structural shift is confirmed at p10 with baseline mean 20. Stock 70, 50, 30.
  // Replay Periods_Of_Stock as of each report (leadTime 7); the forecast is the floored
  // baseline mean, so the open breach run does not raise it:
  //   p6: 100/10 = 10      p7: 90/10 = 9  (not at risk)
  //   p8: breachRun 1, F = baseline 10 -> 70/10 = 7 (not < 7, not at risk)
  //   p9: breachRun 2, F = 10 -> 50/10 = 5 (at risk)
  //   p10: shift confirmed, baseline 20, F = 20 -> 30/20 = 1.5 (at risk)
  //   The risk run therefore starts at p9 => replay raisedPeriod = 9.
  // Naive scan with the current F = 20 applied to every earlier report:
  //   p7 90/20 = 4.5, p6 5, p5 5.5, p4 6, p3 6.5 (all < 7), p2 140/20 = 7 (not < 7) => start p3.
  const s = build([
    [1, 150, 10, 0],
    [2, 140, 10, 0],
    [3, 130, 10, 0],
    [4, 120, 10, 0],
    [5, 110, 10, 0],
    [6, 100, 10, 0],
    [7, 90, 10, 0],
    [8, 70, 20, 0],
    [9, 50, 20, 0],
    [10, 30, 20, 0],
  ])
  it('replay gives 9 while a naive scan gives 3', () => {
    const out = stockSignals(s, 10, cfg)
    expect(out).toHaveLength(1)
    expect(out[0].kind).toBe('stockoutRisk')
    const replayStart = out[0].raisedPeriod

    const F = forecastConsumption(s, cfg)
    expect(F).toBe(20)
    let i = s.reports.length - 1
    while (i > 0 && s.reports[i - 1].stockOnHand / F < cfg.leadTimePeriods) {
      i -= 1
    }
    const naiveStart = s.reports[i].period

    expect(replayStart).toBe(9)
    expect(naiveStart).toBe(3)
    expect(replayStart).not.toBe(naiveStart)
  })
})
