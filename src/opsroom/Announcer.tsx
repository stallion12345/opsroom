export type AnnouncerProps = { message: string }

export const Announcer = ({ message }: AnnouncerProps) => (
  <div className="visually-hidden" aria-live="polite" role="status">
    {message}
  </div>
)
