import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { configArb, reportStreamArb, stateArb } from './arbitraries'
import { buildConfig, defaultConfig, validateConfig } from './config'
import { ingest, signalsAt } from './index'
import type { Config } from './types'

const FIELDS: ReadonlyArray<keyof Config> = [
  'alpha',
  'kSigma',
  'persistK',
  'warmupReports',
  'minSd',
  'minConsumption',
  'leadTimePeriods',
  'silencePeriods',
  'balanceTolerance',
  'escalateAfterPeriods',
  'ackGracePeriods',
]

// Independent oracle for the R24.5 ranges.
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const int = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)
const isValidValue = (field: keyof Config, v: unknown): boolean => {
  switch (field) {
    case 'alpha':
      return fin(v) && v > 0 && v <= 1
    case 'minConsumption':
      return fin(v) && v > 0
    case 'persistK':
      return int(v) && v >= 1
    case 'escalateAfterPeriods':
    case 'ackGracePeriods':
      return int(v) && v >= 0
    default:
      return fin(v) && v >= 0
  }
}

// A random subset of fields taken from a configArb sample.
const overridesArb: fc.Arbitrary<Partial<Config>> = fc
  .tuple(configArb, fc.array(fc.boolean(), { minLength: 11, maxLength: 11 }))
  .map(([cfg, mask]) => {
    const out: Record<string, number> = {}
    FIELDS.forEach((f, i) => {
      if (mask[i]) out[f] = cfg[f]
    })
    return out as Partial<Config>
  })

const candidateValueArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.constantFrom<unknown>(
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    -1,
    -0.5,
    0,
    1.5,
    2.5,
    7.25,
    '3',
    null,
    undefined,
    {},
    [],
    true,
  ),
  fc.double({ min: -100, max: 100 }),
  fc.integer({ min: -5, max: 100 }),
  fc.double({ min: 1.0000001, max: 50, noNaN: true }),
)

describe('buildConfig (Property 23)', () => {
  // Feature: cyberstride, Property 23: buildConfig validates every field once and never lets ingest/signalsAt throw
  // **Validates: Requirements R24.5**
  it('merges valid overrides over defaults without mutation and passes validateConfig', () => {
    fc.assert(
      fc.property(overridesArb, (overrides) => {
        const overridesBefore = { ...overrides }
        const defaultsBefore = { ...defaultConfig }
        const built = buildConfig(overrides)
        expect(built).toEqual({ ...defaultConfig, ...overrides })
        expect(overrides).toEqual(overridesBefore)
        expect(defaultConfig).toEqual(defaultsBefore)
        expect(() => validateConfig(built)).not.toThrow()
      }),
      { numRuns: 200 },
    )
  })

  // Feature: cyberstride, Property 23: buildConfig validates every field once and never lets ingest/signalsAt throw
  // **Validates: Requirements R24.5**
  it('throws an Error naming any field given an invalid value, with other fields valid', () => {
    fc.assert(
      fc.property(
        configArb,
        fc.constantFrom(...FIELDS),
        candidateValueArb,
        (valid, field, value) => {
          const overrides = { ...valid, [field]: value } as unknown as Partial<Config>
          if (isValidValue(field, value)) {
            expect(() => buildConfig(overrides)).not.toThrow()
            return
          }
          let thrown: unknown
          try {
            buildConfig(overrides)
          } catch (e) {
            thrown = e
          }
          expect(thrown).toBeInstanceOf(Error)
          expect((thrown as Error).message).toContain(field)
        },
      ),
      { numRuns: 500 },
    )
  })

  // Feature: cyberstride, Property 23: buildConfig validates every field once and never lets ingest/signalsAt throw
  // **Validates: Requirements R24.5**
  it('hits every field with the named invalid values (NaN, Infinity, negative, non-number, undefined, field-specific)', () => {
    const always: ReadonlyArray<unknown> = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -1,
      '1',
      undefined,
      null,
    ]
    const specific: Record<string, ReadonlyArray<unknown>> = {
      alpha: [0, 1.0001, 2, 50],
      minConsumption: [0],
      persistK: [0, 1.5, 2.5],
      escalateAfterPeriods: [0.5, 1.5],
      ackGracePeriods: [0.5, 1.5],
    }
    fc.assert(
      fc.property(configArb, fc.constantFrom(...FIELDS), fc.nat({ max: 1000 }), (valid, field, pick) => {
        const pool = [...always, ...(specific[field] ?? [])]
        const value = pool[pick % pool.length]
        expect(isValidValue(field, value)).toBe(false)
        const overrides = { ...valid, [field]: value } as unknown as Partial<Config>
        expect(() => buildConfig(overrides)).toThrow(Error)
        expect(() => buildConfig(overrides)).toThrow(field)
      }),
      { numRuns: 500 },
    )
  })

  // Feature: cyberstride, Property 23: buildConfig validates every field once and never lets ingest/signalsAt throw
  // **Validates: Requirements R24.5**
  it('ingest and signalsAt never throw for a built config', () => {
    const periodArb: fc.Arbitrary<number> = fc.oneof(
      fc.integer({ min: 0, max: 80 }),
      fc.constantFrom(
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        -1,
        2.5,
        Number.MAX_SAFE_INTEGER,
        Number.MAX_SAFE_INTEGER + 2,
      ),
    )
    fc.assert(
      fc.property(overridesArb, stateArb, reportStreamArb, periodArb, (overrides, state, stream, period) => {
        const config = buildConfig(overrides)
        expect(() => {
          let s = state
          for (const report of stream) s = ingest(s, report, config)
          signalsAt(s, period, config)
          signalsAt(state, period, config)
        }).not.toThrow()
      }),
      { numRuns: 200 },
    )
  })
})
