import { ConsumptionChart } from './ConsumptionChart'
import type { DetailContent } from './detail'

export type DetailPanelProps = {
  readonly content: DetailContent | null
  readonly emptyText: string
  readonly onAcknowledge: (signalKey: string) => void
}

export function DetailPanel({ content, emptyText, onAcknowledge }: DetailPanelProps) {
  if (content === null) {
    return <p className="detail-empty">{emptyText}</p>
  }
  const escalation = content.escalation
  const key = content.signalKey
  return (
    <div className="detail">
      <h3 className="detail-title">{content.title}</h3>
      {content.noActiveSignalText !== null && (
        <p className="detail-no-signal">{content.noActiveSignalText}</p>
      )}
      <ConsumptionChart model={content.model} alt={content.alt} />
      <p className="detail-alt">{content.alt}</p>
      <h4>Why you are seeing this</h4>
      <ul className="detail-why">
        {content.why.map((line, i) => (
          <li key={`${i}-${line.text}`} className={line.quiet ? 'why-quiet' : undefined}>
            {line.text}
          </li>
        ))}
      </ul>
      {escalation !== null && key !== null && (
        <section className="detail-escalation">
          <h4>Escalation</h4>
          <p className="detail-state">State: {escalation.stateLabel}</p>
          <p className="detail-level">Level: {escalation.levelLabel}</p>
          {escalation.overdueLabel !== null && (
            <p>
              <span className="detail-overdue">{escalation.overdueLabel}</span>
            </p>
          )}
          <button
            type="button"
            className="ack-button"
            disabled={!escalation.canAcknowledge}
            onClick={() => onAcknowledge(key)}
          >
            {escalation.canAcknowledge ? 'Acknowledge' : escalation.stateLabel}
          </button>
        </section>
      )}
      <h4>Stock facts</h4>
      <dl className="detail-facts">
        {content.facts.map((fact, i) => (
          <div key={`${i}-${fact.label}`} className="detail-fact">
            <dt>{fact.label}</dt>
            <dd>{fact.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
