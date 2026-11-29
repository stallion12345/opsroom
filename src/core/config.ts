import type { Config } from './types'

// Single home for every numeric threshold in src/core.
// Defaults come from docs/opsroom-spec.md, defaults table.
export const defaultConfig: Config = {
  alpha: 0.2,
  kSigma: 3,
  persistK: 3,
  warmupReports: 7,
  minSd: 1,
  minConsumption: 0.5,
  leadTimePeriods: 7,
  silencePeriods: 2,
  balanceTolerance: 1,
  escalateAfterPeriods: 2,
  ackGracePeriods: 4,
}

const isFiniteNumber = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v)

const isInt = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v)

// Throws an Error naming the first invalid field, checked in a fixed order.
export function validateConfig(config: Config): void {
  const c = config as unknown as Record<string, unknown>
  const v = c.alpha
  if (!isFiniteNumber(v) || !(v > 0 && v <= 1)) {
    throw new Error('alpha must be in (0, 1]')
  }
  const minSd = c.minSd
  if (!isFiniteNumber(minSd) || minSd < 0) {
    throw new Error('minSd must be a finite number >= 0')
  }
  const minConsumption = c.minConsumption
  if (!isFiniteNumber(minConsumption) || !(minConsumption > 0)) {
    throw new Error('minConsumption must be a finite number > 0')
  }
  for (const name of [
    'kSigma',
    'warmupReports',
    'leadTimePeriods',
    'silencePeriods',
    'balanceTolerance',
  ]) {
    const x = c[name]
    if (!isFiniteNumber(x) || x < 0) {
      throw new Error(`${name} must be a finite number >= 0`)
    }
  }
  const persistK = c.persistK
  if (!isInt(persistK) || persistK < 1) {
    throw new Error('persistK must be an integer >= 1')
  }
  for (const name of ['escalateAfterPeriods', 'ackGracePeriods']) {
    const x = c[name]
    if (!isInt(x) || x < 0) {
      throw new Error(`${name} must be an integer >= 0`)
    }
  }
}

// Merges overrides over defaultConfig into a new object and validates it.
// Throws (via validateConfig) naming the first invalid field.
export const buildConfig = (overrides: Partial<Config> = {}): Config => {
  const merged: Config = { ...defaultConfig, ...overrides }
  validateConfig(merged)
  return merged
}
