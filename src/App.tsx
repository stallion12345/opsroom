import { useCallback, useMemo } from 'react'
import './App.css'
import { Announcer } from './opsroom/Announcer'
import { DetailPanel } from './opsroom/DetailPanel'
import { EvaluationPanel } from './opsroom/EvaluationPanel'
import { FacilityGrid } from './opsroom/FacilityGrid'
import { Header } from './opsroom/Header'
import { QuietSummary } from './opsroom/QuietSummary'
import { SignalQueue } from './opsroom/SignalQueue'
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
import {
  announcement,
  emptyMessage,
  facilityCells,
  newSignalCount,
  queueCards,
} from './opsroom/selectors'
import { useSimulation } from './opsroom/useSimulation'

const evaluationProps = evaluationPanelProps(parseEvaluation(loadEvaluationRaw()))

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
  const resolved = useMemo(
    () => resolveSelection(selection, dataset, signals),
    [selection, dataset, signals],
  )
  const content = useMemo(
    () => detailContent(resolved, state, signals, period),
    [resolved, state, signals, period],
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
          <DetailPanel content={content} emptyText={DETAIL_EMPTY_TEXT} />
        </section>
      </main>
      <QuietSummary text={summary} />
      <EvaluationPanel {...evaluationProps} />
    </>
  )
}

export default App
