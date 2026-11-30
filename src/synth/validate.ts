/** Shared validation helpers for the synthetic generator (R1.4, R2.2). */

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

/** True when `id` is a string of 1 to 64 characters from [A-Za-z0-9_-]. */
export const isValidId = (id: unknown): id is string =>
  typeof id === 'string' && ID_PATTERN.test(id)

/** Throws when any id is invalid or duplicated within the named roster. */
export const assertUniqueIds = (
  ids: ReadonlyArray<string>,
  rosterName: string,
): void => {
  const seen = new Set<string>()
  for (const id of ids) {
    if (!isValidId(id)) {
      throw new Error(`${rosterName} has an invalid id: ${String(id)}`)
    }
    if (seen.has(id)) {
      throw new Error(`${rosterName} has a duplicate id: ${id}`)
    }
    seen.add(id)
  }
}

/** Throws unless `seed` is an integer from 0 to 4,294,967,295 (R1.4). */
export function validateSeed(seed: unknown): asserts seed is number {
  if (
    typeof seed !== 'number' ||
    !Number.isInteger(seed) ||
    seed < 0 ||
    seed > 4_294_967_295
  ) {
    let shown: string
    try {
      shown = String(seed)
    } catch {
      shown = Object.prototype.toString.call(seed)
    }
    throw new Error(
      `seed must be an integer from 0 to 4294967295, got ${shown}`,
    )
  }
}
