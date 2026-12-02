import { defaultConfig } from '../core/config'

export type SynthConfig = {
  readonly facilityCount: number
  readonly commodityCount: number
  readonly periodCount: number
  readonly surgeCount: number
  readonly delayCount: number
  readonly silentCount: number
  readonly spikeCount: number
  readonly resupplyIntervalPeriods: number
  readonly safetyPeriods: number
  readonly surgeFactor: number
  readonly spikeFactor: number
  readonly naiveStockLevel: number
  readonly naiveConsumptionLimit: number
  readonly maxFalseActionRate: number
  readonly tuningCandidateCount: number // positive integer, default 12 (R2.7, R14.8)
  // 'deliveryTarget' (the default, Decision 34): each series starts at its Delivery_Target.
  // A number applies to every series; an array gives one value per series (R2.7, R3.5).
  readonly openingStock: ReadonlyArray<number> | number | 'deliveryTarget'
}

// Starting values. naiveStockLevel, naiveConsumptionLimit and maxFalseActionRate
// are initial choices that may be adjusted when the Generator and tuning exist.
// safetyPeriods is 10, 3 above the lowest value R2.7 allows
// (defaultConfig.leadTimePeriods). With 7, 81 percent of the false stockoutRisk
// signals on clean series came one period before a delivery, at 4.5 to 7.0
// periods of cover (Decision 32).
// openingStock is 'deliveryTarget': each series starts at its Delivery_Target,
// (resupplyIntervalPeriods + safetyPeriods) x baseRate rounded up, the stock
// level a normal delivery tops up to (Decision 34).
export const defaultSynthConfig: SynthConfig = {
  facilityCount: 12,
  commodityCount: 4,
  periodCount: 90,
  surgeCount: 2,
  delayCount: 3,
  silentCount: 1,
  spikeCount: 2,
  resupplyIntervalPeriods: 7,
  safetyPeriods: 10,
  surgeFactor: 2.5,
  spikeFactor: 4,
  naiveStockLevel: 20,
  naiveConsumptionLimit: 50,
  maxFalseActionRate: 0.05,
  tuningCandidateCount: 12,
  openingStock: 'deliveryTarget',
}

const MAX_STOCK = 999_999_999

const isNum = (v: unknown): v is number => typeof v === 'number'
const isFinite_ = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v)
const isInt = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v)

const fail = (field: string, rule: string): never => {
  throw new Error(`${field} ${rule}`)
}

const isStock = (v: unknown): v is number =>
  isInt(v) && v >= 0 && v <= MAX_STOCK

// The single Config_Validator (R2.7). Throws an Error naming the first invalid
// field, checked in a fixed order. Checks Synth fields only.
export const validateSynthConfig = (config: SynthConfig): void => {
  const c = config as unknown as Record<string, unknown>

  const intRange = (name: string, min: number, max: number): void => {
    const v = c[name]
    if (!isInt(v) || v < min || v > max) {
      fail(name, `must be an integer from ${min} to ${max}`)
    }
  }
  const nonNegInt = (name: string): void => {
    const v = c[name]
    if (!isInt(v) || v < 0) fail(name, 'must be a non-negative integer')
  }

  intRange('facilityCount', 1, 500)
  intRange('commodityCount', 1, 50)
  intRange('periodCount', 1, 1000)
  nonNegInt('surgeCount')
  nonNegInt('delayCount')
  nonNegInt('silentCount')
  nonNegInt('spikeCount')

  const interval = c.resupplyIntervalPeriods
  if (!isInt(interval) || interval < 1) {
    fail('resupplyIntervalPeriods', 'must be a positive integer')
  }

  const safety = c.safetyPeriods
  if (
    !isFinite_(safety) ||
    safety < 0 ||
    safety < defaultConfig.leadTimePeriods
  ) {
    fail(
      'safetyPeriods',
      `must be a finite number >= 0 and >= defaultConfig.leadTimePeriods (${defaultConfig.leadTimePeriods})`,
    )
  }

  for (const name of ['surgeFactor', 'spikeFactor']) {
    const v = c[name]
    if (!isFinite_(v) || !(v > 1)) fail(name, 'must be a finite number > 1')
  }
  for (const name of ['naiveStockLevel', 'naiveConsumptionLimit']) {
    if (!isFinite_(c[name])) fail(name, 'must be a finite number')
  }

  const rate = c.maxFalseActionRate
  if (!isNum(rate) || Number.isNaN(rate) || rate < 0 || rate > 1) {
    fail('maxFalseActionRate', 'must be a number from 0 to 1')
  }

  const candidates = c.tuningCandidateCount
  if (!isInt(candidates) || candidates < 1) {
    fail('tuningCandidateCount', 'must be a positive integer')
  }

  const stock = c.openingStock
  if (stock === 'deliveryTarget') {
    // Resolved per series by the Generator once the base rate is drawn.
  } else if (Array.isArray(stock)) {
    const expected = (c.facilityCount as number) * (c.commodityCount as number)
    if (stock.length !== expected) {
      fail(
        'openingStock',
        `must have exactly ${expected} entries (facilityCount x commodityCount), got ${stock.length}`,
      )
    }
    for (let i = 0; i < stock.length; i++) {
      if (!isStock(stock[i])) {
        fail(
          'openingStock',
          `invalid at Series index ${i}: must be an integer from 0 to ${MAX_STOCK}`,
        )
      }
    }
  } else if (!isStock(stock)) {
    fail(
      'openingStock',
      `must be 'deliveryTarget' or an integer from 0 to ${MAX_STOCK}`,
    )
  }
}

// Merges overrides over defaultSynthConfig into a new object and validates it.
export const buildSynthConfig = (
  overrides: Partial<SynthConfig> = {},
): SynthConfig => {
  const merged: SynthConfig = { ...defaultSynthConfig, ...overrides }
  validateSynthConfig(merged)
  return merged
}
