// Evaluation script: tunes on Seeds 1-20, reports on Held_Out_Seeds 101-120 and
// writes docs/evaluation-results.md and src/synth/evaluation-results.json.
// Run with `npm run evaluate`. It is never run by `npm test`.
//
// If no Cyberstride candidate meets maxFalseActionRate on the tuning seeds, the
// candidate with the lowest tuning false action rate is used instead (tie-break:
// higher recall, then lower index). Both outputs then say it does not meet the
// limit. Selection only ever uses tuning seeds.
import { describe, it } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { defaultSynthConfig } from '../src/synth/config'
import { buildCandidateGrid, buildNaiveGrid, tune } from '../src/synth/tune'
import type { Candidate } from '../src/synth/tune'
import { report, formatReport, reportToJson } from '../src/synth/report'
import type { SelectionInfo } from '../src/synth/report'

// Appended to the report statement in both outputs. The held-out seeds were
// already evaluated once with the earlier forecast rule (v1 results kept in
// docs/evaluation-results-v1.md).
const DISCLOSURE =
  'Held-out seeds 101 to 120 were evaluated once before the Cyberstride forecast rule was changed (see docs/evaluation-results-v1.md), so this run is not an untouched held-out test.'

const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i)

const fmt = (v: number | null): string => (v === null ? 'n/a' : v.toFixed(4))

describe('evaluation script', () => {
  it(
    'tunes on seeds 1-20, reports on 101-120, writes the results',
    () => {
      const start = performance.now()
      const synth = defaultSynthConfig

      const tuningSeeds = [
        1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
      ]
      const heldOutSeeds = [
        101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114,
        115, 116, 117, 118, 119, 120,
      ]
      if (tuningSeeds.length !== range(1, 20).length) {
        throw new Error('tuningSeeds must be Seeds 1 to 20')
      }
      const overlap = tuningSeeds.filter((s) => heldOutSeeds.includes(s))
      if (overlap.length > 0) {
        throw new Error(
          `Tuning and held-out Seeds overlap: ${overlap.join(', ')}`,
        )
      }

      const candidates = buildCandidateGrid(synth.tuningCandidateCount)
      const naiveCandidates = buildNaiveGrid()
      const tuning = tune(candidates, naiveCandidates, tuningSeeds, synth)

      const lines = [
        'Cyberstride: idx | core | recall | falseAction | signals/period',
      ]
      tuning.perCandidate.forEach((e, i) => {
        lines.push(
          [
            i,
            JSON.stringify(e.candidate.core),
            fmt(e.cyberstride.recall),
            fmt(e.cyberstride.falseActionRate),
            fmt(e.cyberstride.signalsPerPeriodAll),
          ].join(' | '),
        )
      })
      lines.push(
        'Naive: idx | stock, consumption | recall | falseAction | signals/period',
      )
      tuning.perNaiveCandidate.forEach((e, i) => {
        lines.push(
          [
            i,
            `(${e.candidate.naiveStockLevel}, ${e.candidate.naiveConsumptionLimit})`,
            fmt(e.naive.recall),
            fmt(e.naive.falseActionRate),
            fmt(e.naive.signalsPerPeriodAll),
          ].join(' | '),
        )
      })
      console.log(lines.join('\n'))

      if (tuning.selectedNaive === null) {
        throw new Error(
          `No Naive_Candidate satisfied maxFalseActionRate (${synth.maxFalseActionRate}); no files written`,
        )
      }

      let chosen: Candidate
      let selection: SelectionInfo
      if (tuning.selected !== null) {
        const idx = tuning.perCandidate.findIndex(
          (e) => e.candidate === tuning.selected,
        )
        chosen = tuning.selected
        selection = {
          meetsMaxFalseActionRate: true,
          selectionRule: 'maxRecallWithinLimit',
          maxFalseActionRate: synth.maxFalseActionRate,
          tuningFalseActionRate:
            idx === -1 ? null : tuning.perCandidate[idx].cyberstride.falseActionRate,
        }
      } else {
        // Fallback: lowest tuning false action rate, then higher recall, then
        // lower index. Candidates with a null rate are skipped.
        let best = -1
        tuning.perCandidate.forEach((e, i) => {
          const rate = e.cyberstride.falseActionRate
          if (rate === null) return
          if (best === -1) {
            best = i
            return
          }
          const b = tuning.perCandidate[best].cyberstride
          const bRate = b.falseActionRate as number
          const recall = e.cyberstride.recall ?? -1
          const bRecall = b.recall ?? -1
          if (rate < bRate || (rate === bRate && recall > bRecall)) best = i
        })
        if (best === -1) {
          throw new Error(
            'No Cyberstride candidate had a defined false action rate; no files written',
          )
        }
        chosen = tuning.perCandidate[best].candidate
        selection = {
          meetsMaxFalseActionRate: false,
          selectionRule: 'lowestFalseActionRate',
          maxFalseActionRate: synth.maxFalseActionRate,
          tuningFalseActionRate: tuning.perCandidate[best].cyberstride.falseActionRate,
        }
        console.log(
          `No candidate met maxFalseActionRate ${synth.maxFalseActionRate}; using index ${best} (lowest tuning false action rate ${fmt(selection.tuningFalseActionRate)})`,
        )
      }

      const rep = report(chosen, tuning.selectedNaive, heldOutSeeds, synth)
      const r = { ...rep, statement: `${rep.statement} ${DISCLOSURE}` }

      const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
      const docs = resolve(root, 'docs')
      mkdirSync(docs, { recursive: true })
      writeFileSync(
        resolve(docs, 'evaluation-results.md'),
        formatReport(r, tuningSeeds, selection),
        'utf8',
      )
      writeFileSync(
        resolve(root, 'src', 'synth', 'evaluation-results.json'),
        reportToJson(r, tuningSeeds, selection),
        'utf8',
      )

      console.log(
        `Elapsed: ${((performance.now() - start) / 1000).toFixed(1)} s`,
      )
    },
    0,
  )
})
