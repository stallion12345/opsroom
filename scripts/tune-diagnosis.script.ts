// Diagnosis script: tunes on Tuning_Seeds 1-20 and prints the Tuning_Table.
// It evaluates no Held_Out_Seed and writes no file.
// Run with `npx vitest run --config vitest.scripts.config.ts scripts/tune-diagnosis.script.ts`.
// It is never run by `npm test`.
import { describe, it } from 'vitest'
import { defaultSynthConfig } from '../src/synth/config'
import { buildCandidateGrid, buildNaiveGrid, tune } from '../src/synth/tune'
import { formatTuningTable } from '../src/synth/table'

const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i)

describe('tuning diagnosis script', () => {
  it(
    'tunes on seeds 1-20 and prints the tuning table',
    () => {
      const start = performance.now()
      const synth = defaultSynthConfig

      const tuningSeeds = [
        1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
      ]
      const expected = range(1, 20)
      if (
        tuningSeeds.length !== expected.length ||
        tuningSeeds.some((s, i) => s !== expected[i])
      ) {
        throw new Error('tuningSeeds must be exactly Seeds 1 to 20')
      }

      const tuning = tune(
        buildCandidateGrid(synth.tuningCandidateCount),
        buildNaiveGrid(),
        tuningSeeds,
        synth,
      )

      console.log(
        'Tuning diagnosis on Tuning_Seeds 1 to 20 (no Held_Out_Seeds evaluated)',
      )
      console.log(formatTuningTable(tuning, synth.maxFalseActionRate))
      console.log(
        `Elapsed: ${((performance.now() - start) / 1000).toFixed(1)} s`,
      )
    },
    0,
  )
})
