import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FALSE_ACTION_LABEL, NAIVE_UNAVAILABLE_TEXT } from './comparison'
import type { ComparisonView } from './comparison'
import { ComparisonStrip } from './ComparisonStrip'

const render = (view: ComparisonView): string =>
  renderToStaticMarkup(createElement(ComparisonStrip, { view }))

const availableView: ComparisonView = {
  naiveAvailable: true,
  thresholds: { naiveStockLevel: 30, naiveConsumptionLimit: 60 },
  rows: [
    {
      label: {
        kind: 'delayedResupply',
        facilityId: 'f-01',
        commodityId: 'c-01',
        firstAffectedPeriod: 10,
        lastAffectedPeriod: 20,
        stockoutPeriod: 18,
      },
      opsroomFirstActionPeriod: 12,
      naiveFirstActionPeriod: 17,
    },
    {
      label: {
        kind: 'demandSurge',
        facilityId: 'f-02',
        commodityId: 'c-02',
        firstAffectedPeriod: 25,
        lastAffectedPeriod: 30,
      },
      opsroomFirstActionPeriod: null,
      naiveFirstActionPeriod: null,
    },
  ],
  opsroomFalseActionCount: 2,
  naiveFalseActionCount: 7,
  currentPeriod: 15,
  opsroomActionCountNow: 3,
  naiveFlagCountNow: 4,
}

const unavailableView: ComparisonView = {
  naiveAvailable: false,
  thresholds: null,
  rows: [
    {
      label: {
        kind: 'silentFacility',
        facilityId: 'f-03',
        commodityId: 'c-01',
        firstAffectedPeriod: 5,
        lastAffectedPeriod: 9,
      },
      opsroomFirstActionPeriod: 6,
      naiveFirstActionPeriod: 'unavailable',
    },
  ],
  opsroomFalseActionCount: 0,
  naiveFalseActionCount: null,
  currentPeriod: 8,
  opsroomActionCountNow: 1,
  naiveFlagCountNow: null,
}

const emptyView: ComparisonView = {
  naiveAvailable: true,
  thresholds: { naiveStockLevel: 30, naiveConsumptionLimit: 60 },
  rows: [],
  opsroomFalseActionCount: 0,
  naiveFalseActionCount: 0,
  currentPeriod: 0,
  opsroomActionCountNow: 0,
  naiveFlagCountNow: 0,
}

const bannedWords = [/false alarm/i, /\bbetter\b/i, /\bworse\b/i, /\bwins?\b/i]

describe('ComparisonStrip false-action label wording', () => {
  it.each([
    ['naive available', availableView],
    ['naive unavailable', unavailableView],
    ['no fault rows', emptyView],
  ])('uses FALSE_ACTION_LABEL and no comparative wording (%s)', (_name, view) => {
    const html = render(view)
    expect(html).toContain(FALSE_ACTION_LABEL)
    for (const banned of bannedWords) {
      expect(html).not.toMatch(banned)
    }
  })
})

const unavailableMultiRowView: ComparisonView = {
  ...unavailableView,
  rows: [
    ...unavailableView.rows,
    {
      label: {
        kind: 'delayedResupply',
        facilityId: 'f-04',
        commodityId: 'c-02',
        firstAffectedPeriod: 2,
        lastAffectedPeriod: 7,
        stockoutPeriod: 6,
      },
      opsroomFirstActionPeriod: null,
      naiveFirstActionPeriod: 'unavailable',
    },
  ],
}

const lastCellOfEachRow = (html: string): string[] =>
  Array.from(html.matchAll(/<td>([^<]*)<\/td><\/tr>/g), (m) => m[1] ?? '')

describe('ComparisonStrip unavailable-naive rendering', () => {
  it('shows NAIVE_UNAVAILABLE_TEXT in the status line and false-action line', () => {
    const html = render(unavailableMultiRowView)
    expect(html).toContain(`Naive flags now: ${NAIVE_UNAVAILABLE_TEXT}`)
    expect(html).toContain(`Naive ${NAIVE_UNAVAILABLE_TEXT}`)
  })

  it('shows the unavailable text, not a period, in every row naive first-action cell', () => {
    const html = render(unavailableMultiRowView)
    const cells = lastCellOfEachRow(html)
    expect(cells).toHaveLength(unavailableMultiRowView.rows.length)
    for (const cell of cells) {
      expect(cell).toBe(NAIVE_UNAVAILABLE_TEXT)
    }
  })

  it('shows no naive false-action number', () => {
    const html = render(unavailableMultiRowView)
    expect(html).not.toMatch(/Naive \d/)
    expect(html).not.toMatch(/Naive flags now: \d/)
    expect(html).not.toContain('stock below')
  })

  it('shows naive numbers when the naive side is available (contrast)', () => {
    const html = render(availableView)
    expect(html).not.toContain(NAIVE_UNAVAILABLE_TEXT)
    expect(html).toMatch(/Naive 7/)
    expect(html).toContain('Naive flags now: 4')
  })
})

const emptyUnavailableView: ComparisonView = {
  ...emptyView,
  naiveAvailable: false,
  thresholds: null,
  naiveFalseActionCount: null,
  naiveFlagCountNow: null,
}

describe('ComparisonStrip empty fault-label list', () => {
  it('renders without throwing when rows is empty', () => {
    expect(() => render(emptyView)).not.toThrow()
    expect(render(emptyView).length).toBeGreaterThan(0)
  })

  it('shows the empty-scenario message and no table or data rows', () => {
    const html = render(emptyView)
    expect(html).toContain('No injected faults in this scenario.')
    expect(html).not.toContain('<table')
    expect(html).not.toContain('<tr')
    expect(html).not.toContain('<td')
  })

  it('still shows the status line and running false-action counts', () => {
    const html = render(emptyView)
    expect(html).toContain('Period 000')
    expect(html).toContain('Opsroom action signals now: 0')
    expect(html).toContain('Naive flags now: 0')
    expect(html).toContain(`${FALSE_ACTION_LABEL}: Opsroom 0, Naive 0`)
  })

  it('renders an empty-rows view with naive unavailable', () => {
    const html = render(emptyUnavailableView)
    expect(html).toContain('No injected faults in this scenario.')
    expect(html).not.toContain('<table')
    expect(html).toContain(`Naive flags now: ${NAIVE_UNAVAILABLE_TEXT}`)
    expect(html).toContain(
      `${FALSE_ACTION_LABEL}: Opsroom 0, Naive ${NAIVE_UNAVAILABLE_TEXT}`,
    )
  })
})
