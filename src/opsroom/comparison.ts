import type { Observation } from '../core/escalation'
import { buildSynthConfig } from '../synth/config'
import type { SynthConfig } from '../synth/config'
import type { Dataset, FaultLabel } from '../synth/generate'
import { naiveFlagSweep } from '../synth/naive'
import type { NaiveFlag } from '../synth/naive'

export type NaiveThresholds = {
  readonly naiveStockLevel: number
  readonly naiveConsumptionLimit: number
}

export const NAIVE_UNAVAILABLE_TEXT = 'Naive thresholds unavailable'
export const FALSE_ACTION_LABEL =
  'False action signals (series with no stockout fault)'

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

// Reads only an own property, so inherited keys such as __proto__ are ignored.
const field = (obj: Record<string, unknown>, key: string): unknown =>
  Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined

const isFiniteNumber = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v)

// Reads only chosen.naiveThresholds from the parsed evaluation JSON. Returns
// null when the field is missing or either number is not finite. Never falls
// back to the default synth config values.
export const parseNaiveThresholds = (raw: unknown): NaiveThresholds | null => {
  if (!isRecord(raw)) return null
  const chosen = field(raw, 'chosen')
  if (!isRecord(chosen)) return null
  const thresholds = field(chosen, 'naiveThresholds')
  if (!isRecord(thresholds)) return null
  const naiveStockLevel = field(thresholds, 'naiveStockLevel')
  const naiveConsumptionLimit = field(thresholds, 'naiveConsumptionLimit')
  if (!isFiniteNumber(naiveStockLevel) || !isFiniteNumber(naiveConsumptionLimit)) {
    return null
  }
  return { naiveStockLevel, naiveConsumptionLimit }
}

// buildSynthConfig(scenarioOverrides) with the two naive fields replaced by
// `thresholds`. Throws only if buildSynthConfig itself throws.
export const naiveConfigFor = (
  scenarioOverrides: Partial<SynthConfig>,
  thresholds: NaiveThresholds,
): SynthConfig =>
  buildSynthConfig({
    ...scenarioOverrides,
    naiveStockLevel: thresholds.naiveStockLevel,
    naiveConsumptionLimit: thresholds.naiveConsumptionLimit,
  })

const KEY_SEP = '\u0000'

// Series key. Same format as keyOf in src/synth/evaluate.ts and src/synth/naive.ts:
// facilityId, a NUL character, then commodityId.
export const seriesKey = (facilityId: string, commodityId: string): string =>
  `${facilityId}${KEY_SEP}${commodityId}`

export type SeriesPresence = {
  // true at index p if the tool raised at least one action signal or flag on the
  // series in period p. Length is currentPeriod + 1 (0 when currentPeriod < 0).
  readonly byPeriod: ReadonlyArray<boolean>
}

// Number of periods 0..currentPeriod. A non-finite currentPeriod yields 0.
const periodSlots = (currentPeriod: number): number =>
  Number.isFinite(currentPeriod) ? Math.max(0, Math.floor(currentPeriod) + 1) : 0

const isPeriodIndex = (p: unknown, slots: number): p is number =>
  typeof p === 'number' && Number.isInteger(p) && p >= 0 && p < slots

// Marks period p true for a series, creating its presence array on first use.
const mark = (
  marks: Map<string, boolean[]>,
  key: string,
  p: number,
  slots: number,
): void => {
  let arr = marks.get(key)
  if (arr === undefined) {
    arr = new Array<boolean>(slots).fill(false)
    marks.set(key, arr)
  }
  arr[p] = true
}

const toPresence = (
  marks: Map<string, boolean[]>,
): ReadonlyMap<string, SeriesPresence> => {
  const out = new Map<string, SeriesPresence>()
  for (const [key, byPeriod] of marks) out.set(key, { byPeriod })
  return out
}

// Opsroom presence: for each Observation with period <= currentPeriod, every
// action-tier signal marks its (facilityId, commodityId) series true in that
// period. Several signals or kinds in one period still give a single true.
// Series with no action signal are absent from the map.
export const opsroomPresenceBySeries = (
  escalationHistory: ReadonlyArray<Observation>,
  currentPeriod: number,
): ReadonlyMap<string, SeriesPresence> => {
  const slots = periodSlots(currentPeriod)
  const marks = new Map<string, boolean[]>()
  for (const obs of escalationHistory) {
    if (!isPeriodIndex(obs.period, slots)) continue
    for (const s of obs.signals) {
      if (s.tier !== 'action') continue
      mark(marks, seriesKey(s.facilityId, s.commodityId), obs.period, slots)
    }
  }
  return toPresence(marks)
}

// One sweep per (dataset, config) pair. Index p holds naiveFlagSweep(...)[p].
export type NaiveSweep = ReadonlyArray<ReadonlyArray<NaiveFlag>>

export const computeNaiveSweep = (
  dataset: Dataset,
  config: SynthConfig,
): NaiveSweep => naiveFlagSweep(dataset, config)

// Naive presence: any flag on a series in sweep[p] marks it true for period p,
// whatever the flag conditions (lowStock, highConsumption or both). Only periods
// 0..currentPeriod that exist in the sweep are read.
export const naivePresenceBySeries = (
  sweep: NaiveSweep,
  currentPeriod: number,
): ReadonlyMap<string, SeriesPresence> => {
  const slots = periodSlots(currentPeriod)
  const marks = new Map<string, boolean[]>()
  const last = Math.min(slots, sweep.length)
  for (let p = 0; p < last; p++) {
    for (const f of sweep[p]) {
      mark(marks, seriesKey(f.facilityId, f.commodityId), p, slots)
    }
  }
  return toPresence(marks)
}

// First_Action_Period: smallest p in [0, currentPeriod] with byPeriod[p] true,
// or null. An undefined presence (series absent from the map) means the tool
// never acted on the series, so the result is null. Scans from period 0.
export const firstActionPeriod = (
  presence: SeriesPresence | undefined,
  currentPeriod: number,
): number | null => {
  if (presence === undefined) return null
  const last = Math.min(periodSlots(currentPeriod), presence.byPeriod.length)
  for (let p = 0; p < last; p++) {
    if (presence.byPeriod[p] === true) return p
  }
  return null
}

export type EligibleSets = {
  readonly eligible: ReadonlySet<string> // Clean_Series union Spike_Series keys
}

// Mirrors seriesSetsOf in src/synth/evaluate.ts (lines 199-215; not exported
// there, so the logic is repeated here). A series is eligible unless it has a
// FaultLabel whose kind is not 'oneOffSpike'. So Clean_Series (no label) and
// Spike_Series (only oneOffSpike labels) are eligible. Series are the
// facilities x commodities cross product of the dataset.
export const eligibleSeriesOf = (dataset: Dataset): EligibleSets => {
  const faulted = new Set<string>()
  for (const l of dataset.faultLabels) {
    if (l.kind !== 'oneOffSpike') faulted.add(seriesKey(l.facilityId, l.commodityId))
  }
  const eligible = new Set<string>()
  for (const f of dataset.facilities) {
    for (const c of dataset.commodities) {
      const key = seriesKey(f.id, c.id)
      if (!faulted.has(key)) eligible.add(key)
    }
  }
  return { eligible }
}

// Running false-action count: the sum over eligible series and periods
// 0..currentPeriod of (present ? 1 : 0). A series contributes at most 1 per
// period, however many signals or flag conditions fired. This matches
// falseActionPerPeriod in src/synth/evaluate.ts (lines 387-398), where
// `count++` runs once per eligible key in v.falseKeys, a Set of series keys.
// Series in `eligible` that are absent from the map contribute 0.
export const runningFalseActionCount = (
  presenceBySeries: ReadonlyMap<string, SeriesPresence>,
  eligible: ReadonlySet<string>,
  currentPeriod: number,
): number => {
  const slots = periodSlots(currentPeriod)
  let total = 0
  for (const key of eligible) {
    const presence = presenceBySeries.get(key)
    if (presence === undefined) continue
    const last = Math.min(slots, presence.byPeriod.length)
    for (let p = 0; p < last; p++) {
      if (presence.byPeriod[p] === true) total++
    }
  }
  return total
}

export type FaultLabelRow = {
  readonly label: FaultLabel
  readonly opsroomFirstActionPeriod: number | null
  // 'unavailable' when naive thresholds are unavailable (naivePresence is null).
  readonly naiveFirstActionPeriod: number | null | 'unavailable'
}

// Copies the label fields exactly. stockoutPeriod is carried only for
// delayedResupply labels.
const copyLabel = (l: FaultLabel): FaultLabel =>
  l.kind === 'delayedResupply' && l.stockoutPeriod !== undefined
    ? {
        kind: l.kind,
        facilityId: l.facilityId,
        commodityId: l.commodityId,
        firstAffectedPeriod: l.firstAffectedPeriod,
        lastAffectedPeriod: l.lastAffectedPeriod,
        stockoutPeriod: l.stockoutPeriod,
      }
    : {
        kind: l.kind,
        facilityId: l.facilityId,
        commodityId: l.commodityId,
        firstAffectedPeriod: l.firstAffectedPeriod,
        lastAffectedPeriod: l.lastAffectedPeriod,
      }

// One row per dataset.faultLabels entry, in dataset order. Each tool's first
// action period comes from firstActionPeriod over that label's series. When
// naivePresence is null (thresholds unavailable) the naive value is
// 'unavailable'.
export const faultLabelRows = (
  dataset: Dataset,
  opsroomPresence: ReadonlyMap<string, SeriesPresence>,
  naivePresence: ReadonlyMap<string, SeriesPresence> | null,
  currentPeriod: number,
): ReadonlyArray<FaultLabelRow> =>
  dataset.faultLabels.map((l) => {
    const key = seriesKey(l.facilityId, l.commodityId)
    return {
      label: copyLabel(l),
      opsroomFirstActionPeriod: firstActionPeriod(
        opsroomPresence.get(key),
        currentPeriod,
      ),
      naiveFirstActionPeriod:
        naivePresence === null
          ? 'unavailable'
          : firstActionPeriod(naivePresence.get(key), currentPeriod),
    }
  })

export type ComparisonView = {
  readonly naiveAvailable: boolean
  // Thresholds the naive sweep was computed with; null when unavailable.
  readonly thresholds: NaiveThresholds | null
  readonly rows: ReadonlyArray<FaultLabelRow>
  readonly opsroomFalseActionCount: number
  readonly naiveFalseActionCount: number | null // null when unavailable
  // The period the view was computed for.
  readonly currentPeriod: number
  // Action-tier signals in the Observation(s) for exactly currentPeriod; 0 if none.
  readonly opsroomActionCountNow: number
  // Distinct series flagged in sweep[currentPeriod]; null when unavailable.
  readonly naiveFlagCountNow: number | null
}

// Top-level assembly used by App.tsx. `thresholds` is carried into the view for
// display only; naiveSweep === null forces the 'unavailable' outputs regardless.
export const comparisonView = (
  dataset: Dataset,
  escalationHistory: ReadonlyArray<Observation>,
  naiveSweep: NaiveSweep | null, // null when thresholds unavailable
  currentPeriod: number,
  thresholds: NaiveThresholds | null = null,
): ComparisonView => {
  const opsroomPresence = opsroomPresenceBySeries(escalationHistory, currentPeriod)
  const naivePresence =
    naiveSweep === null ? null : naivePresenceBySeries(naiveSweep, currentPeriod)
  const { eligible } = eligibleSeriesOf(dataset)

  let opsroomActionCountNow = 0
  for (const obs of escalationHistory) {
    if (obs.period !== currentPeriod) continue
    for (const s of obs.signals) {
      if (s.tier === 'action') opsroomActionCountNow++
    }
  }

  let naiveFlagCountNow: number | null = null
  if (naiveSweep !== null) {
    const flagged = new Set<string>()
    const flags = Number.isInteger(currentPeriod) ? naiveSweep[currentPeriod] : undefined
    if (flags !== undefined) {
      for (const f of flags) flagged.add(seriesKey(f.facilityId, f.commodityId))
    }
    naiveFlagCountNow = flagged.size
  }

  return {
    naiveAvailable: naiveSweep !== null,
    thresholds: naiveSweep === null ? null : thresholds,
    rows: faultLabelRows(dataset, opsroomPresence, naivePresence, currentPeriod),
    opsroomFalseActionCount: runningFalseActionCount(
      opsroomPresence,
      eligible,
      currentPeriod,
    ),
    naiveFalseActionCount:
      naivePresence === null
        ? null
        : runningFalseActionCount(naivePresence, eligible, currentPeriod),
    currentPeriod,
    opsroomActionCountNow,
    naiveFlagCountNow,
  }
}
