import { describe, it, expect } from 'vitest'
import { defaultConfig, validateConfig } from './config'
import { validateReport } from './validate'
import type { ReportEvent } from './types'

const FIELDS = [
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
] as const

describe('defaultConfig', () => {
  it('has exactly the eleven expected keys and is valid', () => {
    expect(Object.keys(defaultConfig).sort()).toEqual([...FIELDS].sort())
    expect(() => validateConfig(defaultConfig)).not.toThrow()
  })
})

describe('validateConfig', () => {
  it.each(FIELDS)('rejects NaN for %s naming the field', (field) => {
    expect(() => validateConfig({ ...defaultConfig, [field]: NaN })).toThrow(
      field,
    )
  })

  it.each(FIELDS)('rejects -1 for %s naming the field', (field) => {
    expect(() => validateConfig({ ...defaultConfig, [field]: -1 })).toThrow(
      field,
    )
  })
})

describe('validateReport', () => {
  const valid: ReportEvent = {
    facilityId: 'F1',
    commodityId: 'C1',
    period: 0,
    stockOnHand: 10,
    consumed: 2,
    received: 0,
  }

  it('accepts a valid report', () => {
    expect(validateReport(valid)).toEqual({ ok: true })
  })

  it('rejects NaN stockOnHand', () => {
    expect(validateReport({ ...valid, stockOnHand: NaN })).toEqual({ ok: false })
  })

  it('rejects negative stockOnHand', () => {
    expect(validateReport({ ...valid, stockOnHand: -1 })).toEqual({ ok: false })
  })
})
