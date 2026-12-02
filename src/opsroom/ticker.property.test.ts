import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { ReportEvent } from '../core/types'
import type { Dataset } from '../synth/generate'
import { tickerLines } from './ticker'

// ---------------------------------------------------------------------------
// Shared generators
// ---------------------------------------------------------------------------

const LINE_FORMAT = /^F\d{2,} C\d+ P\d{3,} S\d{4,} C\d{3,} R\d{3,}$/

const PERIODS: ReadonlyArray<number> = [0, 1, 2, 3, 42, 999, 1000, 12345]

// Values that are sometimes narrower, equal to, or wider than their pad.
const narrowOrWide = (pad: number): fc.Arbitrary<number> =>
  fc.oneof(
    { weight: 3, arbitrary: fc.integer({ min: 0, max: 10 ** pad - 1 }) },
    { weight: 1, arbitrary: fc.integer({ min: 10 ** pad, max: 10 ** (pad + 4) }) },
  )

const arbPeriod: fc.Arbitrary<number> = fc.constantFrom(...PERIODS)

const arbFacilityIds: fc.Arbitrary<ReadonlyArray<string>> = fc
  .integer({ min: 1, max: 4 })
  .map((n) => Array.from({ length: n }, (_, i) => `F${String(i + 1).padStart(2, '0')}`))

const arbCommodityIds: fc.Arbitrary<ReadonlyArray<string>> = fc
  .integer({ min: 1, max: 3 })
  .map((n) => Array.from({ length: n }, (_, i) => `C${i + 1}`))

const arbReport = (
  facilityIds: ReadonlyArray<string>,
  commodityIds: ReadonlyArray<string>,
): fc.Arbitrary<ReportEvent> =>
  fc.record({
    facilityId: fc.oneof(
      { weight: 12, arbitrary: fc.constantFrom(...facilityIds) },
      { weight: 1, arbitrary: fc.constant('F-unknown') },
    ),
    commodityId: fc.oneof(
      { weight: 12, arbitrary: fc.constantFrom(...commodityIds) },
      { weight: 1, arbitrary: fc.constant('C-unknown') },
    ),
    period: arbPeriod,
    stockOnHand: narrowOrWide(4),
    consumed: narrowOrWide(3),
    received: narrowOrWide(3),
  })

const arbDataset: fc.Arbitrary<Dataset> = fc
  .tuple(arbFacilityIds, arbCommodityIds)
  .chain(([facilityIds, commodityIds]) =>
    fc.array(arbReport(facilityIds, commodityIds), { maxLength: 24 }).map(
      (reports): Dataset => ({
        seed: 1,
        facilities: facilityIds.map((id) => ({ id })),
        commodities: commodityIds.map((id) => ({ id, label: id })),
        periodCount: 12346,
        reports,
        faultLabels: [],
      }),
    ),
  )

// Bias the period toward ones that actually have reports.
const arbDatasetAndPeriod: fc.Arbitrary<readonly [Dataset, number]> = arbDataset.chain(
  (dataset) =>
    fc
      .oneof(
        arbPeriod,
        dataset.reports.length > 0
          ? fc.constantFrom(...dataset.reports.map((r) => r.period))
          : arbPeriod,
      )
      .map((period) => [dataset, period] as const),
)

// A dataset, a period, and the same dataset with its reports in another order.
const arbDatasetPeriodShuffled: fc.Arbitrary<
  readonly [Dataset, number, Dataset]
> = arbDatasetAndPeriod.chain(([dataset, period]) =>
  fc
    .shuffledSubarray([...dataset.reports], {
      minLength: dataset.reports.length,
      maxLength: dataset.reports.length,
    })
    .map((reports) => [dataset, period, { ...dataset, reports }] as const),
)

// Parse the facility number (F field) and commodity number (first C field).
const parseNumbers = (line: string): readonly [number, number] => {
  const match = /^F(\d+) C(\d+) /.exec(line)
  expect(match).not.toBeNull()
  return [Number(match?.[1]), Number(match?.[2])]
}

// Recursively freeze so any write throws in strict mode (ES modules are strict).
const deepFreeze = (value: unknown): void => {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return
  Object.freeze(value)
  for (const child of Object.values(value)) deepFreeze(child)
}

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

describe('ticker properties', () => {
  describe('line format', () => {
    // Feature: opsroom-ticker, Property 1: Every line matches the format
    // **Validates: Requirements 1.1, 1.2, 1.3**
    it('every line matches the ticker format', () => {
      fc.assert(
        fc.property(arbDatasetAndPeriod, ([dataset, period]) => {
          for (const line of tickerLines(dataset, period)) {
            expect(line).toMatch(LINE_FORMAT)
          }
        }),
        { numRuns: 200 },
      )
    })
  })

  describe('one line per report at the period', () => {
    // Feature: opsroom-ticker, Property 2: One line per report at the period
    // **Validates: Requirements 2.1, 2.3, 3.1**
    it('line count equals the rostered reports at the period and every P field is the period', () => {
      fc.assert(
        fc.property(arbDatasetAndPeriod, ([dataset, period]) => {
          const facilityIds = new Set(dataset.facilities.map((f) => f.id))
          const commodityIds = new Set(dataset.commodities.map((c) => c.id))
          const expected = dataset.reports.filter(
            (r) =>
              r.period === period &&
              facilityIds.has(r.facilityId) &&
              commodityIds.has(r.commodityId),
          ).length

          const lines = tickerLines(dataset, period)
          expect(lines).toHaveLength(expected)

          for (const line of lines) {
            const match = /\sP(\d+)\s/.exec(line)
            expect(match).not.toBeNull()
            expect(Number(match?.[1])).toBe(period)
          }

          if (!dataset.reports.some((r) => r.period === period)) {
            expect(lines).toEqual([])
          }
        }),
        { numRuns: 200 },
      )
    })

    it('a period with no reports gives an empty list', () => {
      // 7 is never a generated report period, so no report matches it.
      expect(PERIODS).not.toContain(7)
      fc.assert(
        fc.property(arbDataset, (dataset) => {
          expect(tickerLines(dataset, 7)).toEqual([])
        }),
        { numRuns: 100 },
      )
    })
  })

  describe('stable order', () => {
    // Feature: opsroom-ticker, Property 3: Stable order
    // **Validates: Requirements 2.2, 3.2**
    it('lines are sorted by facility then commodity number, numerically', () => {
      fc.assert(
        fc.property(arbDatasetAndPeriod, ([dataset, period]) => {
          const parsed = tickerLines(dataset, period).map(parseNumbers)
          for (let i = 1; i < parsed.length; i++) {
            const [pf, pc] = parsed[i - 1]
            const [f, c] = parsed[i]
            expect(pf < f || (pf === f && pc <= c)).toBe(true)
          }
        }),
        { numRuns: 200 },
      )
    })

    it('shuffling the reports gives identical output', () => {
      fc.assert(
        fc.property(arbDatasetPeriodShuffled, ([dataset, period, shuffled]) => {
          expect(tickerLines(shuffled, period)).toEqual(tickerLines(dataset, period))
        }),
        { numRuns: 200 },
      )
    })

    it('calling twice gives deeply equal output', () => {
      fc.assert(
        fc.property(arbDatasetAndPeriod, ([dataset, period]) => {
          expect(tickerLines(dataset, period)).toEqual(tickerLines(dataset, period))
        }),
        { numRuns: 200 },
      )
    })
  })

  describe('padding round-trip', () => {
    const PAD_WIDTHS: ReadonlyArray<number> = [2, 1, 3, 4, 3, 3]
    const FIELDS = /^F(\d+) C(\d+) P(\d+) S(\d+) C(\d+) R(\d+)$/

    const compareTuples = (
      a: ReadonlyArray<number>,
      b: ReadonlyArray<number>,
    ): number => {
      for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i]) return a[i] - b[i]
      }
      return 0
    }

    // Feature: opsroom-ticker, Property 4: Padding round-trips the numbers
    // **Validates: Requirements 1.1, 1.2, 1.3, 1.4**
    it('parsed fields match the source reports, are at least pad wide, and never truncate', () => {
      fc.assert(
        fc.property(arbDatasetAndPeriod, ([dataset, period]) => {
          // Oracle: 1-based roster positions looked up independently.
          const expected: number[][] = []
          for (const r of dataset.reports) {
            if (r.period !== period) continue
            const fi = dataset.facilities.findIndex((f) => f.id === r.facilityId)
            const ci = dataset.commodities.findIndex((c) => c.id === r.commodityId)
            if (fi < 0 || ci < 0) continue
            expected.push([fi + 1, ci + 1, r.period, r.stockOnHand, r.consumed, r.received])
          }

          const lines = tickerLines(dataset, period)
          expect(lines).toHaveLength(expected.length)

          const actual: number[][] = lines.map((line) => {
            const match = FIELDS.exec(line)
            expect(match).not.toBeNull()
            const digits = (match ?? []).slice(1)
            expect(digits).toHaveLength(6)
            const nums = digits.map(Number)
            digits.forEach((d, i) => {
              // At least the pad width.
              expect(d.length).toBeGreaterThanOrEqual(PAD_WIDTHS[i])
              // Never truncated: exactly the number padded with leading zeros.
              expect(d).toBe(String(nums[i]).padStart(PAD_WIDTHS[i], '0'))
            })
            return nums
          })

          expected.sort(compareTuples)
          actual.sort(compareTuples)
          expect(actual).toEqual(expected)
        }),
        { numRuns: 300 },
      )
    })
  })

  describe('input immutability', () => {
    // Feature: opsroom-ticker, Property 5: Input is not mutated
    // **Validates: Requirements 2.4**
    it('leaves a deep-frozen dataset equal to its snapshot, report order included', () => {
      fc.assert(
        fc.property(arbDatasetAndPeriod, ([dataset, period]) => {
          const snapshot = structuredClone(dataset)
          deepFreeze(dataset)

          // A write to the frozen dataset would throw here.
          tickerLines(dataset, period)

          expect(dataset).toEqual(snapshot)
          // toEqual compares arrays by index, so this also pins report order.
          expect(dataset.reports).toEqual(snapshot.reports)
        }),
        { numRuns: 200 },
      )
    })
  })
})
