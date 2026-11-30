import type { QueueCard } from './selectors'
import { KindShape } from './KindShape'
import { pad3 } from './simulation'

export type SignalQueueProps = {
  cards: ReadonlyArray<QueueCard>
  emptyText: string
  selected: ReadonlyArray<boolean>
  onSelect: (index: number) => void
}

export const SignalQueue = ({ cards, emptyText, selected, onSelect }: SignalQueueProps) => {
  if (cards.length === 0) {
    return <p className="queue-empty">{emptyText}</p>
  }
  return (
    <ol className="signal-queue">
      {cards.map((card, index) => {
        const s = card.signal
        const tierClass = card.tierLabel === 'ACTION' ? 'card-action' : 'card-advisory'
        const isSelected = selected[index] ?? false
        return (
          <li
            key={`${s.facilityId}|${s.commodityId}|${s.kind}|${index}`}
            className={`card ${tierClass}${isSelected ? ' card-selected' : ''}`}
          >
            <button
              type="button"
              className="card-button"
              aria-pressed={isSelected}
              onClick={() => onSelect(index)}
            >
              <span className="card-head">
                <KindShape kind={s.kind} />
                <span className="card-kind">{card.kindLabel}</span>
                <span className="card-tier">{card.tierLabel}</span>
              </span>
              <span className="card-facts">
                <span className="card-fact">
                  <span className="card-fact-label">Facility</span>
                  <span className="card-fact-value">{s.facilityId}</span>
                </span>
                <span className="card-fact">
                  <span className="card-fact-label">Commodity</span>
                  <span className="card-fact-value">{s.commodityId}</span>
                </span>
                <span className="card-fact">
                  <span className="card-fact-label">Stock cover</span>
                  <span className="card-fact-value">{card.stockText}</span>
                </span>
                <span className="card-fact">
                  <span className="card-fact-label">Raised</span>
                  <span className="card-fact-value">P{pad3(s.raisedPeriod)}</span>
                </span>
              </span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}
