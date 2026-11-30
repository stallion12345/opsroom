import type { FacilityCell } from './selectors'

export type FacilityGridProps = {
  cells: ReadonlyArray<FacilityCell>
  selected: ReadonlyArray<boolean>
  onSelect: (index: number) => void
}

const hexClass = (cell: FacilityCell, isSelected: boolean): string => {
  const base =
    cell.actionCount > 0
      ? 'hex hex-action'
      : cell.advisoryCount > 0
        ? 'hex hex-advisory'
        : 'hex hex-calm'
  return isSelected ? `${base} hex-selected` : base
}

export const FacilityGrid = ({ cells, selected, onSelect }: FacilityGridProps) => (
  <ul className="hex-grid">
    {cells.map((cell, index) => {
      const isSelected = selected[index] ?? false
      return (
        <li key={cell.id}>
          <button
            type="button"
            className={hexClass(cell, isSelected)}
            aria-label={cell.ariaLabel}
            aria-pressed={isSelected}
            onClick={() => onSelect(index)}
          >
            <span className="hex-shape">
              <span className="hex-label" aria-hidden="true">
                {cell.label}
              </span>
              {cell.actionCount > 0 ? (
                <span className="hex-badge" aria-hidden="true">
                  {cell.actionCount}
                </span>
              ) : null}
            </span>
          </button>
        </li>
      )
    })}
  </ul>
)
