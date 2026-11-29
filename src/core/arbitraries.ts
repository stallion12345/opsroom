// Test-only fast-check arbitraries for src/core. Not imported by non-test source.
import fc from 'fast-check'
import { defaultConfig } from './config'
import { emptySeries, stepSeries } from './filter'
import { emptyState, ingest } from './index'
import type { Config, ReportEvent, Series, State } from './types'

const FACILITIES = ['F1', 'F2', 'F3'] as const
const COMMODITIES = ['C1', 'C2'] as const

const quantityArb = (opts: { zeroWeight?: number } = {}): fc.Arbitrary<number> =>
  fc.oneof(
    { weight: opts.zeroWeight ?? 1, arbitrary: fc.constant(0) },
    { weight: 4, arbitrary: fc.integer({ min: 0, max: 500 }) },
    {
      weight: 3,
      arbitrary: fc.double({ min: 0, max: 500, noNaN: true, noDefaultInfinity: true }),
    },
  )

export type ValidReportOpts = {
  readonly facilityId?: string
  readonly commodityId?: string
  readonly maxPeriod?: number
}

export const validReportArb = (opts: ValidReportOpts = {}): fc.Arbitrary<ReportEvent> =>
  fc.record({
    facilityId:
      opts.facilityId !== undefined
        ? fc.constant(opts.facilityId)
        : fc.constantFrom(...FACILITIES),
    commodityId:
      opts.commodityId !== undefined
        ? fc.constant(opts.commodityId)
        : fc.constantFrom(...COMMODITIES),
    period: fc.integer({ min: 0, max: opts.maxPeriod ?? 60 }),
    stockOnHand: quantityArb({ zeroWeight: 2 }),
    consumed: quantityArb(),
    received: quantityArb(),
  })

const MISSING = Symbol('missing')

const badPeriods: ReadonlyArray<unknown> = [
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  -1,
  -7,
  2.5,
  0.1,
  Number.MAX_SAFE_INTEGER + 2,
  2 ** 60,
  '3',
  null,
  undefined,
  {},
  true,
  MISSING,
]

const badQuantities: ReadonlyArray<unknown> = [
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  -1,
  -0.5,
  '5',
  null,
  undefined,
  [],
  false,
  MISSING,
]

const badIds: ReadonlyArray<unknown> = [
  MISSING,
  undefined,
  null,
  42,
  {},
  [],
  true,
  '',
  ' ',
  '   ',
  '\t\n',
]

const mutations: ReadonlyArray<{ field: keyof ReportEvent; values: ReadonlyArray<unknown> }> = [
  { field: 'period', values: badPeriods },
  { field: 'stockOnHand', values: badQuantities },
  { field: 'consumed', values: badQuantities },
  { field: 'received', values: badQuantities },
  { field: 'facilityId', values: badIds },
  { field: 'commodityId', values: badIds },
]

// Reports failing validation in exactly one field. Typed as ReportEvent via cast
// so tests can pass them straight to ingest.
export const invalidReportArb: fc.Arbitrary<ReportEvent> = fc
  .tuple(
    validReportArb(),
    fc.constantFrom(...mutations),
    fc.nat({ max: 1000 }),
  )
  .map(([base, mutation, pick]) => {
    const value = mutation.values[pick % mutation.values.length]
    const copy: Record<string, unknown> = { ...base }
    if (value === MISSING) delete copy[mutation.field]
    else copy[mutation.field] = value
    return copy as unknown as ReportEvent
  })

type StreamItem = {
  readonly kind: 'valid' | 'invalid' | 'duplicate' | 'samePeriod' | 'outOfOrder'
  readonly valid: ReportEvent
  readonly invalid: ReportEvent
  readonly pick: number
  readonly delta: number
}

export const reportStreamArb: fc.Arbitrary<ReadonlyArray<ReportEvent>> = fc
  .array(
    fc.record({
      kind: fc.constantFrom('valid', 'valid', 'valid', 'invalid', 'duplicate', 'samePeriod', 'outOfOrder'),
      valid: validReportArb(),
      invalid: invalidReportArb,
      pick: fc.nat({ max: 1000 }),
      delta: fc.nat({ max: 60 }),
    }) as fc.Arbitrary<StreamItem>,
    { minLength: 0, maxLength: 40 },
  )
  .map((items) => {
    const out: ReportEvent[] = []
    const earlierValid: ReportEvent[] = []
    for (const item of items) {
      const earlier =
        earlierValid.length > 0 ? earlierValid[item.pick % earlierValid.length] : undefined
      if (item.kind === 'invalid') {
        out.push(item.invalid)
      } else if (earlier !== undefined && item.kind === 'duplicate') {
        out.push({ ...earlier })
      } else if (earlier !== undefined && item.kind === 'samePeriod') {
        out.push({ ...earlier, consumed: earlier.consumed + 1 + item.delta })
      } else if (earlier !== undefined && item.kind === 'outOfOrder' && earlier.period > 0) {
        out.push({ ...earlier, period: earlier.period - 1 - (item.delta % earlier.period) })
      } else {
        out.push(item.valid)
        earlierValid.push(item.valid)
      }
    }
    return out
  })

export const stateArb: fc.Arbitrary<State> = reportStreamArb.map((stream) =>
  stream.reduce((state, report) => ingest(state, report), emptyState()),
)

type StepMode = 'base' | 'base' | 'base' | 'spike' | 'jump' | 'censored'

// Valid in-order reports for one Series: base rate with occasional spikes, jumps
// (persistent level changes, so breach runs reach persistK), and censored reports.
export const seriesArb = (config: Config = defaultConfig): fc.Arbitrary<Series> =>
  fc
    .record({
      facilityId: fc.constantFrom(...FACILITIES),
      commodityId: fc.constantFrom(...COMMODITIES),
      base: fc.integer({ min: 2, max: 20 }),
      steps: fc.array(
        fc.record({
          mode: fc.constantFrom<StepMode>('base', 'base', 'base', 'spike', 'jump', 'censored'),
          gap: fc.integer({ min: 1, max: 3 }),
          mult: fc.integer({ min: 3, max: 6 }),
          noise: fc.integer({ min: 0, max: 2 }),
          stock: fc.integer({ min: 1, max: 300 }),
          received: fc.integer({ min: 0, max: 50 }),
        }),
        { minLength: 0, maxLength: 40 },
      ),
    })
    .map(({ facilityId, commodityId, base, steps }) => {
      let series = emptySeries(facilityId, commodityId)
      let level = base
      let period = 0
      for (const s of steps) {
        period += s.gap
        if (s.mode === 'jump') level = base * s.mult
        const consumed = (s.mode === 'spike' ? base * s.mult : level) + s.noise
        series = stepSeries(
          series,
          {
            facilityId,
            commodityId,
            period,
            stockOnHand: s.mode === 'censored' ? 0 : s.stock,
            consumed,
            received: s.received,
          },
          config,
        ).series
      }
      return series
    })

export const configArb: fc.Arbitrary<Config> = fc.record({
  alpha: fc.double({ min: 0.01, max: 1, noNaN: true, noDefaultInfinity: true }),
  kSigma: fc.double({ min: 0, max: 6, noNaN: true, noDefaultInfinity: true }),
  persistK: fc.integer({ min: 1, max: 5 }),
  warmupReports: fc.integer({ min: 0, max: 10 }),
  minSd: fc.double({ min: 0, max: 5, noNaN: true, noDefaultInfinity: true }),
  minConsumption: fc.double({ min: 0.01, max: 5, noNaN: true, noDefaultInfinity: true }),
  leadTimePeriods: fc.double({ min: 0, max: 14, noNaN: true, noDefaultInfinity: true }),
  silencePeriods: fc.integer({ min: 0, max: 5 }),
  balanceTolerance: fc.double({ min: 0, max: 5, noNaN: true, noDefaultInfinity: true }),
  escalateAfterPeriods: fc.integer({ min: 0, max: 10 }),
  ackGracePeriods: fc.integer({ min: 0, max: 10 }),
})

// Stable warm-up, then a rising-consumption run that confirms a structural shift
// while stock is falling and ends below leadTimePeriods of cover (Property 15).
// Built with the supplied config (default: defaultConfig).
export const lowStockShiftSeriesArb = (config: Config = defaultConfig): fc.Arbitrary<Series> =>
  fc
    .record({
      facilityId: fc.constantFrom(...FACILITIES),
      commodityId: fc.constantFrom(...COMMODITIES),
      base: fc.integer({ min: 2, max: 10 }),
      mult: fc.integer({ min: 4, max: 8 }),
      extraRun: fc.integer({ min: 0, max: 2 }),
      warmupStock: fc.integer({ min: 100, max: 300 }),
    })
    .map(({ facilityId, commodityId, base, mult, extraRun, warmupStock }) => {
      let series = emptySeries(facilityId, commodityId)
      let period = 0
      const push = (stockOnHand: number, consumed: number): void => {
        period += 1
        series = stepSeries(
          series,
          { facilityId, commodityId, period, stockOnHand, consumed, received: 0 },
          config,
        ).series
      }
      for (let i = 0; i < config.warmupReports + 2; i++) push(warmupStock, base)
      const runLength = config.persistK + extraRun
      const surge = base * mult
      for (let i = 0; i < runLength; i++) {
        // Stock falls toward a small remainder: under one period of surge cover.
        push(Math.max(1, Math.floor(surge * (runLength - i) * 0.1)), surge)
      }
      return series
    })
