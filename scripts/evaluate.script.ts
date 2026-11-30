// Evaluation script: tunes on Seeds 1-20, reports on Held_Out_Seeds 101-120 and
// writes docs/evaluation-results.md and src/synth/evaluation-results.json.
// Run with `npm run evaluate`. It is never run by `npm test`.
import { describe, it } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { defaultSynthConfig } from '../src/synth/config'
import { buildCandidateGrid, tune } from '../src/synth/tune'
import { report, formatReport, reportToJson } from '../src/synth/report'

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
      const tuning = tune(candidates, tuningSeeds, synth)

      const lines = [
        'idx | core | naive (stock, consumption) | CS recall | CS falseAction | CS sig/period | naive recall | naive falseAction',
      ]
      tuning.perCandidate.forEach((e, i) => {
        lines.push(
          [
            i,
            JSON.stringify(e.candidate.core),
            `(${e.candidate.naiveStockLevel}, ${e.candidate.naiveConsumptionLimit})`,
            fmt(e.cyberstride.recall),
            fmt(e.cyberstride.falseActionRate),
            fmt(e.cyberstride.signalsPerPeriodAll),
            fmt(e.naive.recall),
            fmt(e.naive.falseActionRate),
          ].join(' | '),
        )
      })
      console.log(lines.join('\n'))

      if (tuning.selected === null) {
        throw new Error(
          `No candidate satisfied maxFalseActionRate (${synth.maxFalseActionRate}); no files written`,
        )
      }

      const r = report(tuning.selected, heldOutSeeds, synth)

      const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
      const docs = resolve(root, 'docs')
      mkdirSync(docs, { recursive: true })
      writeFileSync(
        resolve(docs, 'evaluation-results.md'),
        formatReport(r, tuningSeeds),
        'utf8',
      )
      writeFileSync(
        resolve(root, 'src', 'synth', 'evaluation-results.json'),
        reportToJson(r, tuningSeeds),
        'utf8',
      )

      console.log(
        `Elapsed: ${((performance.now() - start) / 1000).toFixed(1)} s`,
      )
    },
    0,
  )
})
