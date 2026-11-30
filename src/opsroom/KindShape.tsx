import type { SignalKind } from '../core/types'

export type KindShapeProps = { kind: SignalKind }

const renderShape = (kind: SignalKind) => {
  switch (kind) {
    case 'stockout':
      return <rect x="3" y="3" width="14" height="14" fill="currentColor" />
    case 'stockoutRisk':
      return <polygon points="10,3 18,17 2,17" fill="currentColor" />
    case 'silent':
      return (
        <circle
          cx="10"
          cy="10"
          r="6.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        />
      )
    case 'consumptionShift':
      return <polygon points="10,2 18,10 10,18 2,10" fill="currentColor" />
    case 'dataQuality':
      return (
        <path
          d="M4 4 L16 16 M16 4 L4 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="butt"
        />
      )
  }
}

export const KindShape = ({ kind }: KindShapeProps) => (
  <svg
    width="20"
    height="20"
    viewBox="0 0 20 20"
    aria-hidden="true"
    focusable="false"
  >
    {renderShape(kind)}
  </svg>
)
