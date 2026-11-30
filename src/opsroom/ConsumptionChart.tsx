import { CONSUMPTION_VIEW, STOCK_VIEW } from './chart'
import type { ChartModel, Pt } from './chart'

export type ConsumptionChartProps = {
  readonly model: ChartModel
  readonly alt: string
}

const toPoints = (pts: ReadonlyArray<Pt>): string => pts.map((p) => `${p.x},${p.y}`).join(' ')

const DIAMOND = 5

const diamond = (x: number, y: number): string =>
  `${x},${y - DIAMOND} ${x + DIAMOND},${y} ${x},${y + DIAMOND} ${x - DIAMOND},${y}`

const viewBox = (v: { readonly width: number; readonly height: number }): string =>
  `0 0 ${v.width} ${v.height}`

export function ConsumptionChart({ model, alt }: ConsumptionChartProps) {
  const hasPoints = model.consumption.length > 0
  return (
    <div className="chart-wrap">
      <div className="chart" role="img" aria-label={alt}>
        <svg
          viewBox={viewBox(CONSUMPTION_VIEW)}
          width="100%"
          aria-hidden="true"
          focusable="false"
        >
          {hasPoints && (
            <>
              <line
                className="chart-axis"
                x1={CONSUMPTION_VIEW.pad}
                x2={CONSUMPTION_VIEW.width - CONSUMPTION_VIEW.pad}
                y1={CONSUMPTION_VIEW.height - CONSUMPTION_VIEW.pad}
                y2={CONSUMPTION_VIEW.height - CONSUMPTION_VIEW.pad}
              />
              {model.bandPolygon.length > 0 && (
                <polygon className="chart-band" points={toPoints(model.bandPolygon)} />
              )}
              {model.upperEdge.length > 0 && (
                <polyline className="chart-band-edge" fill="none" points={toPoints(model.upperEdge)} />
              )}
              {model.lowerEdge.length > 0 && (
                <polyline className="chart-band-edge" fill="none" points={toPoints(model.lowerEdge)} />
              )}
              <polyline
                className="chart-consumption"
                fill="none"
                points={toPoints(model.consumption)}
              />
              {model.markers.map((m) =>
                m.kind === 'spike' ? (
                  <circle
                    key={`spike-${m.period}`}
                    className="chart-spike"
                    cx={m.x}
                    cy={m.y}
                    r={4}
                    fill="none"
                  />
                ) : (
                  <polygon
                    key={`shift-${m.period}`}
                    className="chart-shift"
                    points={diamond(m.x, m.y)}
                  />
                ),
              )}
            </>
          )}
        </svg>
        <svg viewBox={viewBox(STOCK_VIEW)} width="100%" aria-hidden="true" focusable="false">
          {hasPoints && (
            <>
              <line
                className="chart-axis"
                x1={STOCK_VIEW.pad}
                x2={STOCK_VIEW.width - STOCK_VIEW.pad}
                y1={STOCK_VIEW.height - STOCK_VIEW.pad}
                y2={STOCK_VIEW.height - STOCK_VIEW.pad}
              />
              <polyline className="chart-stock" fill="none" points={toPoints(model.stock)} />
            </>
          )}
        </svg>
      </div>
      <ul className="chart-legend">
        <li>
          <svg viewBox="0 0 24 12" width="24" height="12" aria-hidden="true" focusable="false">
            <line className="chart-consumption" x1="1" x2="23" y1="6" y2="6" />
          </svg>
          <span>Consumption</span>
        </li>
        <li>
          <svg viewBox="0 0 24 12" width="24" height="12" aria-hidden="true" focusable="false">
            <line className="chart-band-edge" x1="1" x2="23" y1="6" y2="6" />
          </svg>
          <span>Control band</span>
        </li>
        <li>
          <svg viewBox="0 0 24 12" width="24" height="12" aria-hidden="true" focusable="false">
            <line className="chart-stock" x1="1" x2="23" y1="6" y2="6" />
          </svg>
          <span>Stock on hand</span>
        </li>
        <li>
          <svg viewBox="0 0 24 12" width="24" height="12" aria-hidden="true" focusable="false">
            <circle className="chart-spike" cx="12" cy="6" r="4" fill="none" />
          </svg>
          <span>Spike, watched</span>
        </li>
        <li>
          <svg viewBox="0 0 24 12" width="24" height="12" aria-hidden="true" focusable="false">
            <polygon className="chart-shift" points={diamond(12, 6)} />
          </svg>
          <span>Shift confirmed</span>
        </li>
      </ul>
    </div>
  )
}
