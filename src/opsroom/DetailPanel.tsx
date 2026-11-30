import { ConsumptionChart } from './ConsumptionChart'
import type { DetailContent } from './detail'

export type DetailPanelProps = {
  readonly content: DetailContent | null
  readonly emptyText: string
}

export function DetailPanel({ content, emptyText }: DetailPanelProps) {
  if (content === null) {
    return <p className="detail-empty">{emptyText}</p>
  }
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
