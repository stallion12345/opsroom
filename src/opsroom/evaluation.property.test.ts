import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { evaluationRows, parseEvaluation } from './evaluation'

// Feature: opsroom-detail, Property 9: Evaluation parse round trip
// **Validates: Requirements 10.1, 10.7, 10.8**

type RawTool = {
  seedCount: number
  stockoutLabelsTotal: number
  stockoutLabelsSignalledEarly: number
  falseActionSeriesCount: number
  falseActionEligibleCount: number
  recall: number | null
  meanLeadTime: number | null
  falseActionRate: number | null
  signalsPerPeriodAction: number | null
  signalsPerPeriodAll: number | null
  falseActionPerPeriodMean: number[]
  spikeConsumptionShiftFalseAlerts: number
}

// Finite, bounded (toFixed stays non-exponential), and never -0.
const ratioArb: fc.Arbitrary<number | null> = fc.option(
  fc
    .double({ min: -1e6, max: 1e6, noNaN: true, noDefaultInfinity: true })
    .map((x) => (Object.is(x, -0) ? 0 : x)),
  { nil: null },
)

const countArb = fc.integer({ min: 0, max: 1_000_000 })

const toolArb: fc.Arbitrary<RawTool> = fc
  .record({
    seedCount: countArb,
    total: countArb,
    earlyFraction: fc.double({ min: 0, max: 1, noNaN: true }),
    falseActionSeriesCount: countArb,
    falseActionEligibleCount: countArb,
    recall: ratioArb,
    meanLeadTime: ratioArb,
    falseActionRate: ratioArb,
    signalsPerPeriodAction: ratioArb,
    signalsPerPeriodAll: ratioArb,
    falseActionPerPeriodMean: fc.array(
      fc.double({ min: 0, max: 10, noNaN: true }),
      { maxLength: 5 },
    ),
    spikeConsumptionShiftFalseAlerts: countArb,
  })
  .map((r) => ({
    seedCount: r.seedCount,
    stockoutLabelsTotal: r.total,
    stockoutLabelsSignalledEarly: Math.min(
      r.total,
      Math.floor(r.total * r.earlyFraction),
    ),
    falseActionSeriesCount: r.falseActionSeriesCount,
    falseActionEligibleCount: r.falseActionEligibleCount,
    recall: r.recall,
    meanLeadTime: r.meanLeadTime,
    falseActionRate: r.falseActionRate,
    signalsPerPeriodAction: r.signalsPerPeriodAction,
    signalsPerPeriodAll: r.signalsPerPeriodAll,
    falseActionPerPeriodMean: r.falseActionPerPeriodMean,
    spikeConsumptionShiftFalseAlerts: r.spikeConsumptionShiftFalseAlerts,
  }))

const evaluationArb = fc.record({
  statement: fc.string(),
  tuningSeeds: fc.array(fc.integer({ min: 1, max: 100 }), { maxLength: 5 }),
  heldOutSeeds: fc.array(fc.integer({ min: -1000, max: 1000 }), {
    minLength: 1,
    maxLength: 20,
  }),
  chosen: fc.record({
    cyberstrideOverrides: fc.dictionary(fc.string(), fc.integer()),
    cyberstrideConfig: fc.dictionary(fc.string(), fc.integer()),
    naiveThresholds: fc.record({
      naiveStockLevel: fc.integer(),
      naiveConsumptionLimit: fc.integer(),
    }),
  }),
  metrics: fc.record({ naive: toolArb, cyberstride: toolArb }),
})

const metricsOf = (t: RawTool) => ({
  recall: t.recall,
  falseActionRate: t.falseActionRate,
  meanLeadTime: t.meanLeadTime,
  signalsPerPeriodAction: t.signalsPerPeriodAction,
  signalsPerPeriodAll: t.signalsPerPeriodAll,
  stockoutLabelsTotal: t.stockoutLabelsTotal,
  stockoutLabelsSignalledEarly: t.stockoutLabelsSignalledEarly,
  spikeConsumptionShiftFalseAlerts: t.spikeConsumptionShiftFalseAlerts,
})

const EXPECTED_LABELS = [
  'Recall',
  'False action rate',
  'Mean lead time (periods)',
  'Signals per period (action)',
  'Signals per period (all)',
  'Stockouts signalled early / total',
  'Spike consumptionShift false alerts',
]

const RATIO_CELL = /^-?\d+\.\d{4}$/

const ratioOk = (cell: string, value: number | null): boolean =>
  value === null ? cell === 'n/a' : RATIO_CELL.test(cell)

describe('Property 9: Evaluation parse round trip', () => {
  it('parses a reportToJson-shaped object and formats the 7 rows', () => {
    fc.assert(
      fc.property(evaluationArb, (obj) => {
        const input: unknown = JSON.parse(JSON.stringify(obj))
        const view = parseEvaluation(input)
        expect(view).not.toBeNull()
        if (view === null) return

        expect(view.statement).toBe(obj.statement)
        expect(view.heldOutSeeds).toEqual(obj.heldOutSeeds)
        expect(view.naive).toEqual(metricsOf(obj.metrics.naive))
        expect(view.opsroom).toEqual(metricsOf(obj.metrics.cyberstride))

        const rows = evaluationRows(view)
        expect(rows.map((r) => r.label)).toEqual(EXPECTED_LABELS)
        const n = obj.metrics.naive
        const o = obj.metrics.cyberstride
        const ratioRows: ReadonlyArray<[number, keyof RawTool]> = [
          [0, 'recall'],
          [1, 'falseActionRate'],
          [2, 'meanLeadTime'],
          [3, 'signalsPerPeriodAction'],
          [4, 'signalsPerPeriodAll'],
        ]
        for (const [i, key] of ratioRows) {
          expect(ratioOk(rows[i].naive, n[key] as number | null)).toBe(true)
          expect(ratioOk(rows[i].opsroom, o[key] as number | null)).toBe(true)
        }
        expect(rows[5].naive).toBe(
          `${n.stockoutLabelsSignalledEarly} / ${n.stockoutLabelsTotal}`,
        )
        expect(rows[5].opsroom).toBe(
          `${o.stockoutLabelsSignalledEarly} / ${o.stockoutLabelsTotal}`,
        )
        expect(rows[6].naive).toBe(String(n.spikeConsumptionShiftFalseAlerts))
        expect(rows[6].opsroom).toBe(String(o.spikeConsumptionShiftFalseAlerts))
      }),
      { numRuns: 100 },
    )
  })
})
