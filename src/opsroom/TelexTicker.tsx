import { TICKER_EMPTY_TEXT, TICKER_LEGEND, tickerLabel } from './ticker'

export type TickerProps = {
  readonly period: number
  readonly lines: ReadonlyArray<string>
}

export function Ticker({ period, lines }: TickerProps) {
  return (
    <section className="ticker" aria-labelledby="ticker-label">
      <p className="ticker-label" id="ticker-label">
        {tickerLabel(period)}
      </p>
      <p className="ticker-legend">{TICKER_LEGEND}</p>
      {lines.length === 0 ? (
        <p className="ticker-empty">{TICKER_EMPTY_TEXT}</p>
      ) : (
        <div
          className="ticker-scroll"
          tabIndex={0}
          role="group"
          aria-label="Report lines, scrollable"
        >
          <pre className="ticker-lines">{lines.join('\n')}</pre>
        </div>
      )}
    </section>
  )
}
