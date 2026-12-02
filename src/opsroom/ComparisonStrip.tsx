import { FALSE_ACTION_LABEL, NAIVE_UNAVAILABLE_TEXT } from './comparison'
import type { ComparisonView } from './comparison'
import { pad3 } from './simulation'

export type ComparisonStripProps = {
  readonly view: ComparisonView
}

const NONE_YET = 'none yet'
const NOT_APPLICABLE = 'n/a'
const UNAVAILABLE = 'unavailable'

const kindLabels: Readonly<Record<string, string>> = {
  demandSurge: 'Demand surge',
  delayedResupply: 'Delayed resupply',
  silentFacility: 'Silent facility',
  oneOffSpike: 'One-off spike',
}

const kindLabel = (kind: string): string => kindLabels[kind] ?? kind

const periodCell = (p: number | null): string => (p === null ? NONE_YET : pad3(p))

const naiveCell = (p: number | null | 'unavailable'): string =>
  p === 'unavailable' ? UNAVAILABLE : periodCell(p)

export const ComparisonStrip = ({ view }: ComparisonStripProps) => {
  const naiveNow =
    view.naiveFlagCountNow === null || view.thresholds === null
      ? NAIVE_UNAVAILABLE_TEXT
      : `${String(view.naiveFlagCountNow)} (stock below ${String(view.thresholds.naiveStockLevel)} or consumption above ${String(view.thresholds.naiveConsumptionLimit)})`
  const naiveFalse =
    view.naiveFalseActionCount === null
      ? NAIVE_UNAVAILABLE_TEXT
      : String(view.naiveFalseActionCount)

  return (
    <section className="comparison-strip" aria-labelledby="comparison-heading">
      <h2 id="comparison-heading">
        Observed alerts: Opsroom and naive threshold dashboard
      </h2>
      <p className="comparison-status">
        <span className="comparison-period">
          {`Period ${pad3(view.currentPeriod)}`}
        </span>
        {'. '}
        <span className="comparison-opsroom-now">
          {`Opsroom action signals now: ${String(view.opsroomActionCountNow)}`}
        </span>
        {'. '}
        <span className="comparison-naive-now">
          {`Naive flags now: ${naiveNow}`}
        </span>
        {'.'}
      </p>
      <p className="comparison-units">
        Opsroom counts action signals. The naive dashboard counts flagged series.
      </p>
      {view.rows.length === 0 ? (
        <p className="comparison-empty">No injected faults in this scenario.</p>
      ) : (
        <>
          <table className="comparison-table">
            <caption>Injected faults and the first period each tool acted</caption>
            <thead>
              <tr>
                <th scope="col">Fault</th>
                <th scope="col">Facility</th>
                <th scope="col">Commodity</th>
                <th scope="col">Fault starts</th>
                <th scope="col">Stockout period</th>
                <th scope="col">Opsroom first action</th>
                <th scope="col">Naive first flag</th>
              </tr>
            </thead>
            <tbody>
              {view.rows.map((row) => (
                <tr
                  key={`${row.label.kind}|${row.label.facilityId}|${row.label.commodityId}|${String(row.label.firstAffectedPeriod)}`}
                >
                  <th scope="row">{kindLabel(row.label.kind)}</th>
                  <td>{row.label.facilityId}</td>
                  <td>{row.label.commodityId}</td>
                  <td>{pad3(row.label.firstAffectedPeriod)}</td>
                  <td>
                    {row.label.stockoutPeriod === undefined
                      ? NOT_APPLICABLE
                      : pad3(row.label.stockoutPeriod)}
                  </td>
                  <td>{periodCell(row.opsroomFirstActionPeriod)}</td>
                  <td>
                    {row.naiveFirstActionPeriod === 'unavailable'
                      ? NAIVE_UNAVAILABLE_TEXT
                      : naiveCell(row.naiveFirstActionPeriod)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="comparison-note">
            First action counts from period 0, so it may be before the fault
            starts.
          </p>
        </>
      )}
      <p className="comparison-false-actions">
        {`${FALSE_ACTION_LABEL}: Opsroom ${String(view.opsroomFalseActionCount)}, Naive ${naiveFalse}`}
      </p>
    </section>
  )
}
