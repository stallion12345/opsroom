import { describe, it, expect } from 'vitest'
import { defaultConfig } from './config'
import { emptySeries, stepSeries, forecastConsumption, periodsOfStock } from './filter'
import type { ReportEvent, Series } from './types'

// Signal-level checks (no Signal at periods 1 to 9; consumptionShift and
// stockoutRisk Signals raised at period 10) are added in task 5.

const consumed = [10, 10, 10, 10, 10, 10, 10, 14, 15, 16]
const stock = [195, 185, 175, 165, 155, 145, 135, 121, 106, 90]

const reports: ReportEvent[] = consumed.map((c, i) => ({
  facilityId: 'F1',
  commodityId: 'C1',
  period: i + 1,
  stockOnHand: stock[i],
  consumed: c,
  received: 0,
}))

const run = () => {
  let series: Series = emptySeries('F1', 'C1')
  const steps: { series: Series; events: ReadonlyArray<{ period: number }> }[] = []
  for (const r of reports) {
    const step = stepSeries(series, r, defaultConfig)
    series = step.series
    steps.push({ series: step.series, events: step.signalEvents })
  }
  return steps
}

describe('worked example', () => {
  const steps = run()

  it('has balanced stock data', () => {
    for (let i = 1; i < reports.length; i++) {
      expect(reports[i].stockOnHand).toBe(
        reports[i - 1].stockOnHand + reports[i].received - reports[i].consumed,
      )
    }
  })

  it('reports 1 to 7 are normal with no shift', () => {
    for (let i = 0; i < 7; i++) {
      expect(steps[i].events).toHaveLength(0)
      expect(steps[i].series.breachRun).toBe(0)
      expect(steps[i].series.seriesClass).toBe('normal')
    }
  })

  it('reports 8 and 9 are transient spikes', () => {
    expect(steps[7].events).toHaveLength(0)
    expect(steps[7].series.breachRun).toBe(1)
    expect(steps[7].series.seriesClass).toBe('transientSpike')
    expect(steps[8].events).toHaveLength(0)
    expect(steps[8].series.breachRun).toBe(2)
    expect(steps[8].series.seriesClass).toBe('transientSpike')
  })

  it('report 10 confirms a structural shift', () => {
    const s = steps[9]
    expect(s.events).toHaveLength(1)
    expect(s.events[0].period).toBe(10)
    expect(s.series.seriesClass).toBe('structuralShift')
    expect(s.series.baseline?.mean).toBe(15)
    expect(s.series.baseline?.variance).toBe(0)
    expect(forecastConsumption(s.series, defaultConfig)).toBe(15)
    expect(periodsOfStock(s.series, defaultConfig)).toBe(6)
    expect(periodsOfStock(s.series, defaultConfig)!).toBeLessThan(defaultConfig.leadTimePeriods)
  })

  it('has no shift event at any report other than 10', () => {
    steps.forEach((s, i) => {
      if (i !== 9) expect(s.events).toHaveLength(0)
    })
  })
})
