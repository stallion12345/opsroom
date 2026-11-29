import type { ReportEvent } from './types'

export type ValidationResult =
  | { readonly ok: true }
  | { readonly ok: false }

const OK: ValidationResult = { ok: true }
const REJECT: ValidationResult = { ok: false }

const isNonNegativeFinite = (v: unknown): boolean =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0

const isNonBlankString = (v: unknown): boolean =>
  typeof v === 'string' && v.trim().length > 0

const isValidPeriod = (v: unknown): boolean =>
  typeof v === 'number' &&
  Number.isInteger(v) &&
  v >= 0 &&
  v <= Number.MAX_SAFE_INTEGER

export const validateReport = (
  report: ReportEvent | unknown,
): ValidationResult => {
  try {
    if (typeof report !== 'object' || report === null) return REJECT
    const r = report as Record<string, unknown>
    const valid =
      isNonBlankString(r.facilityId) &&
      isNonBlankString(r.commodityId) &&
      isValidPeriod(r.period) &&
      isNonNegativeFinite(r.stockOnHand) &&
      isNonNegativeFinite(r.consumed) &&
      isNonNegativeFinite(r.received)
    return valid ? OK : REJECT
  } catch {
    return REJECT
  }
}
