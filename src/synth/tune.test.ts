import { describe, expect, it } from 'vitest'
import { buildCandidateGrid, buildNaiveGrid } from './tune'

const expectedCores = [
  { alpha: 0.1, kSigma: 2, persistK: 2 },
  { alpha: 0.1, kSigma: 2, persistK: 3 },
  { alpha: 0.1, kSigma: 3, persistK: 2 },
  { alpha: 0.1, kSigma: 3, persistK: 3 },
  { alpha: 0.2, kSigma: 2, persistK: 2 },
  { alpha: 0.2, kSigma: 2, persistK: 3 },
  { alpha: 0.2, kSigma: 3, persistK: 2 },
  { alpha: 0.2, kSigma: 3, persistK: 3 },
  { alpha: 0.3, kSigma: 2, persistK: 2 },
  { alpha: 0.3, kSigma: 2, persistK: 3 },
  { alpha: 0.3, kSigma: 3, persistK: 2 },
  { alpha: 0.3, kSigma: 3, persistK: 3 },
]

describe('buildCandidateGrid', () => {
  it('returns the 12 distinct core overrides in nested order', () => {
    const grid = buildCandidateGrid(12)
    expect(grid.map((c) => c.core)).toEqual(expectedCores)
    expect(new Set(grid.map((c) => JSON.stringify(c.core))).size).toBe(12)
  })

  it('cycles back to the first candidate at count 13', () => {
    const grid = buildCandidateGrid(13)
    expect(grid).toHaveLength(13)
    expect(grid[12].core).toEqual(expectedCores[0])
  })

  it('rejects a non-positive or non-integer count', () => {
    expect(() => buildCandidateGrid(0)).toThrow()
    expect(() => buildCandidateGrid(1.5)).toThrow()
  })
})

describe('buildNaiveGrid', () => {
  it('returns the 9 pairs, stock level outer', () => {
    const expected = [30, 60, 90].flatMap((naiveStockLevel) =>
      [15, 30, 60].map((naiveConsumptionLimit) => ({
        naiveStockLevel,
        naiveConsumptionLimit,
      })),
    )
    expect(buildNaiveGrid()).toEqual(expected)
    expect(expected).toHaveLength(9)
  })
})
