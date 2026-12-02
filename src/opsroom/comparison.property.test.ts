import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  faultLabelRows,
  firstActionPeriod,
  naiveConfigFor,
  naivePresenceBySeries,
  opsroomPresenceBySeries,
  parseNaiveThresholds,
  runningFalseActionCount,
  seriesKey,
} from './comparison'
import type { NaiveSweep, SeriesPresence } from './comparison'
import type { Observation } from '../core/escalation'
import type { Signal } from '../core/types'
import evaluationResults from '../synth/evaluation-results.json'
import { buildSynthConfig } from '../synth/config'
import type { SynthConfig } from '../synth/config'
import type { Dataset, FaultKind, FaultLabel } from '../synth/generate'
import { scenarios } from './scenarios'

const RUNS = 100

// Independent oracle for Property 1: the expected result computed from the
// raw input without reusing the implementation.
const expectedThresholds = (
  raw: unknown,
): { naiveStockLevel: number; naiveConsumptionLimit: number } | null => {
  const get = (o: unknown, k: string): unknown =>
    typeof o === 'object' && o !== null && !Array.isArray(o) && Object.hasOwn(o, k)
      ? (o as Record<string, unknown>)[k]
      : undefined
  const t = get(get(raw, 'chosen'), 'naiveThresholds')
  const a = get(t, 'naiveStockLevel')
  const b = get(t, 'naiveConsumptionLimit')
  if (
    typeof a === 'number' &&
    Number.isFinite(a) &&
    typeof b === 'number' &&
    Number.isFinite(b)
  ) {
    return { naiveStockLevel: a, naiveConsumptionLimit: b }
  }
  return null
}

// Any number, including NaN and +/-Infinity.
const anyNumber = fc.double({ noNaN: false })
const finiteNumber = fc.double({ noNaN: true, noDefaultInfinity: true })
// Values that may or may not be valid threshold numbers.
const maybeNumber = fc.oneof(
  anyNumber,
  fc.string(),
  fc.constant(null),
  fc.constant(undefined),
  fc.boolean(),
  fc.array(fc.integer(), { maxLength: 2 }),
)
const extraFields = fc.dictionary(
  fc.constantFrom('other', 'extra', 'naiveStockLevelX', 'x'),
  fc.jsonValue(),
  { maxKeys: 3 },
)

const thresholdsObject = (stock: fc.Arbitrary<unknown>, limit: fc.Arbitrary<unknown>) =>
  fc
    .record(
      { naiveStockLevel: stock, naiveConsumptionLimit: limit },
      { requiredKeys: [] },
    )
    .chain((t) => extraFields.map((extra) => ({ ...extra, ...t })))

const validThresholds = thresholdsObject(finiteNumber, finiteNumber)
const anyThresholds = thresholdsObject(maybeNumber, maybeNumber)

const withChosen = (chosen: fc.Arbitrary<unknown>) =>
  fc
    .tuple(chosen, extraFields)
    .map(([c, extra]) => ({ ...extra, chosen: c }))

const rootArb: fc.Arbitrary<unknown> = fc.oneof(
  // valid shapes
  withChosen(validThresholds.map((naiveThresholds) => ({ naiveThresholds }))),
  // right path, arbitrary leaf values (valid or not)
  withChosen(anyThresholds.map((naiveThresholds) => ({ naiveThresholds }))),
  // missing naiveThresholds, or a non-object one
  withChosen(extraFields),
  withChosen(
    fc.oneof(fc.jsonValue(), fc.constant(undefined)).map((naiveThresholds) => ({
      naiveThresholds,
    })),
  ),
  // missing chosen
  extraFields,
  // non-object chosen
  fc.oneof(fc.jsonValue(), fc.constant(undefined)).map((chosen) => ({ chosen })),
  // non-object roots
  fc.oneof(
    fc.jsonValue(),
    fc.constant(undefined),
    fc.constant(null),
    anyNumber,
    fc.string(),
    fc.array(fc.jsonValue(), { maxLength: 3 }),
  ),
)

// Generators for Property 2. Ranges follow validateSynthConfig in
// src/synth/config.ts: counts are small non-negative integers, safetyPeriods
// is a finite number from 20 to 40 (the validator needs it >= defaultConfig.
// leadTimePeriods), surgeFactor and spikeFactor are finite and > 1,
// maxFalseActionRate is in [0, 1], and an openingStock array has exactly
// facilityCount x commodityCount entries. Thresholds are any finite double:
// the validator only requires finite numbers, so negatives are valid.
const synthOverrides: fc.Arbitrary<Partial<SynthConfig>> = fc
  .record({
    facilityCount: fc.integer({ min: 1, max: 4 }),
    commodityCount: fc.integer({ min: 1, max: 4 }),
  })
  .chain(({ facilityCount, commodityCount }) =>
    fc
      .record(
        {
          periodCount: fc.integer({ min: 1, max: 200 }),
          surgeCount: fc.integer({ min: 0, max: 5 }),
          delayCount: fc.integer({ min: 0, max: 5 }),
          silentCount: fc.integer({ min: 0, max: 5 }),
          spikeCount: fc.integer({ min: 0, max: 5 }),
          resupplyIntervalPeriods: fc.integer({ min: 1, max: 30 }),
          safetyPeriods: fc.double({ min: 20, max: 40, noNaN: true }),
          surgeFactor: fc.double({ min: 1.01, max: 10, noNaN: true }),
          spikeFactor: fc.double({ min: 1.01, max: 10, noNaN: true }),
          naiveStockLevel: finiteNumber,
          naiveConsumptionLimit: finiteNumber,
          maxFalseActionRate: fc.double({ min: 0, max: 1, noNaN: true }),
          tuningCandidateCount: fc.integer({ min: 1, max: 50 }),
          openingStock: fc.oneof(
            fc.constant('deliveryTarget' as const),
            fc.integer({ min: 0, max: 999_999_999 }),
            fc.array(fc.integer({ min: 0, max: 100_000 }), {
              minLength: facilityCount * commodityCount,
              maxLength: facilityCount * commodityCount,
            }),
          ),
        },
        { requiredKeys: [] },
      )
      .chain((rest) =>
        // Only include the counts when openingStock is an array, or at random,
        // so the default 12 x 4 shape is exercised when openingStock is not an array.
        fc.boolean().map((withCounts) =>
          Array.isArray(rest.openingStock) || withCounts
            ? { facilityCount, commodityCount, ...rest }
            : rest,
        ),
      ),
  )

const scenarioOverrides: fc.Arbitrary<Partial<SynthConfig>> = fc.constantFrom(
  ...scenarios.map((s) => s.overrides),
)

const overridesArb = fc.oneof(scenarioOverrides, synthOverrides)

const thresholdsArb = fc.record({
  naiveStockLevel: finiteNumber,
  naiveConsumptionLimit: finiteNumber,
})

const deepFreeze = <T>(v: T): T => {
  if (typeof v === 'object' && v !== null && !Object.isFrozen(v)) {
    Object.freeze(v)
    for (const child of Object.values(v)) deepFreeze(child)
  }
  return v
}

// Generators for Property 3. A small pool of facilities and commodities so
// series keys repeat across periods.
const facilityArb = fc.constantFrom('f1', 'f2', 'f3')
const commodityArb = fc.constantFrom('c1', 'c2')

const signalArb: fc.Arbitrary<Signal> = fc.record({
  facilityId: facilityArb,
  commodityId: commodityArb,
  kind: fc.constantFrom(
    'stockout' as const,
    'stockoutRisk' as const,
    'silent' as const,
    'consumptionShift' as const,
    'dataQuality' as const,
  ),
  tier: fc.constantFrom('action' as const, 'advisory' as const),
  periodsOfStock: fc.oneof(fc.constant(null), fc.integer({ min: 0, max: 50 })),
  raisedPeriod: fc.integer({ min: 0, max: 40 }),
})

const advisorySignalArb: fc.Arbitrary<Signal> = signalArb.map((s) => ({
  ...s,
  tier: 'advisory' as const,
}))

// Strictly increasing periods; each observation carries the given signals.
const historyOf = (
  signals: fc.Arbitrary<Signal>,
): fc.Arbitrary<ReadonlyArray<Observation>> =>
  fc
    .uniqueArray(fc.integer({ min: 0, max: 40 }), { maxLength: 25 })
    .map((ps) => [...ps].sort((a, b) => a - b))
    .chain((periods) =>
      fc
        .array(fc.array(signals, { maxLength: 4 }), {
          minLength: periods.length,
          maxLength: periods.length,
        })
        .map((sigs) => periods.map((period, i) => ({ period, signals: sigs[i] }))),
    )

const historyArb = historyOf(signalArb)
const advisoryHistoryArb = historyOf(advisorySignalArb)

const flagArb = fc.record({
  facilityId: facilityArb,
  commodityId: commodityArb,
  lowStock: fc.boolean(),
  highConsumption: fc.boolean(),
})

const sweepArb: fc.Arbitrary<NaiveSweep> = fc.array(
  fc.array(flagArb, { maxLength: 4 }),
  { maxLength: 41 },
)

// p1 <= p2, with some values past the history/sweep end.
const periodPairArb = fc
  .tuple(fc.integer({ min: 0, max: 45 }), fc.integer({ min: 0, max: 45 }))
  .map(([a, b]) => (a <= b ? ([a, b] as const) : ([b, a] as const)))

// Expected prefix: presence at p2 cut to p1 + 1 entries, series with no true
// in that prefix dropped.
const truncated = (
  presence: ReadonlyMap<string, SeriesPresence>,
  p1: number,
): Map<string, boolean[]> => {
  const out = new Map<string, boolean[]>()
  for (const [key, { byPeriod }] of presence) {
    const prefix = byPeriod.slice(0, p1 + 1)
    if (prefix.some((v) => v)) out.set(key, prefix)
  }
  return out
}

const plain = (
  presence: ReadonlyMap<string, SeriesPresence>,
): Map<string, boolean[]> => {
  const out = new Map<string, boolean[]>()
  for (const [key, { byPeriod }] of presence) out.set(key, [...byPeriod])
  return out
}

// Generators for Property 4. byPeriod is any boolean array (including empty);
// the presence itself may be undefined (series absent from the map).
// currentPeriod covers in-range, past-the-end, negative, non-integer and
// non-finite values.
const byPeriodArb = fc.array(fc.boolean(), { maxLength: 30 })
const presenceArb: fc.Arbitrary<SeriesPresence | undefined> = fc.oneof(
  { arbitrary: fc.constant(undefined), weight: 1 },
  {
    arbitrary: byPeriodArb.map((byPeriod) => ({ byPeriod })),
    weight: 6,
  },
)
const currentPeriodArb: fc.Arbitrary<number> = fc.oneof(
  fc.integer({ min: 0, max: 30 }),
  fc.integer({ min: 0, max: 60 }),
  fc.integer({ min: -10, max: -1 }),
  fc.double({ min: -10, max: 60, noNaN: true }),
  fc.constantFrom(
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    -0.5,
    0.5,
  ),
)

// Independent oracle: smallest integer p in [0, currentPeriod] with
// byPeriod[p] === true. Non-finite or negative currentPeriod gives an empty
// range, so null. A non-integer currentPeriod includes every integer p <=
// currentPeriod (for example 2.5 covers 0, 1, 2).
const expectedFirstAction = (
  presence: SeriesPresence | undefined,
  currentPeriod: number,
): number | null => {
  if (presence === undefined || !Number.isFinite(currentPeriod)) return null
  let best: number | null = null
  presence.byPeriod.forEach((v, p) => {
    if (v === true && p <= currentPeriod && (best === null || p < best)) best = p
  })
  return best
}

// Stability check shared by both Property 5 tests: once set at p1, the first
// action period is unchanged at p2; if null at p1, it is null or > p1 at p2.
const expectStable = (at1: number | null, at2: number | null, p1: number): void => {
  if (at1 !== null) {
    expect(at2).toBe(at1)
  } else {
    expect(at2 === null || at2 > p1).toBe(true)
  }
}

// Generators for Property 6. Every f1..f3 x c1..c2 key. The eligible set and
// the presence map are chosen independently, so eligible keys may be absent
// from the map and present keys may be excluded from the eligible set.
const allKeys: ReadonlyArray<string> = ['f1', 'f2', 'f3'].flatMap((f) =>
  ['c1', 'c2'].map((c) => seriesKey(f, c)),
)
const eligibleArb: fc.Arbitrary<Set<string>> = fc
  .subarray([...allKeys])
  .map((keys) => new Set(keys))
const countPeriodArb = fc.integer({ min: 0, max: 45 })

// byPeriod arrays of varying lengths (0 to 46), for keys chosen at random.
const presenceMapArb: fc.Arbitrary<Map<string, SeriesPresence>> = fc
  .subarray([...allKeys])
  .chain((keys) =>
    fc
      .array(fc.array(fc.boolean(), { maxLength: 46 }), {
        minLength: keys.length,
        maxLength: keys.length,
      })
      .map(
        (arrays) =>
          new Map(keys.map((k, i) => [k, { byPeriod: arrays[i] }] as const)),
      ),
  )

// Independent recount: sum over eligible keys, then p in 0..min(currentPeriod,
// len - 1), of byPeriod[p] ? 1 : 0.
const recount = (
  presence: ReadonlyMap<string, SeriesPresence>,
  eligible: ReadonlySet<string>,
  currentPeriod: number,
): number => {
  let sum = 0
  for (const key of eligible) {
    const byPeriod = presence.get(key)?.byPeriod ?? []
    const last = Math.min(currentPeriod, byPeriod.length - 1)
    for (let p = 0; p <= last; p++) sum += byPeriod[p] ? 1 : 0
  }
  return sum
}

// Generators for Property 7. A double-condition flag (lowStock and
// highConsumption both true) is placed on an arbitrary series at an arbitrary
// period, optionally repeated, and mixed with arbitrary other flags.
const doubleFlagArb = fc.record({
  facilityId: facilityArb,
  commodityId: commodityArb,
  lowStock: fc.constant(true),
  highConsumption: fc.constant(true),
})

type DoublePlacement = {
  readonly flag: { facilityId: string; commodityId: string }
  readonly period: number
  readonly copies: number
  readonly current: number
  readonly sweepLength: number
}

const doublePlacementArb: fc.Arbitrary<DoublePlacement> = fc
  .tuple(doubleFlagArb, fc.integer({ min: 0, max: 40 }), fc.integer({ min: 1, max: 3 }))
  .chain(([flag, period, copies]) =>
    fc
      .tuple(fc.integer({ min: period, max: 45 }), fc.integer({ min: period + 1, max: 46 }))
      .map(([current, sweepLength]) => ({ flag, period, copies, current, sweepLength })),
  )

// Generators for Property 9. Labels cover all four fault kinds. A
// stockoutPeriod is generated for every kind (or left out), so the property
// also checks that it is dropped from the three non-delayedResupply kinds.
const faultKindArb: fc.Arbitrary<FaultKind> = fc.constantFrom(
  'demandSurge' as const,
  'delayedResupply' as const,
  'silentFacility' as const,
  'oneOffSpike' as const,
)

const faultLabelArb: fc.Arbitrary<FaultLabel> = fc
  .record({
    kind: faultKindArb,
    facilityId: fc.string({ minLength: 1, maxLength: 6 }),
    commodityId: fc.string({ minLength: 1, maxLength: 6 }),
    firstAffectedPeriod: fc.integer({ min: 0, max: 60 }),
    lastAffectedPeriod: fc.integer({ min: 0, max: 60 }),
    stockoutPeriod: fc.option(fc.integer({ min: 0, max: 60 }), { nil: undefined }),
  })
  .map(({ stockoutPeriod, ...rest }) =>
    stockoutPeriod === undefined ? rest : { ...rest, stockoutPeriod },
  )

// A minimal dataset: faultLabelRows reads only faultLabels.
const datasetOf = (faultLabels: ReadonlyArray<FaultLabel>): Dataset => ({
  seed: 0,
  facilities: [],
  commodities: [],
  periodCount: 0,
  reports: [],
  faultLabels,
})

describe('comparison properties', () => {
  // Feature: opsroom-comparison, Property 1
  describe('Property 1: Threshold parsing accepts only valid shapes', () => {
    it('Feature: opsroom-comparison, Property 1: returns thresholds iff chosen.naiveThresholds holds two finite numbers', () => {
      // **Validates: Requirements 1.1, 1.2, 1.3**
      fc.assert(
        fc.property(rootArb, (raw) => {
          expect(parseNaiveThresholds(raw)).toEqual(expectedThresholds(raw))
        }),
        { numRuns: RUNS },
      )
    })

    it('Feature: opsroom-comparison, Property 1: parses the real evaluation-results.json to {30, 60}', () => {
      // **Validates: Requirements 1.1**
      expect(parseNaiveThresholds(evaluationResults)).toEqual({
        naiveStockLevel: 30,
        naiveConsumptionLimit: 60,
      })
    })
  })

  // Feature: opsroom-comparison, Property 2
  describe('Property 2: Naive config overrides only the two threshold fields', () => {
    it('Feature: opsroom-comparison, Property 2: equals buildSynthConfig(overrides) except the two threshold fields', () => {
      // **Validates: Requirements 2.1, 2.2**
      fc.assert(
        fc.property(overridesArb, thresholdsArb, (overrides, thresholds) => {
          const overridesBefore = structuredClone(overrides)
          const thresholdsBefore = structuredClone(thresholds)
          deepFreeze(overrides)
          deepFreeze(thresholds)

          const base = buildSynthConfig(overrides)
          const naive = naiveConfigFor(overrides, thresholds)

          expect(naive.naiveStockLevel).toBe(thresholds.naiveStockLevel)
          expect(naive.naiveConsumptionLimit).toBe(thresholds.naiveConsumptionLimit)

          const keys = new Set([...Object.keys(base), ...Object.keys(naive)])
          for (const key of keys) {
            if (key === 'naiveStockLevel' || key === 'naiveConsumptionLimit') continue
            expect(naive[key as keyof SynthConfig]).toEqual(
              base[key as keyof SynthConfig],
            )
          }

          expect(overrides).toEqual(overridesBefore)
          expect(thresholds).toEqual(thresholdsBefore)
        }),
        { numRuns: RUNS },
      )
    })
  })

  // Feature: opsroom-comparison, Property 3
  describe('Property 3: Presence is prefix-consistent in the period', () => {
    it('Feature: opsroom-comparison, Property 3: opsroom presence at p1 is presence at p2 truncated to p1 + 1', () => {
      // **Validates: Requirements 3.1, 3.2**
      fc.assert(
        fc.property(historyArb, periodPairArb, (history, [p1, p2]) => {
          const early = opsroomPresenceBySeries(history, p1)
          const late = opsroomPresenceBySeries(history, p2)
          expect(plain(early)).toEqual(truncated(late, p1))
          for (const { byPeriod } of early.values()) {
            expect(byPeriod).toHaveLength(p1 + 1)
          }
        }),
        { numRuns: RUNS },
      )
    })

    it('Feature: opsroom-comparison, Property 3: naive presence at p1 is presence at p2 truncated to p1 + 1', () => {
      // **Validates: Requirements 3.1, 3.2**
      fc.assert(
        fc.property(sweepArb, periodPairArb, (sweep, [p1, p2]) => {
          const early = naivePresenceBySeries(sweep, p1)
          const late = naivePresenceBySeries(sweep, p2)
          expect(plain(early)).toEqual(truncated(late, p1))
          for (const { byPeriod } of early.values()) {
            expect(byPeriod).toHaveLength(p1 + 1)
          }
        }),
        { numRuns: RUNS },
      )
    })

    it('Feature: opsroom-comparison, Property 3: later history is ignored', () => {
      // **Validates: Requirements 3.1, 3.2**
      fc.assert(
        fc.property(historyArb, fc.integer({ min: 0, max: 45 }), (history, p) => {
          const upToP = history.filter((o) => o.period <= p)
          expect(plain(opsroomPresenceBySeries(history, p))).toEqual(
            plain(opsroomPresenceBySeries(upToP, p)),
          )
        }),
        { numRuns: RUNS },
      )
    })

    it('Feature: opsroom-comparison, Property 3: advisory-only signals never create presence', () => {
      // **Validates: Requirements 3.1, 3.2**
      fc.assert(
        fc.property(
          advisoryHistoryArb,
          historyArb,
          fc.integer({ min: 0, max: 45 }),
          (advisoryHistory, mixed, p) => {
            expect(opsroomPresenceBySeries(advisoryHistory, p).size).toBe(0)

            const actionOnly = mixed.map((o) => ({
              period: o.period,
              signals: o.signals.filter((s) => s.tier === 'action'),
            }))
            expect(plain(opsroomPresenceBySeries(mixed, p))).toEqual(
              plain(opsroomPresenceBySeries(actionOnly, p)),
            )
            for (const key of opsroomPresenceBySeries(mixed, p).keys()) {
              const hasAction = mixed.some((o) =>
                o.signals.some(
                  (s) =>
                    s.tier === 'action' &&
                    seriesKey(s.facilityId, s.commodityId) === key,
                ),
              )
              expect(hasAction).toBe(true)
            }
          },
        ),
        { numRuns: RUNS },
      )
    })
  })

  // Feature: opsroom-comparison, Property 4
  describe('Property 4: First action period is the minimum true period, or null', () => {
    it('Feature: opsroom-comparison, Property 4: equals the smallest true p in [0, currentPeriod], or null', () => {
      // **Validates: Requirements 2.1, 2.3, 3.1**
      fc.assert(
        fc.property(presenceArb, currentPeriodArb, (presence, currentPeriod) => {
          expect(firstActionPeriod(presence, currentPeriod)).toBe(
            expectedFirstAction(presence, currentPeriod),
          )
        }),
        { numRuns: RUNS },
      )
    })

    it('Feature: opsroom-comparison, Property 4: returns null for undefined presence, negative or non-finite currentPeriod', () => {
      // **Validates: Requirements 2.1, 2.3, 3.1**
      const allTrue = { byPeriod: [true, true, true] }
      fc.assert(
        fc.property(
          byPeriodArb,
          fc.oneof(
            fc.double({ min: -1000, max: -Number.MIN_VALUE, noNaN: true }),
            fc.constantFrom(
              Number.NaN,
              Number.POSITIVE_INFINITY,
              Number.NEGATIVE_INFINITY,
            ),
          ),
          fc.double({ min: 0, max: 100, noNaN: true }),
          (byPeriod, badPeriod, anyPeriod) => {
            expect(firstActionPeriod(undefined, anyPeriod)).toBeNull()
            expect(firstActionPeriod({ byPeriod }, badPeriod)).toBeNull()
            expect(firstActionPeriod(allTrue, badPeriod)).toBeNull()
          },
        ),
        { numRuns: RUNS },
      )
    })
  })

  // Feature: opsroom-comparison, Property 5
  describe('Property 5: First action period is monotone and stable as the period advances', () => {
    it('Feature: opsroom-comparison, Property 5: for arbitrary presence and integer p1 <= p2, a set value is stable and a null value stays null or moves past p1', () => {
      // **Validates: Requirements 4.4**
      fc.assert(
        fc.property(presenceArb, periodPairArb, (presence, [p1, p2]) => {
          expectStable(
            firstActionPeriod(presence, p1),
            firstActionPeriod(presence, p2),
            p1,
          )
        }),
        { numRuns: RUNS },
      )
    })

    it('Feature: opsroom-comparison, Property 5: end to end over opsroomPresenceBySeries, per series key, as p advances', () => {
      // **Validates: Requirements 4.4**
      fc.assert(
        fc.property(historyArb, periodPairArb, (history, [p1, p2]) => {
          const early = opsroomPresenceBySeries(history, p1)
          const late = opsroomPresenceBySeries(history, p2)
          const keys = new Set([...early.keys(), ...late.keys()])
          for (const key of keys) {
            expectStable(
              firstActionPeriod(early.get(key), p1),
              firstActionPeriod(late.get(key), p2),
              p1,
            )
          }
        }),
        { numRuns: RUNS },
      )
    })
  })

  // Feature: opsroom-comparison, Property 6
  describe('Property 6: Running false-action count equals an independent recount', () => {
    it('Feature: opsroom-comparison, Property 6: equals the independent recount for arbitrary eligible set, presence map and currentPeriod', () => {
      // **Validates: Requirements 5.1**
      let nonZero = 0
      fc.assert(
        fc.property(
          eligibleArb,
          presenceMapArb,
          countPeriodArb,
          (eligible, presence, currentPeriod) => {
            const expected = recount(presence, eligible, currentPeriod)
            if (expected > 0) nonZero++
            expect(runningFalseActionCount(presence, eligible, currentPeriod)).toBe(
              expected,
            )
          },
        ),
        { numRuns: RUNS },
      )
      expect(nonZero).toBeGreaterThan(0)
    })

    it('Feature: opsroom-comparison, Property 6: end to end over opsroomPresenceBySeries and naivePresenceBySeries', () => {
      // **Validates: Requirements 5.1**
      let nonZeroOpsroom = 0
      let nonZeroNaive = 0
      fc.assert(
        fc.property(
          eligibleArb,
          historyArb,
          sweepArb,
          countPeriodArb,
          (eligible, history, sweep, p) => {
            const ops = opsroomPresenceBySeries(history, p)
            const naive = naivePresenceBySeries(sweep, p)
            const expectedOps = recount(ops, eligible, p)
            const expectedNaive = recount(naive, eligible, p)
            if (expectedOps > 0) nonZeroOpsroom++
            if (expectedNaive > 0) nonZeroNaive++
            expect(runningFalseActionCount(ops, eligible, p)).toBe(expectedOps)
            expect(runningFalseActionCount(naive, eligible, p)).toBe(expectedNaive)
          },
        ),
        { numRuns: RUNS },
      )
      expect(nonZeroOpsroom).toBeGreaterThan(0)
      expect(nonZeroNaive).toBeGreaterThan(0)
    })
  })

  // Feature: opsroom-comparison, Property 7
  describe('Property 7: A double-condition naive flag counts once per series per period', () => {
    it('Feature: opsroom-comparison, Property 7: a lone double-condition flag (even repeated) gives one true period and a count of exactly 1', () => {
      // **Validates: Requirements 5.2**
      fc.assert(
        fc.property(doublePlacementArb, (placement) => {
          const { flag, period, copies, current, sweepLength } = placement
          const key = seriesKey(flag.facilityId, flag.commodityId)
          const sweep: NaiveSweep = Array.from({ length: sweepLength }, (_, p) =>
            p === period
              ? Array.from({ length: copies }, () => ({
                  facilityId: flag.facilityId,
                  commodityId: flag.commodityId,
                  lowStock: true,
                  highConsumption: true,
                }))
              : [],
          )
          const presence = naivePresenceBySeries(sweep, current)
          const byPeriod = presence.get(key)?.byPeriod ?? []

          expect(byPeriod[period]).toBe(true)
          expect(byPeriod.filter((v) => v)).toHaveLength(1)
          expect(runningFalseActionCount(presence, new Set([key]), current)).toBe(1)
          // No other series is marked.
          expect([...presence.keys()]).toEqual([key])
        }),
        { numRuns: RUNS },
      )
    })

    it('Feature: opsroom-comparison, Property 7: among arbitrary other flags, a series counts once per period that has any flag on it', () => {
      // **Validates: Requirements 5.2**
      fc.assert(
        fc.property(
          doublePlacementArb,
          sweepArb,
          eligibleArb,
          (placement, noise, eligibleBase) => {
            const { flag, period, copies, current } = placement
            const key = seriesKey(flag.facilityId, flag.commodityId)
            const length = Math.max(noise.length, period + 1)
            const sweep: NaiveSweep = Array.from({ length }, (_, p) => {
              const base = noise[p] ?? []
              return p === period
                ? [
                    ...base,
                    ...Array.from({ length: copies }, () => ({
                      facilityId: flag.facilityId,
                      commodityId: flag.commodityId,
                      lowStock: true,
                      highConsumption: true,
                    })),
                  ]
                : base
            })
            const eligible = new Set([...eligibleBase, key])
            const presence = naivePresenceBySeries(sweep, current)

            // Independent oracle: one count per (eligible series, period <= current)
            // with at least one flag on that series, however many flags or conditions.
            let expected = 0
            for (let p = 0; p <= Math.min(current, sweep.length - 1); p++) {
              const seen = new Set(
                sweep[p].map((f) => seriesKey(f.facilityId, f.commodityId)),
              )
              for (const k of eligible) if (seen.has(k)) expected++
            }

            expect(presence.get(key)?.byPeriod[period]).toBe(true)
            expect(runningFalseActionCount(presence, eligible, current)).toBe(expected)
          },
        ),
        { numRuns: RUNS },
      )
    })
  })

  // Feature: opsroom-comparison, Property 8
  describe('Property 8: Running false-action count is non-decreasing in the period', () => {
    it('Feature: opsroom-comparison, Property 8: for an arbitrary presence map and p1 <= p2, count at p1 <= count at p2', () => {
      // **Validates: Requirements 5.3**
      fc.assert(
        fc.property(
          eligibleArb,
          presenceMapArb,
          periodPairArb,
          (eligible, presence, [p1, p2]) => {
            const at1 = runningFalseActionCount(presence, eligible, p1)
            const at2 = runningFalseActionCount(presence, eligible, p2)
            expect(at1).toBeLessThanOrEqual(at2)
          },
        ),
        { numRuns: RUNS },
      )
    })

    it('Feature: opsroom-comparison, Property 8: end to end, presence recomputed at p1 and p2 for both tools', () => {
      // **Validates: Requirements 5.3**
      fc.assert(
        fc.property(
          eligibleArb,
          historyArb,
          sweepArb,
          periodPairArb,
          (eligible, history, sweep, [p1, p2]) => {
            const opsAt1 = runningFalseActionCount(
              opsroomPresenceBySeries(history, p1),
              eligible,
              p1,
            )
            const opsAt2 = runningFalseActionCount(
              opsroomPresenceBySeries(history, p2),
              eligible,
              p2,
            )
            const naiveAt1 = runningFalseActionCount(
              naivePresenceBySeries(sweep, p1),
              eligible,
              p1,
            )
            const naiveAt2 = runningFalseActionCount(
              naivePresenceBySeries(sweep, p2),
              eligible,
              p2,
            )
            expect(opsAt1).toBeLessThanOrEqual(opsAt2)
            expect(naiveAt1).toBeLessThanOrEqual(naiveAt2)
          },
        ),
        { numRuns: RUNS },
      )
    })
  })

  // Feature: opsroom-comparison, Property 9
  describe('Property 9: Fault-label rows carry over label fields exactly', () => {
    it('Feature: opsroom-comparison, Property 9: one row per label, in order, with the label fields copied and stockoutPeriod only on delayedResupply', () => {
      // **Validates: Requirements 4.1**
      const kindsSeen = new Set<FaultKind>()
      fc.assert(
        fc.property(
          fc.array(faultLabelArb, { maxLength: 12 }),
          fc.boolean(),
          currentPeriodArb,
          (labels, naiveAvailable, currentPeriod) => {
            const rows = faultLabelRows(
              datasetOf(labels),
              new Map<string, SeriesPresence>(),
              naiveAvailable ? new Map<string, SeriesPresence>() : null,
              currentPeriod,
            )
            expect(rows).toHaveLength(labels.length)
            rows.forEach((row, i) => {
              const l = labels[i]
              kindsSeen.add(l.kind)
              const expected: FaultLabel =
                l.kind === 'delayedResupply' && l.stockoutPeriod !== undefined
                  ? {
                      kind: l.kind,
                      facilityId: l.facilityId,
                      commodityId: l.commodityId,
                      firstAffectedPeriod: l.firstAffectedPeriod,
                      lastAffectedPeriod: l.lastAffectedPeriod,
                      stockoutPeriod: l.stockoutPeriod,
                    }
                  : {
                      kind: l.kind,
                      facilityId: l.facilityId,
                      commodityId: l.commodityId,
                      firstAffectedPeriod: l.firstAffectedPeriod,
                      lastAffectedPeriod: l.lastAffectedPeriod,
                    }
              // toStrictEqual also checks that no stockoutPeriod key exists
              // (not even as undefined) where it must be absent.
              expect(row.label).toStrictEqual(expected)
              if (l.kind !== 'delayedResupply') {
                expect(Object.hasOwn(row.label, 'stockoutPeriod')).toBe(false)
              }
            })
          },
        ),
        { numRuns: RUNS },
      )
      expect([...kindsSeen].sort()).toEqual([
        'delayedResupply',
        'demandSurge',
        'oneOffSpike',
        'silentFacility',
      ])
    })
  })
})
