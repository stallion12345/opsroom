import { describe, expect, it } from 'vitest'
import { buildSynthConfig } from '../synth/config'
import { generate } from '../synth/generate'
import {
  comparisonView,
  computeNaiveSweep,
  faultLabelRows,
  opsroomPresenceBySeries,
} from './comparison'

// Referential memoisation of the naive sweep is done by useMemo in App.tsx
// (design D7, task 20) and is not unit-testable here (no DOM environment).
// These tests cover what makes memoisation safe: computeNaiveSweep is
// deterministic, does not mutate its inputs, and has one entry per period.
describe('computeNaiveSweep memoisation safety', () => {
  const config = buildSynthConfig({
    facilityCount: 6,
    commodityCount: 2,
    periodCount: 30,
  })
  const dataset = generate(1, config)

  it('returns deeply equal results for the same (dataset, config)', () => {
    const first = computeNaiveSweep(dataset, config)
    const second = computeNaiveSweep(dataset, config)
    expect(second).toEqual(first)
  })

  it('does not mutate the dataset or the config', () => {
    const datasetSnapshot = structuredClone(dataset)
    const configSnapshot = structuredClone(config)
    computeNaiveSweep(dataset, config)
    expect(dataset).toEqual(datasetSnapshot)
    expect(config).toEqual(configSnapshot)
  })

  it('has one entry per period', () => {
    expect(computeNaiveSweep(dataset, config)).toHaveLength(dataset.periodCount)
  })
})

// Task 11.5: unavailable-naive propagation in fault-label rows.
describe('unavailable naive propagation', () => {
  const config = buildSynthConfig({
    facilityCount: 6,
    commodityCount: 2,
    periodCount: 30,
  })
  const dataset = generate(1, config)
  const p = dataset.periodCount - 1
  const thresholds = { naiveStockLevel: 5, naiveConsumptionLimit: 100 }

  it('faultLabelRows marks every naive value unavailable and keeps Opsroom values', () => {
    const presence = opsroomPresenceBySeries([], p)
    const rows = faultLabelRows(dataset, presence, null, p)
    expect(rows.length).toBeGreaterThan(0)
    expect(rows).toHaveLength(dataset.faultLabels.length)
    for (const row of rows) {
      expect(row.naiveFirstActionPeriod).toBe('unavailable')
      const v = row.opsroomFirstActionPeriod
      expect(v === null || typeof v === 'number').toBe(true)
    }
  })

  it('comparisonView with a null sweep reports naive outputs as unavailable', () => {
    const view = comparisonView(dataset, [], null, p, thresholds)
    expect(view.naiveAvailable).toBe(false)
    expect(view.thresholds).toBeNull()
    expect(view.naiveFalseActionCount).toBeNull()
    expect(view.naiveFlagCountNow).toBeNull()
    expect(view.rows.length).toBeGreaterThan(0)
    for (const row of view.rows) {
      expect(row.naiveFirstActionPeriod).toBe('unavailable')
    }
  })
})
