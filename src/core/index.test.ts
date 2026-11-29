import { describe, it, expect } from 'vitest'
import { emptyState, ingest } from './index'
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
