import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { buildSynthConfig } from '../synth/config'
import { generate } from '../synth/generate'
import type { Dataset } from '../synth/generate'
import { naiveFlagsAt } from '../synth/naive'
import { computeNaiveSweep, naivePresenceBySeries } from './comparison'

// Feature: opsroom-comparison, Property 10: Naive sweep slice matches
// naiveFlagSweep's own period index.
// Validates: Requirements 3.1, 3.2
//
// Run count: generate() is expensive, so one real Dataset (seed 101) is built
// once and checked at every period (periodCount = 30 checks), plus an
// fc.assert with numRuns = 20 over seeds on the same small grid.

const SMALL = {
  facilityCount: 6,
  commodityCount: 2,
  periodCount: 30,
}
const NUM_RUNS = 20
const KEY_SEP = '\u0000'
const keyOf = (f: string, c: string): string => `${f}${KEY_SEP}${c}`

// Independent oracle: naiveFlagsAt for each period, never touching the sweep.
const checkDataset = (dataset: Dataset, cfg: ReturnType<typeof buildSynthConfig>) => {
  const sweep = computeNaiveSweep(dataset, cfg)
  expect(sweep).toHaveLength(dataset.periodCount)
  for (let p = 0; p < dataset.periodCount; p++) {
    expect(sweep[p]).toEqual(naiveFlagsAt(dataset, p, cfg))
  }
  for (let p = 0; p < dataset.periodCount; p++) {
    const presence = naivePresenceBySeries(sweep, p)
    const expected = new Set<string>()
    for (let q = 0; q <= p; q++) {
      for (const f of naiveFlagsAt(dataset, q, cfg)) {
        expected.add(keyOf(f.facilityId, f.commodityId))
      }
    }
    expect(new Set(presence.keys())).toEqual(expected)
    for (const [key, { byPeriod }] of presence) {
      expect(byPeriod).toHaveLength(p + 1)
      const [fid, cid] = key.split(KEY_SEP)
      for (let q = 0; q <= p; q++) {
        const flagged = naiveFlagsAt(dataset, q, cfg).some(
          (f) => f.facilityId === fid && f.commodityId === cid,
        )
        expect(byPeriod[q]).toBe(flagged)
      }
    }
  }
}

describe('Feature: opsroom-comparison, Property 10', () => {
  const cfg = buildSynthConfig(SMALL)

  it('sweep[p] deep-equals naiveFlagsAt(p) for one real dataset, and presence marks flagged series', () => {
    const dataset = generate(101, cfg)
    const sweep = computeNaiveSweep(dataset, cfg)
    expect(sweep.some((flags) => flags.length > 0)).toBe(true)
    checkDataset(dataset, cfg)
  })

  it(`holds across seeds (numRuns ${NUM_RUNS})`, () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 100000 }), (seed) => {
        checkDataset(generate(seed, cfg), cfg)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})
