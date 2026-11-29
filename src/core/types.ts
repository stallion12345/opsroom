export type ReportEvent = {
  readonly facilityId: string
  readonly commodityId: string
  readonly period: number
  readonly stockOnHand: number
  readonly consumed: number
  readonly received: number
}

export type Baseline = {
  readonly mean: number
  readonly variance: number
}

export type SeriesClass = 'normal' | 'transientSpike' | 'structuralShift'

export type Series = {
  readonly facilityId: string
  readonly commodityId: string
  readonly reports: ReadonlyArray<ReportEvent> // Accepted_Reports, in period order
  readonly baseline: Baseline | null // null until first non-censored report
  readonly nonCensoredCount: number // toward warmupReports
  readonly breachRun: number
  readonly seriesClass: SeriesClass
  readonly lastShiftConfirmedAtReport: number | null // index into reports
}

export type State = {
  // keyed by `${facilityId}\u0000${commodityId}`
  readonly series: ReadonlyMap<string, Series>
}

export type SignalKind =
  | 'stockout'
  | 'stockoutRisk'
  | 'silent'
  | 'consumptionShift'
  | 'dataQuality'

export type Tier = 'action' | 'advisory'

export type Signal = {
  readonly facilityId: string
  readonly commodityId: string
  readonly kind: SignalKind
  readonly tier: Tier
  readonly periodsOfStock: number | null
  readonly raisedPeriod: number
}

export type Config = {
  readonly alpha: number
  readonly kSigma: number
  readonly persistK: number
  readonly warmupReports: number
  readonly minSd: number
  readonly minConsumption: number
  readonly leadTimePeriods: number
  readonly silencePeriods: number
  readonly balanceTolerance: number
  readonly escalateAfterPeriods: number // consumed only by the sibling escalation spec
  readonly ackGracePeriods: number // consumed only by the sibling escalation spec
}
