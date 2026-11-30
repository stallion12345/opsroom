import type { EvaluationRow } from './evaluation'

export type EvaluationPanelProps = {
  readonly rows: ReadonlyArray<EvaluationRow>
  readonly seedsText: string
  readonly statement: string
  readonly missingText: string | null
}

export const EvaluationPanel = ({
  rows,
  seedsText,
  statement,
  missingText,
}: EvaluationPanelProps) => (
  <section className="evaluation" aria-labelledby="evaluation-heading">
    <h2 id="evaluation-heading">Evaluation: naive dashboard vs Opsroom</h2>
    {missingText !== null ? (
      <>
        <p className="evaluation-missing">{missingText}</p>
        <p>{seedsText}</p>
        <p>{statement}</p>
      </>
    ) : (
      <>
        <table className="evaluation-table">
          <caption>Held-out seeds, stored results</caption>
          <thead>
            <tr>
              <th scope="col">Metric</th>
              <th scope="col">Naive dashboard</th>
              <th scope="col">Opsroom</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label}>
                <th scope="row">{row.label}</th>
                <td>{row.naive}</td>
                <td>{row.opsroom}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="evaluation-seeds">{seedsText}</p>
        <p className="evaluation-statement">{statement}</p>
      </>
    )}
  </section>
)
