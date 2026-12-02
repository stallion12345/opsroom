import { describe, expect, it } from 'vitest'
import { escalate } from '../core/escalation'
import type { Observation } from '../core/escalation'
import type { Signal, SignalKind, Tier } from '../core/types'
import type { Dataset } from '../synth/generate'
import {
  announcement,
  emptyMessage,
  escalationView,
  facilityCells,
  hexLabel,
  newSignalCount,
  queueCards,
  selectedEscalation,
} from './selectors'

const makeDataset = (
  facilities: Dataset['facilities'],
): Dataset => ({
  seed: 1,
  facilities,
  commodities: [{ id: 'C01', label: 'Placeholder' }],
  periodCount: 10,
  reports: [],
  faultLabels: [],
})

const makeSignal = (
  kind: SignalKind,
  tier: Tier,
  periodsOfStock: number | null,
  facilityId = 'F01',
): Signal => ({
  facilityId,
  commodityId: 'C01',
  kind,
  tier,
  periodsOfStock,
  raisedPeriod: 4,
})

describe('facilityCells label fallback', () => {
  it('uses the label when present and the id otherwise', () => {
    const dataset = makeDataset([{ id: 'F01', label: 'Alpha' }, { id: 'F02' }])
    const cells = facilityCells(dataset, [])
    expect(cells.map((c) => c.label)).toEqual(['Alpha', 'F02'])
    expect(cells[0].ariaLabel).toBe('Facility Alpha, no signals')
  })
})

describe('queueCards', () => {
  it('maps every kind to its label', () => {
    const kinds: ReadonlyArray<readonly [SignalKind, string]> = [
      ['stockout', 'Stockout'],
      ['stockoutRisk', 'Stockout risk'],
      ['silent', 'Silent facility'],
      ['consumptionShift', 'Consumption shift'],
      ['dataQuality', 'Data quality'],
    ]
    for (const [kind, label] of kinds) {
      const [card] = queueCards([makeSignal(kind, 'action', 1)])
      expect(card.kindLabel).toBe(label)
    }
  })

  it('maps tiers to labels', () => {
    const cards = queueCards([
      makeSignal('stockout', 'action', 0),
      makeSignal('silent', 'advisory', null),
    ])
    expect(cards.map((c) => c.tierLabel)).toEqual(['ACTION', 'ADVISORY'])
  })

  it('formats stock text', () => {
    const cards = queueCards([
      makeSignal('stockoutRisk', 'action', 3),
      makeSignal('silent', 'advisory', null),
    ])
    expect(cards[0].stockText).toBe('3.0 periods')
    expect(cards[1].stockText).toBe('n/a')
  })
})

describe('announcement and emptyMessage', () => {
  it('returns an empty string for zero', () => {
    expect(announcement(0, 5)).toBe('')
  })
  it('uses the singular for one', () => {
    expect(announcement(1, 42)).toBe('1 new signal at period 042')
  })
  it('uses the plural for several', () => {
    expect(announcement(3, 7)).toBe('3 new signals at period 007')
  })
  it('builds the empty message', () => {
    expect(emptyMessage(42)).toBe('All series normal. No signals at period 042.')
  })
})

describe('newSignalCount', () => {
  it('is 0 for a list against itself', () => {
    const list = [makeSignal('stockout', 'action', 0)]
    expect(newSignalCount(list, list)).toBe(0)
  })
})

describe('hexLabel', () => {
  it('describes no signals', () => {
    expect(hexLabel('F03', 0, 0)).toBe('Facility F03, no signals')
  })
  it('describes action and advisory counts', () => {
    expect(hexLabel('F03', 2, 1)).toBe(
      'Facility F03, 2 action signals, 1 advisory signal',
    )
  })
})

describe('selectedEscalation', () => {
  const stockout = makeSignal('stockout', 'action', 0)
  const history: ReadonlyArray<Observation> = [
    { period: 0, signals: [] },
    { period: 1, signals: [stockout] },
    { period: 2, signals: [stockout] },
  ]
  const view = escalationView(history, [], 2)

  it('builds a non-empty view from the fixed history', () => {
    expect(view.length).toBe(1)
  })

  it('returns null when the resolved selection is null', () => {
    expect(selectedEscalation(view, null)).toBeNull()
  })

  it('returns null when the resolved selection has a null signal', () => {
    expect(
      selectedEscalation(view, {
        facilityId: 'F01',
        commodityId: 'C01',
        signal: null,
      }),
    ).toBeNull()
  })

  it('returns the matching result when the selected signal is in the view', () => {
    const result = selectedEscalation(view, {
      facilityId: 'F01',
      commodityId: 'C01',
      signal: stockout,
    })
    expect(result).not.toBeNull()
    expect(result).toBe(view[0])
    expect(result).toEqual(escalate(history, [], 2)[0])
    expect(result?.facilityId).toBe('F01')
    expect(result?.kind).toBe('stockout')
  })
})
