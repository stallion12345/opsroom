export type QuietSummaryProps = {
  readonly text: string
}

export function QuietSummary({ text }: QuietSummaryProps) {
  return (
    <section className="quiet-summary" aria-label="Quiet summary">
      <p>{text}</p>
    </section>
  )
}
