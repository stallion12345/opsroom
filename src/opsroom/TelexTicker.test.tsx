import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TICKER_EMPTY_TEXT, TICKER_LEGEND, tickerLabel } from './ticker'
import { Ticker } from './TelexTicker'

const render = (period: number, lines: ReadonlyArray<string>): string =>
  renderToStaticMarkup(createElement(Ticker, { period, lines }))

const countOf = (haystack: string, needle: string): number =>
  haystack.split(needle).length - 1

const lines: ReadonlyArray<string> = [
  'F01 C1 P042 S0120 C018 R000',
  'F01 C2 P042 S0090 C011 R050',
  'F07 C2 P042 S0120 C018 R000',
]

describe('Ticker', () => {
  it('shows the label with the zero-padded period', () => {
    const html = render(42, lines)
    expect(html).toContain(tickerLabel(42))
    expect(html).toContain('042')
  })

  it('pads a one-digit period to three digits', () => {
    expect(render(5, lines)).toContain(tickerLabel(5))
    expect(render(5, lines)).toContain('005')
  })

  it('shows the legend', () => {
    expect(render(42, lines)).toContain(TICKER_LEGEND)
  })

  it('shows the empty-period message and no scroll region when there are no lines', () => {
    const html = render(42, [])
    expect(html).toContain(TICKER_EMPTY_TEXT)
    expect(html).not.toContain('ticker-scroll')
    expect(html).not.toContain('tabindex')
  })

  it('does not show the empty message when lines are present', () => {
    expect(render(42, lines)).not.toContain(TICKER_EMPTY_TEXT)
  })

  it('renders each line exactly once, verbatim', () => {
    const html = render(42, lines)
    for (const line of lines) {
      expect(countOf(html, line)).toBe(1)
    }
  })

  it('makes the scroll region focusable with an accessible label', () => {
    const html = render(42, lines)
    expect(html).toContain('tabindex="0"')
    expect(html).toMatch(/aria-label="[^"]+"/)
  })

  it('renders no aria-live attribute', () => {
    expect(render(42, lines)).not.toContain('aria-live')
    expect(render(42, [])).not.toContain('aria-live')
  })
})
