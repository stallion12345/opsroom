import { scenarios, seeds } from './scenarios'
import type { ScenarioId } from './scenarios'
import { pad3 } from './simulation'
import type { Speed } from './useSimulation'

export type HeaderProps = {
  scenario: ScenarioId
  seed: number
  playing: boolean
  speed: Speed
  period: number
  periodCount: number
  onScenario(id: ScenarioId): void
  onSeed(n: number): void
  onPlay(): void
  onPause(): void
  onStep(): void
  onSpeed(s: Speed): void
  onScrub(p: number): void
}

const speeds: ReadonlyArray<Speed> = [1, 2, 4]

export const SYNTHETIC_LABEL = 'Synthetic data. Not clinical advice.'

export const Header = (props: HeaderProps) => {
  const {
    scenario,
    seed,
    playing,
    speed,
    period,
    periodCount,
    onScenario,
    onSeed,
    onPlay,
    onPause,
    onStep,
    onSpeed,
    onScrub,
  } = props
  const last = periodCount - 1
  const atEnd = period >= last
  const periodText = `Period ${pad3(period)} / ${pad3(periodCount)}`

  return (
    <header className="header">
      <div className="header-title">
        <h1>OPSROOM</h1>
        <span>LGA demo</span>
        <span className="inspired-label">Inspired by Project Cybersyn</span>
        <strong className="synthetic-label">{SYNTHETIC_LABEL}</strong>
      </div>
      <div className="header-controls">
        <label>
          Scenario
          <select
            className="hw"
            value={scenario}
            onChange={(e) => {
              const found = scenarios.find((s) => s.id === e.target.value)
              if (found !== undefined) onScenario(found.id)
            }}
          >
            {scenarios.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Seed
          <select
            className="hw"
            value={seed}
            onChange={(e) => {
              onSeed(Number(e.target.value))
            }}
          >
            {seeds.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="toggle"
          aria-pressed={playing}
          disabled={atEnd && !playing}
          onClick={playing ? onPause : onPlay}
        >
          <span className="toggle-track" aria-hidden="true">
            <span className="toggle-knob" />
          </span>
          <span className="toggle-text">{playing ? 'Pause' : 'Play'}</span>
        </button>
        <button type="button" className="hw" disabled={atEnd} onClick={onStep}>
          Step
        </button>
        <label>
          Speed
          <select
            className="hw"
            value={speed}
            onChange={(e) => {
              const n = Number(e.target.value)
              const found = speeds.find((s) => s === n)
              if (found !== undefined) onSpeed(found)
            }}
          >
            {speeds.map((s) => (
              <option key={s} value={s}>
                {`${String(s)}x`}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="header-scrub">
        <span className="period-text">{periodText}</span>
        <input
          type="range"
          min={0}
          max={last}
          step={1}
          value={period}
          aria-label="Period scrubber"
          aria-valuetext={periodText}
          onChange={(e) => {
            onScrub(Number(e.target.value))
          }}
        />
      </div>
    </header>
  )
}
