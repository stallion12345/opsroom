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
        <div className="eval-cards">
          <article className="eval-card eval-card-opsroom">
            <h3 className="eval-card-title">Opsroom (Cyberstride view)</h3>
            <table>
              <caption>Held-out seeds, stored results</caption>
              <thead>
                <tr>
                  <th scope="col">Metric</th>
                  <th scope="col">Value</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.label}>
                    <th scope="row">{row.label}</th>
                    <td>{row.opsroom}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </article>
          <article className="eval-card eval-card-naive">
            <h3 className="eval-card-title">Naive threshold dashboard</h3>
            <table>
              <caption>Held-out seeds, stored results</caption>
              <thead>
                <tr>
                  <th scope="col">Metric</th>
                  <th scope="col">Value</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.label}>
                    <th scope="row">{row.label}</th>
                    <td>{row.naive}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </article>
        </div>
        <p className="evaluation-seeds">{seedsText}</p>
        <p className="evaluation-statement">{statement}</p>
      </>
    )}
  </section>
)
