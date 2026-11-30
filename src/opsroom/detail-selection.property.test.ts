import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { Signal, SignalKind, Tier } from '../core/types'
import type { Dataset } from '../synth/generate'
import {
  facilitySelectedFlags,
  resolveSelection,
  signalSelectedFlags,
  toggleSelection,
} from './detail'
import type { Selection } from './detail'

const kinds: ReadonlyArray<SignalKind> = [
  'stockout',
  'stockoutRisk',
  'silent',
  'consumptionShift',
  'dataQuality',
]
const tiers: ReadonlyArray<Tier> = ['action', 'advisory']

// Small id pools so keys collide often. F4 and F5 are never in the Dataset.
const datasetFacilityIds: ReadonlyArray<string> = ['F0', 'F1', 'F2', 'F3']
const allFacilityIds: ReadonlyArray<string> = [...datasetFacilityIds, 'F4', 'F5']
const commodityIds: ReadonlyArray<string> = ['C0', 'C1', 'C2']

const signalArb: fc.Arbitrary<Signal> = fc.record({
  facilityId: fc.constantFrom(...allFacilityIds),
  commodityId: fc.constantFrom(...commodityIds),
  kind: fc.constantFrom(...kinds),
  tier: fc.constantFrom(...tiers),
  periodsOfStock: fc.option(fc.double({ min: 0, max: 1000, noNaN: true }), {
    nil: null,
  }),
  raisedPeriod: fc.integer({ min: 0, max: 100 }),
})

// Core guarantees unique (facility, commodity, kind) keys in a signal list.
// The "at most one flag" clause depends on that, so the lists are generated
// with unique keys. Without it, duplicates would break the clause by construction.
const signalsArb: fc.Arbitrary<ReadonlyArray<Signal>> = fc.uniqueArray(signalArb, {
  maxLength: 30,
  selector: (s) => `${s.facilityId}|${s.commodityId}|${s.kind}`,
})

const facilityIdsArb = fc.uniqueArray(fc.constantFrom(...datasetFacilityIds), {
  maxLength: datasetFacilityIds.length,
})

const commoditiesArb = (minLength: number) =>
  fc.uniqueArray(fc.constantFrom(...commodityIds), { minLength, maxLength: 3 })

const datasetFor = (
  facilityIds: ReadonlyArray<string>,
  commodityIdList: ReadonlyArray<string>,
): Dataset => ({
  seed: 1,
  facilities: facilityIds.map((id) => ({ id })),
  commodities: commodityIdList.map((id) => ({ id, label: 'Commodity' })),
  periodCount: 1,
  reports: [],
  faultLabels: [],
})

const selectionArb: fc.Arbitrary<Selection> = fc.oneof(
  fc.constant(null),
  fc.record({
    kind: fc.constant<'signal'>('signal'),
    facilityId: fc.constantFrom(...allFacilityIds),
    commodityId: fc.constantFrom(...commodityIds),
    signalKind: fc.constantFrom(...kinds),
  }),
  fc.record({
    kind: fc.constant<'facility'>('facility'),
    facilityId: fc.constantFrom(...allFacilityIds),
  }),
)

const nonNullSelectionArb: fc.Arbitrary<NonNullable<Selection>> = selectionArb.filter(
  (s): s is NonNullable<Selection> => s !== null,
)

describe('selection resolution properties', () => {
  // Feature: opsroom-detail, Property 6: Selection resolution and flags
  // **Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 4.3, 4.4, 4.5**
  it('resolves selections as specified', () => {
    fc.assert(
      fc.property(
        facilityIdsArb,
        commoditiesArb(1),
        signalsArb,
        selectionArb,
        (facilityIds, commodityList, signals, sel) => {
          const dataset = datasetFor(facilityIds, commodityList)
          const resolved = resolveSelection(sel, dataset, signals)

          if (sel === null || !facilityIds.includes(sel.facilityId)) {
            expect(resolved).toBeNull()
            return
          }

          if (sel.kind === 'signal') {
            const match =
              signals.find(
                (s) =>
                  s.facilityId === sel.facilityId &&
                  s.commodityId === sel.commodityId &&
                  s.kind === sel.signalKind,
              ) ?? null
            expect(resolved).not.toBeNull()
            expect(resolved?.facilityId).toBe(sel.facilityId)
            expect(resolved?.commodityId).toBe(sel.commodityId)
            expect(resolved?.signal).toEqual(match)
            return
          }

          const first = signals.find((s) => s.facilityId === sel.facilityId)
          expect(resolved).not.toBeNull()
          if (first !== undefined) {
            expect(resolved?.facilityId).toBe(first.facilityId)
            expect(resolved?.commodityId).toBe(first.commodityId)
            expect(resolved?.signal).toEqual(first)
          } else {
            expect(resolved?.facilityId).toBe(sel.facilityId)
            expect(resolved?.commodityId).toBe(commodityList[0])
            expect(resolved?.signal).toBeNull()
          }
        },
      ),
      { numRuns: 100 },
    )
  })

  // Feature: opsroom-detail, Property 6: Selection resolution and flags
  // **Validates: Requirements 3.5**
  it('gives null for a facility without signals when there are no commodities', () => {
    fc.assert(
      fc.property(
        facilityIdsArb,
        signalsArb,
        fc.constantFrom(...allFacilityIds),
        (facilityIds, signals, facilityId) => {
          const dataset = datasetFor(facilityIds, [])
          const sel: Selection = { kind: 'facility', facilityId }
          const hasSignals = signals.some((s) => s.facilityId === facilityId)
          const resolved = resolveSelection(sel, dataset, signals)
          if (facilityIds.includes(facilityId) && !hasSignals) {
            expect(resolved).toBeNull()
          }
        },
      ),
      { numRuns: 100 },
    )
  })

  // Feature: opsroom-detail, Property 6: Selection resolution and flags
  // **Validates: Requirements 4.3, 4.4, 4.5**
  it('marks at most one signal and at most one facility as selected', () => {
    fc.assert(
      fc.property(
        facilityIdsArb,
        commoditiesArb(1),
        signalsArb,
        selectionArb,
        (facilityIds, commodityList, signals, sel) => {
          const dataset = datasetFor(facilityIds, commodityList)
          const signalFlags = signalSelectedFlags(sel, signals)
          const facilityFlags = facilitySelectedFlags(sel, dataset)

          expect(signalFlags.length).toBe(signals.length)
          expect(facilityFlags.length).toBe(dataset.facilities.length)
          expect(signalFlags.filter((f) => f).length).toBeLessThanOrEqual(1)
          expect(facilityFlags.filter((f) => f).length).toBeLessThanOrEqual(1)

          if (sel === null || sel.kind === 'facility') {
            expect(signalFlags.some((f) => f)).toBe(false)
          }
          if (sel === null || sel.kind === 'signal') {
            expect(facilityFlags.some((f) => f)).toBe(false)
          }
          signalFlags.forEach((flag, i) => {
            const s = signals[i]
            const expected =
              sel !== null &&
              sel.kind === 'signal' &&
              sel.facilityId === s.facilityId &&
              sel.commodityId === s.commodityId &&
              sel.signalKind === s.kind
            expect(flag).toBe(expected)
          })
          facilityFlags.forEach((flag, i) => {
            const f = dataset.facilities[i]
            expect(flag).toBe(
              sel !== null && sel.kind === 'facility' && sel.facilityId === f.id,
            )
          })
        },
      ),
      { numRuns: 100 },
    )
  })

  // Feature: opsroom-detail, Property 6: Selection resolution and flags
  // **Validates: Requirements 4.3, 4.4, 4.5**
  it('toggles a selection off with itself and switches to a different one', () => {
    fc.assert(
      fc.property(selectionArb, nonNullSelectionArb, (current, next) => {
        const same = JSON.stringify(current) === JSON.stringify(next)
        const result = toggleSelection(current, next)
        if (same) {
          expect(result).toBeNull()
        } else {
          expect(result).toEqual(next)
        }
        // Toggling with an independent copy of itself always clears.
        const copy: NonNullable<Selection> = structuredClone(next)
        expect(toggleSelection(next, copy)).toBeNull()
      }),
      { numRuns: 100 },
    )
  })
})
