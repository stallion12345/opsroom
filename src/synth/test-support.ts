import { generate, MAX_SERIES_DEMAND } from './generate'
import type { Dataset } from './generate'
import type { SynthConfig } from './config'

// Shared helpers for property tests that run `generate` on random grids
// (design Open Question 19). Test support only; not used by production code.

const INFEASIBLE_TEXT = 'delayedResupply constraints are infeasible'

/**
 * Generates a Dataset. Returns null only when `generate` rejects with the
 * documented R6.7 delayedResupply infeasibility error. Any other error is
 * rethrown, so it fails the run. Callers must pair this helper with a
 * non-vacuity counter and assert its minimum share after the run.
 */
export const generateOrInfeasible = (seed: number, config: SynthConfig): Dataset | null => {
  try {
    return generate(seed, config)
  } catch (e) {
    if (e instanceof Error && e.message.includes(INFEASIBLE_TEXT)) return null
    throw e
  }
}

export const hasStockoutLabel = (ds: Dataset): boolean =>
  ds.faultLabels.some((l) => l.kind === 'delayedResupply')

/**
 * Natural-decline invariant (R6.2, R6.3, R6.8, R6.9, R9.9) for every
 * delayedResupply label of the Dataset. Returns the list of violations, empty
 * when the invariant holds.
 */
export const naturalDeclineViolations = (
  ds: Dataset,
  resupplyIntervalPeriods: number,
): string[] => {
  const out: string[] = []
  for (const label of ds.faultLabels) {
    if (label.kind !== 'delayedResupply') continue
    const key = `${label.facilityId}/${label.commodityId}`
    const f = label.firstAffectedPeriod
    const s = label.stockoutPeriod as number
    const at = new Map<number, Dataset['reports'][number]>()
    for (const r of ds.reports) {
      if (r.facilityId === label.facilityId && r.commodityId === label.commodityId) {
        at.set(r.period, r)
      }
    }
    if (!(f > 0 && f % resupplyIntervalPeriods === 0)) out.push(`${key}: F ${f} not a positive multiple`)
    if (label.lastAffectedPeriod !== s + 1) out.push(`${key}: last ${label.lastAffectedPeriod} != S+1`)
    for (let p = f; p <= s; p++) {
      if (at.get(p)?.received !== 0) out.push(`${key}: received not 0 at ${p}`)
    }
    if (!((at.get(s + 1)?.received ?? 0) > 0)) out.push(`${key}: received not positive at S+1`)
    for (let p = f; p <= s; p++) {
      const prev = at.get(p - 1)
      const cur = at.get(p)
      if (prev === undefined || cur === undefined || cur.stockOnHand > prev.stockOnHand) {
        out.push(`${key}: stockOnHand rises at ${p}`)
      }
    }
    const atS = at.get(s)
    const before = at.get(s - 1)
    if (atS === undefined || before === undefined || atS.consumed !== before.stockOnHand) {
      out.push(`${key}: consumed at S != stockOnHand at S-1`)
    }
    if (atS !== undefined && atS.consumed > MAX_SERIES_DEMAND) out.push(`${key}: consumed at S above max`)
  }
  return out
}
