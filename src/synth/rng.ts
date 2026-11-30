/** Seeded, pure random helpers for the synthetic generator (Decision 1). */

/** Returns a value in [0, 1). */
export type Rng = () => number

/** Standard mulberry32 over a 32-bit unsigned seed. */
export const mulberry32 = (seed: number): Rng => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 32-bit avalanche mix (murmur3 finalizer). */
const mix32 = (value: number): number => {
  let h = value >>> 0
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return h >>> 0
}

const STREAM_GRID = 0x9e3779b1
const STREAM_NOISE = 0x85ebca77
const STREAM_FAULTS = 0xc2b2ae3d

const derive = (seed: number, constant: number): Rng =>
  mulberry32(mix32(((seed >>> 0) ^ mix32(constant)) >>> 0))

/**
 * Three independent streams derived from one Seed, so drawing from one never
 * shifts another.
 */
export const makeStreams = (
  seed: number,
): { readonly grid: Rng; readonly noise: Rng; readonly faults: Rng } => ({
  grid: derive(seed, STREAM_GRID),
  noise: derive(seed, STREAM_NOISE),
  faults: derive(seed, STREAM_FAULTS),
})

/** Uniform integer in [minInclusive, maxInclusive]. */
export const nextInt = (rng: Rng, minInclusive: number, maxInclusive: number): number =>
  minInclusive + Math.floor(rng() * (maxInclusive - minInclusive + 1))

/** Normal sample via Box-Muller using two draws. */
export const normal = (rng: Rng, mean: number, sd: number): number => {
  const u1 = 1 - rng() // in (0, 1], avoids log(0)
  const u2 = rng()
  return mean + sd * Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
}
