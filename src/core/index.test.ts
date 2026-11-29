import { describe, it, expect } from 'vitest'
import { emptyState, ingest, signalsAt } from './index'
import type { ReportEvent, State } from './types'

const rep = (over: Partial<ReportEvent> = {}): ReportEvent => ({
  facilityId: 'F1',
  commodityId: 'C1',
  period: 1,
  stockOnHand: 100,
  consumed: 10,
  received: 0,
  ...over,
})

const key = (f: string, c: string): string => `${f}\u0000${c}`

const snapshot = (s: State): State => structuredClone(s)

describe('ingest', () => {
  it('returns deeply equal state for invalid reports without throwing', () => {
    const s0 = ingest(emptyState(), rep())
    const invalid = [
      rep({ stockOnHand: NaN }),
      rep({ facilityId: '   ', period: 2 }),
      rep({ period: 2.5 }),
    ]
    for (const bad of invalid) {
      let out: State | undefined
      expect(() => {
        out = ingest(s0, bad)
      }).not.toThrow()
      expect(out).toEqual(s0)
    }
  })

  it('valid report after an invalid one gives the same result as without it', () => {
    const s0 = ingest(emptyState(), rep())
    const good = rep({ period: 2 })
    const withInvalid = ingest(ingest(s0, rep({ stockOnHand: NaN, period: 2 })), good)
    const without = ingest(s0, good)
    expect(withInvalid).toEqual(without)
  })

  it('ignores a duplicate period with same or different values', () => {
    const s0 = ingest(emptyState(), rep())
    const before = snapshot(s0)
    expect(ingest(s0, rep())).toEqual(before)
    const s1 = ingest(s0, rep({ stockOnHand: 5, consumed: 99 }))
    expect(s1).toEqual(before)
    expect(s1.series.get(key('F1', 'C1'))?.reports[0]?.stockOnHand).toBe(100)
  })

  it('ignores an out-of-order report', () => {
    const s0 = ingest(emptyState(), rep({ period: 5 }))
    const before = snapshot(s0)
    expect(ingest(s0, rep({ period: 3 }))).toEqual(before)
  })

  it('creates a new series with one report for a new pair', () => {
    const s0 = ingest(emptyState(), rep())
    const s1 = ingest(s0, rep({ facilityId: 'F2' }))
    expect(s1.series.size).toBe(2)
    expect(s1.series.get(key('F2', 'C1'))?.reports).toHaveLength(1)
  })

  it('leaves other series untouched', () => {
    const s0 = ingest(ingest(emptyState(), rep()), rep({ facilityId: 'F2' }))
    const other = s0.series.get(key('F2', 'C1'))
    const otherCopy = structuredClone(other)
    const s1 = ingest(s0, rep({ period: 2 }))
    expect(s1.series.get(key('F2', 'C1'))).toBe(other)
    expect(s1.series.get(key('F2', 'C1'))).toEqual(otherCopy)
    expect(s1.series.get(key('F1', 'C1'))?.reports).toHaveLength(2)
  })

  it('does not mutate inputs and returns new objects when accepting', () => {
    const s0 = ingest(emptyState(), rep())
    const r = rep({ period: 2 })
    const stateSnap = snapshot(s0)
    const reportSnap = structuredClone(r)
    const s1 = ingest(s0, r)
    expect(s0).toEqual(stateSnap)
    expect(r).toEqual(reportSnap)
    expect(s1).not.toBe(s0)
    expect(s1.series).not.toBe(s0.series)
    expect(s0.series.get(key('F1', 'C1'))?.reports).toHaveLength(1)
  })

  it('stores a copy of the report so later caller mutation has no effect', () => {
    const r = { ...rep() }
    const s1 = ingest(emptyState(), r)
    r.stockOnHand = 999
    r.consumed = 999
    const stored = s1.series.get(key('F1', 'C1'))?.reports[0]
    expect(stored?.stockOnHand).toBe(100)
    expect(stored?.consumed).toBe(10)
    expect(stored).not.toBe(r)
  })
})

describe('ingest + signalsAt', () => {
  it('worked example: stockout risk then consumption shift at period 10', () => {
    const consumed = [10, 10, 10, 10, 10, 10, 10, 14, 15, 16]
    const stock = [195, 185, 175, 165, 155, 145, 135, 121, 106, 90]
    let state = emptyState()
    for (let i = 0; i < 10; i++) {
      state = ingest(
        state,
        rep({ period: i + 1, consumed: consumed[i], stockOnHand: stock[i], received: 0 }),
      )
    }
    for (let p = 1; p <= 9; p++) {
      expect(signalsAt(state, p)).toEqual([])
    }
    expect(signalsAt(state, 10)).toEqual([
      {
        facilityId: 'F1',
        commodityId: 'C1',
        kind: 'stockoutRisk',
        tier: 'action',
        periodsOfStock: 6,
        raisedPeriod: 10,
      },
      {
        facilityId: 'F1',
        commodityId: 'C1',
        kind: 'consumptionShift',
        tier: 'advisory',
        periodsOfStock: 6,
        raisedPeriod: 10,
      },
    ])
  })

  it('wires two series: one stocks out, the other goes silent', () => {
    let state = emptyState()
    state = ingest(state, rep({ facilityId: 'F1', period: 1, stockOnHand: 20, consumed: 10 }))
    state = ingest(state, rep({ facilityId: 'F2', period: 1, stockOnHand: 100, consumed: 10 }))
    state = ingest(state, rep({ facilityId: 'F1', period: 2, stockOnHand: 10, consumed: 10 }))
    state = ingest(state, rep({ facilityId: 'F1', period: 3, stockOnHand: 0, consumed: 10 }))
    state = ingest(state, rep({ facilityId: 'F1', period: 4, stockOnHand: 0, consumed: 0 }))
    state = ingest(state, rep({ facilityId: 'F1', period: 5, stockOnHand: 0, consumed: 0 }))
    const out = signalsAt(state, 5)
    const f1 = out.filter((s) => s.facilityId === 'F1')
    const f2 = out.filter((s) => s.facilityId === 'F2')
    expect(f1.some((s) => s.kind === 'stockout')).toBe(true)
    expect(f2.some((s) => s.kind === 'silent')).toBe(true)
    expect(out.length).toBeGreaterThan(0)
    const firstF2 = out.findIndex((s) => s.facilityId === 'F2')
    const firstF1 = out.findIndex((s) => s.facilityId === 'F1')
    expect(firstF1).toBeGreaterThanOrEqual(0)
    expect(firstF2).toBeGreaterThanOrEqual(0)
    expect(firstF1).toBeLessThan(firstF2)
  })

  it('returns [] for an invalid Reading_Period and leaves state unchanged', () => {
    const state = ingest(emptyState(), rep())
    const before = snapshot(state)
    for (const p of [NaN, -1, 2.5]) {
      expect(signalsAt(state, p)).toEqual([])
      expect(state).toEqual(before)
    }
  })

  it('returns [] for a Reading_Period before any report', () => {
    const state = ingest(emptyState(), rep({ period: 5 }))
    expect(signalsAt(state, 4)).toEqual([])
    expect(signalsAt(state, 0)).toEqual([])
  })
})
