// Feature: opsroom-detail, Property 7: Why text rules
// **Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8**
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { seriesArb } from '../core/arbitraries'
import { defaultConfig } from '../core/config'
import type { Signal, SignalKind, Tier } from '../core/types'
import { whyLines } from './detail'
import type { ResolvedSelection } from './detail'
import { seriesTrace } from './trace'

const KINDS: ReadonlyArray<SignalKind> = [
  'stockout',
  'stockoutRisk',
  'silent',
  'consumptionShift',
  'dataQuality',
]
const TIERS: ReadonlyArray<Tier> = ['action', 'advisory']
const FORBIDDEN = ['diagnos', 'disease', 'outbreak', 'patient', 'treatment', 'clinical']
const OTHER_FACILITIES = ['F1', 'F2', 'F3', 'F9']
const OTHER_COMMODITIES = ['C1', 'C2', 'C9']

const scenarioArb = fc.record({
  series: seriesArb(defaultConfig),
  period: fc.integer({ min: 0, max: 130 }),
  signalSeeds: fc.array(
    fc.record({
      same: fc.boolean(),
      facilityId: fc.constantFrom(...OTHER_FACILITIES),
      commodityId: fc.constantFrom(...OTHER_COMMODITIES),
      kind: fc.constantFrom(...KINDS),
      tier: fc.constantFrom(...TIERS),
      periodsOfStock: fc.option(
        fc.double({ min: 0, max: 50, noNaN: true, noDefaultInfinity: true }),
        { nil: null },
      ),
      raisedPeriod: fc.integer({ min: 0, max: 130 }),
    }),
    { minLength: 0, maxLength: 8 },
  ),
})

describe('Property 7: Why text rules', () => {
  it('follows the why text rules for any trace and signal list', () => {
    fc.assert(
      fc.property(scenarioArb, ({ series, period, signalSeeds }) => {
        const { facilityId, commodityId } = series
        const trace = seriesTrace(series, facilityId, commodityId, period)
        const signals: ReadonlyArray<Signal> = signalSeeds.map((s) => ({
          facilityId: s.same ? facilityId : s.facilityId,
          commodityId: s.same ? commodityId : s.commodityId,
          kind: s.kind,
          tier: s.tier,
          periodsOfStock: s.periodsOfStock,
          raisedPeriod: s.raisedPeriod,
        }))
        const resolved: ResolvedSelection = { facilityId, commodityId, signal: null }
        const lines = whyLines(resolved, trace, signals)

        const mine = signals.filter(
          (s) => s.facilityId === facilityId && s.commodityId === commodityId,
        )
        const spikes = trace.points.filter(
          (p) => !p.censored && p.classAfter === 'transientSpike',
        ).length
        const hasShift = mine.some((s) => s.kind === 'consumptionShift')

        // One non-quiet line per matching signal, in list order.
        const nonQuiet = lines.filter((l) => !l.quiet)
        const quiet = lines.filter((l) => l.quiet)
        if (mine.length > 0) {
          expect(nonQuiet).toHaveLength(mine.length)
          mine.forEach((s, i) => {
            const line = lines[i]
            expect(line).toBeDefined()
            expect(line?.quiet).toBe(false)
            if (s.kind === 'consumptionShift') {
              expect(line?.text.toLowerCase()).toContain('demand')
            }
          })
        }

        // Forbidden words never appear.
        for (const l of lines) {
          const lower = l.text.toLowerCase()
          for (const w of FORBIDDEN) {
            expect(lower).not.toContain(w)
          }
        }

        // Quiet line exactly when a spike exists and no matching consumptionShift.
        const expectQuiet = spikes >= 1 && !hasShift
        expect(quiet).toHaveLength(expectQuiet ? 1 : 0)
        const q = quiet[0]
        if (expectQuiet && q !== undefined) {
          expect(q.text.startsWith('Watched quietly, no alert.')).toBe(true)
          if (trace.series.seriesClass === 'transientSpike') {
            expect(q.text).toContain(String(defaultConfig.persistK))
          } else {
            expect(q.text).toContain(`${spikes} earlier report(s)`)
          }
        }

        // No matching signals and no spikes: exactly one line.
        if (mine.length === 0 && spikes === 0) {
          expect(lines).toHaveLength(1)
          if (trace.points.length === 0) {
            expect(lines[0]?.text).toBe('No report has arrived yet for this series.')
          }
        }
      }),
      { numRuns: 100 },
    )
  })
})
