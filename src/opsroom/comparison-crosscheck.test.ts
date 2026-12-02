import { describe, expect, it } from 'vitest'
import { defaultConfig } from '../core/config'
import type { Observation } from '../core/escalation'
import { emptyState, ingest, signalsAt } from '../core/index'
import type { ReportEvent, State } from '../core/types'
import evaluationResults from '../synth/evaluation-results.json'
import { evaluateSeed } from '../synth/evaluate'
import { generate } from '../synth/generate'
import {
  comparisonView,
  computeNaiveSweep,
  eligibleSeriesOf,
  naiveConfigFor,
  naivePresenceBySeries,
  opsroomPresenceBySeries,
  parseNaiveThresholds,
  runningFalseActionCount,
} from './comparison'

// Feature: opsroom-comparison, Property 11: Running false-action counts agree
// with evaluate.ts's own per-period definition (Decision D5).
// **Validates: Requirements 5.1, 5.2**
//
// Single fixed cross-check on one held-out seed (101), run once. It compares
// against the sum of ToolMetrics.falseActionPerPeriod, not falseActionSignalsTotal.

const SEED = 101

const sum = (xs: ReadonlyArray<number>): number => xs.reduce((a, b) => a + b, 0)

describe('Feature: opsroom-comparison, Property 11', () => {
  it('runningFalseActionCount and comparisonView match evaluateSeed falseActionPerPeriod sums', () => {
    const started = Date.now()

    const thresholds = parseNaiveThresholds(evaluationResults)
    expect(thresholds).not.toBeNull()
    const synthConfig = naiveConfigFor({}, thresholds!)
    expect(synthConfig.naiveStockLevel).toBe(30)
    expect(synthConfig.naiveConsumptionLimit).toBe(60)
    const coreConfig = defaultConfig

    const dataset = generate(SEED, synthConfig)
    const last = dataset.periodCount - 1

    // Mirror evaluateSeed: ingest the reports for period p, then signalsAt(p).
    const byPeriod: ReportEvent[][] = Array.from(
      { length: dataset.periodCount },
      () => [],
    )
    for (const r of dataset.reports) {
      if (r.period >= 0 && r.period < dataset.periodCount) byPeriod[r.period].push(r)
    }
    let state: State = emptyState()
    const history: Observation[] = []
    for (let p = 0; p < dataset.periodCount; p++) {
      for (const report of byPeriod[p]) state = ingest(state, report, coreConfig)
      history.push({ period: p, signals: signalsAt(state, p, coreConfig) })
    }

    const naiveSweep = computeNaiveSweep(dataset, synthConfig)
    const { eligible } = eligibleSeriesOf(dataset)

    const opsroomCount = runningFalseActionCount(
      opsroomPresenceBySeries(history, last),
      eligible,
      last,
    )
    const naiveCount = runningFalseActionCount(
      naivePresenceBySeries(naiveSweep, last),
      eligible,
      last,
    )

    const result = evaluateSeed(dataset, coreConfig, synthConfig)
    const cyberExpected = sum(result.cyberstride.falseActionPerPeriod)
    const naiveExpected = sum(result.naive.falseActionPerPeriod)

    const view = comparisonView(dataset, history, naiveSweep, last, thresholds)

    const elapsedMs = Date.now() - started
    console.log(
      `crosscheck seed=${SEED} periods=${dataset.periodCount} ` +
        `opsroom=${opsroomCount} evaluate.cyberstride=${cyberExpected} ` +
        `naive=${naiveCount} evaluate.naive=${naiveExpected} ` +
        `view.opsroom=${view.opsroomFalseActionCount} view.naive=${String(view.naiveFalseActionCount)} ` +
        `runtimeMs=${elapsedMs}`,
    )

    expect(opsroomCount).toBe(cyberExpected)
    expect(naiveCount).toBe(naiveExpected)
    expect(view.opsroomFalseActionCount).toBe(cyberExpected)
    expect(view.naiveFalseActionCount).toBe(naiveExpected)
  })
})
