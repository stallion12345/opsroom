import { useCallback, useMemo } from 'react'
import './App.css'
import { Announcer } from './opsroom/Announcer'
import { ComparisonStrip } from './opsroom/ComparisonStrip'
import { DetailPanel } from './opsroom/DetailPanel'
import { EvaluationPanel } from './opsroom/EvaluationPanel'
import { FacilityGrid } from './opsroom/FacilityGrid'
import { Header } from './opsroom/Header'
import { QuietSummary } from './opsroom/QuietSummary'
import { SignalQueue } from './opsroom/SignalQueue'
import { Ticker } from './opsroom/TelexTicker'
import {
  comparisonView,
  computeNaiveSweep,
  naiveConfigFor,
  parseNaiveThresholds,
} from './opsroom/comparison'
import type { NaiveSweep } from './opsroom/comparison'
import {
  DETAIL_EMPTY_TEXT,
  detailContent,
  facilitySelectedFlags,
  resolveSelection,
  selectionForCard,
  selectionForFacility,
  signalSelectedFlags,
  summaryCounts,
  summaryText,
} from './opsroom/detail'
import { evaluationPanelProps, parseEvaluation } from './opsroom/evaluation'
import { loadEvaluationRaw } from './opsroom/evaluationSource'
import { scenarios } from './opsroom/scenarios'
import {
  announcement,
  emptyMessage,
  escalationView,
  facilityCells,
  newSignalCount,
  queueCards,
  selectedEscalation,
} from './opsroom/selectors'
import { tickerLines } from './opsroom/ticker'
import { useSimulation } from './opsroom/useSimulation'

const evaluationRaw = loadEvaluationRaw()
const evaluationProps = evaluationPanelProps(parseEvaluation(evaluationRaw))
const naiveThresholds = parseNaiveThresholds(evaluationRaw)

function App() {
  const sim = useSimulation()

  const cells = useMemo(
    () => facilityCells(sim.dataset, sim.signals),
    [sim.dataset, sim.signals],
  )
  const cards = useMemo(() => queueCards(sim.signals), [sim.signals])
  const message = useMemo(
    () =>
      announcement(newSignalCount(sim.signals, sim.previousSignals), sim.period),
    [sim.signals, sim.previousSignals, sim.period],
  )
  const emptyText = emptyMessage(sim.period)
  const { dataset, signals, selection, state, period, select } = sim
  const { escalationHistory, ackList, acknowledge } = sim
  const resolved = useMemo(
    () => resolveSelection(selection, dataset, signals),
    [selection, dataset, signals],
  )
  const escView = useMemo(
    () => escalationView(escalationHistory, ackList, period),
    [escalationHistory, ackList, period],
  )
  const escalation = useMemo(
    () => selectedEscalation(escView, resolved),
    [escView, resolved],
  )
  const content = useMemo(
    () => detailContent(resolved, state, signals, period, escalation),
    [resolved, state, signals, period, escalation],
  )
  const cardFlags = useMemo(
    () => signalSelectedFlags(selection, signals),
    [selection, signals],
  )
  const hexFlags = useMemo(
    () => facilitySelectedFlags(selection, dataset),
    [selection, dataset],
  )
  const summary = useMemo(
    () => summaryText(summaryCounts(state, signals, period)),
    [state, signals, period],
  )
  const lines = useMemo(() => tickerLines(dataset, period), [dataset, period])
  const scenarioId = sim.scenario
  const naiveSweep = useMemo((): NaiveSweep | null => {
    if (naiveThresholds === null) return null
    const scenario = scenarios.find((s) => s.id === scenarioId)
    if (scenario === undefined) return null
    try {
      return computeNaiveSweep(
        dataset,
        naiveConfigFor(scenario.overrides, naiveThresholds),
      )
    } catch {
      return null
    }
  }, [dataset, scenarioId])
  const comparison = useMemo(
    () =>
      comparisonView(dataset, escalationHistory, naiveSweep, period, naiveThresholds),
    [dataset, escalationHistory, naiveSweep, period],
  )
  const onSelectCard = useCallback(
    (index: number) => {
      const next = selectionForCard(signals, index)
      if (next !== null) select(next)
    },
    [signals, select],
  )
  const onSelectHex = useCallback(
    (index: number) => {
      const next = selectionForFacility(dataset, index)
      if (next !== null) select(next)
    },
    [dataset, select],
  )

  return (
    <>
      <Header
        scenario={sim.scenario}
        seed={sim.seed}
        playing={sim.playing}
        speed={sim.speed}
        period={sim.period}
        periodCount={sim.periodCount}
        onScenario={sim.setScenario}
        onSeed={sim.setSeed}
        onPlay={sim.play}
        onPause={sim.pause}
        onStep={sim.step}
        onSpeed={sim.setSpeed}
        onScrub={sim.scrubTo}
      />
      <ComparisonStrip view={comparison} />
      <Announcer message={message} />
      <main className="panels">
        <section className="panel-signals" aria-labelledby="signals-heading">
          <h2 id="signals-heading">Signals</h2>
          <SignalQueue
            cards={cards}
            emptyText={emptyText}
            selected={cardFlags}
            onSelect={onSelectCard}
          />
        </section>
        <section className="panel-facilities" aria-labelledby="facilities-heading">
          <h2 id="facilities-heading">Facilities</h2>
          <FacilityGrid cells={cells} selected={hexFlags} onSelect={onSelectHex} />
        </section>
        <section className="panel-detail" aria-labelledby="detail-heading">
          <h2 id="detail-heading">Detail</h2>
          <DetailPanel
            content={content}
            emptyText={DETAIL_EMPTY_TEXT}
            onAcknowledge={acknowledge}
          />
        </section>
      </main>
      <QuietSummary text={summary} />
      <Ticker period={period} lines={lines} />
      <EvaluationPanel {...evaluationProps} />
    </>
  )
}

export default App
