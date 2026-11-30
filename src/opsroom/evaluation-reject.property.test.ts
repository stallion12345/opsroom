import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { parseEvaluation } from './evaluation'

// Feature: opsroom-detail, Property 10: Evaluation parse rejects invalid input
// **Validates: Requirements 10.2, 10.3, 10.4, 10.5, 10.6**

type Json = Record<string, unknown>
type ToolName = 'naive' | 'cyberstride'

const RATIO_KEYS = [
  'recall',
  'falseActionRate',
  'meanLeadTime',
  'signalsPerPeriodAction',
  'signalsPerPeriodAll',
] as const
const COUNT_KEYS = [
  'stockoutLabelsTotal',
  'stockoutLabelsSignalledEarly',
  'spikeConsumptionShiftFalseAlerts',
] as const

const ratioArb = fc.option(fc.double({ noNaN: true, noDefaultInfinity: true }), {
  nil: null,
})

const toolArb: fc.Arbitrary<Json> = fc
  .record({
    recall: ratioArb,
    falseActionRate: ratioArb,
    meanLeadTime: ratioArb,
    signalsPerPeriodAction: ratioArb,
    signalsPerPeriodAll: ratioArb,
    total: fc.nat(1000),
    falseAlerts: fc.nat(1000),
    earlyFraction: fc.double({ min: 0, max: 1, noNaN: true }),
  })
  .map((t) => ({
    seedCount: 1,
    stockoutLabelsTotal: t.total,
    stockoutLabelsSignalledEarly: Math.min(
      t.total,
      Math.floor(t.earlyFraction * t.total),
    ),
    falseActionSeriesCount: 0,
    falseActionEligibleCount: 0,
    recall: t.recall,
    meanLeadTime: t.meanLeadTime,
    falseActionRate: t.falseActionRate,
    signalsPerPeriodAction: t.signalsPerPeriodAction,
    signalsPerPeriodAll: t.signalsPerPeriodAll,
    falseActionPerPeriodMean: [],
    spikeConsumptionShiftFalseAlerts: t.falseAlerts,
  }))

const validArb: fc.Arbitrary<Json> = fc
  .record({
    statement: fc.string(),
    heldOutSeeds: fc.array(fc.integer({ min: 101, max: 120 }), {
      minLength: 1,
      maxLength: 20,
    }),
    naive: toolArb,
    cyberstride: toolArb,
  })
  .map((v) => ({
    statement: v.statement,
    tuningSeeds: [1, 2],
    heldOutSeeds: v.heldOutSeeds,
    chosen: {},
    metrics: { naive: v.naive, cyberstride: v.cyberstride },
  }))

const toolOf = (obj: Json, tool: ToolName): Json => {
  const metrics = obj.metrics as Json
  return metrics[tool] as Json
}

// Each mutation returns a deep copy of the object with one field made invalid.
type Mutation = (valid: Json, tool: ToolName) => Json

const clone = (valid: Json): Json => structuredClone(valid)

const withTool = (valid: Json, tool: ToolName, change: (t: Json) => void): Json => {
  const copy = clone(valid)
  change(toolOf(copy, tool))
  return copy
}

const nonStringArb = fc.oneof(
  fc.integer(),
  fc.boolean(),
  fc.constant(null),
  fc.constant(undefined),
  fc.array(fc.string()),
  fc.record({ a: fc.string() }),
)

const statementMutationArb: fc.Arbitrary<Mutation> = nonStringArb.map(
  (bad) => (valid) => ({ ...clone(valid), statement: bad }),
)

const badSeedsArb = fc.oneof(
  fc.constant([] as unknown[]),
  fc.constant('101' as unknown),
  fc.constant(null as unknown),
  fc.array(fc.double({ noNaN: true }).filter((d) => !Number.isInteger(d)), {
    minLength: 1,
    maxLength: 5,
  }),
  fc.array(fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY), {
    minLength: 1,
    maxLength: 3,
  }),
  fc.array(fc.string(), { minLength: 1, maxLength: 3 }),
  fc
    .tuple(fc.array(fc.integer(), { maxLength: 3 }), fc.string())
    .map(([ints, s]) => [...ints, s]),
)

const seedsMutationArb: fc.Arbitrary<Mutation> = badSeedsArb.map(
  (bad) => (valid) => ({ ...clone(valid), heldOutSeeds: bad }),
)

const missingToolMutationArb: fc.Arbitrary<Mutation> = fc.constant(
  (valid: Json, tool: ToolName) => {
    const copy = clone(valid)
    delete (copy.metrics as Json)[tool]
    return copy
  },
)

const badCountArb = fc.oneof(
  fc.integer({ min: -1000, max: -1 }),
  fc
    .double({ noNaN: true, noDefaultInfinity: true })
    .filter((d) => !Number.isInteger(d)),
  fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY),
  fc.string(),
  fc.constant(null),
  fc.constant(undefined),
)

const countMutationArb: fc.Arbitrary<Mutation> = fc
  .tuple(fc.constantFrom(...COUNT_KEYS), badCountArb)
  .map(([key, bad]) => (valid, tool) =>
    withTool(valid, tool, (t) => {
      t[key] = bad
    }),
  )

const earlyAboveTotalArb: fc.Arbitrary<Mutation> = fc
  .integer({ min: 1, max: 100 })
  .map((extra) => (valid, tool) =>
    withTool(valid, tool, (t) => {
      t.stockoutLabelsSignalledEarly = (t.stockoutLabelsTotal as number) + extra
    }),
  )

const badRatioArb = fc.oneof(
  fc.string(),
  fc.boolean(),
  fc.constant(undefined),
  fc.array(fc.integer(), { maxLength: 2 }),
  fc.record({ v: fc.integer() }),
  fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
)

const ratioMutationArb: fc.Arbitrary<Mutation> = fc
  .tuple(fc.constantFrom(...RATIO_KEYS), badRatioArb)
  .map(([key, bad]) => (valid, tool) =>
    withTool(valid, tool, (t) => {
      t[key] = bad
    }),
  )

const mutationArb: fc.Arbitrary<Mutation> = fc.oneof(
  statementMutationArb,
  seedsMutationArb,
  missingToolMutationArb,
  countMutationArb,
  earlyAboveTotalArb,
  ratioMutationArb,
)

const isPlainObject = (v: unknown): boolean =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

describe('Property 10: Evaluation parse rejects invalid input', () => {
  it('never throws for arbitrary JSON, and returns null for non-objects', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (value) => {
        let result: unknown
        expect(() => {
          result = parseEvaluation(value)
        }).not.toThrow()
        if (!isPlainObject(value)) expect(result).toBeNull()
      }),
      { numRuns: 100 },
    )
  })

  it('accepts the unmutated valid object (generator sanity)', () => {
    fc.assert(
      fc.property(validArb, (valid) => {
        expect(parseEvaluation(valid)).not.toBeNull()
      }),
      { numRuns: 100 },
    )
  })

  it('returns null for a valid object with one field made invalid', () => {
    fc.assert(
      fc.property(
        validArb,
        mutationArb,
        fc.constantFrom<ToolName>('naive', 'cyberstride'),
        (valid, mutate, tool) => {
          const mutated = mutate(valid, tool)
          let result: unknown
          expect(() => {
            result = parseEvaluation(mutated)
          }).not.toThrow()
          expect(result).toBeNull()
        },
      ),
      { numRuns: 100 },
    )
  })
})
