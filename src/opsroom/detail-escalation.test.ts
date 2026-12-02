import { describe, expect, it } from 'vitest'
import type { EscalationResult, LifecycleState, Level } from '../core/escalation'
import { escalationViewModel } from './detail'

const fixture = (state: LifecycleState, level: Level, overdue: boolean): EscalationResult => ({
  signalKey: JSON.stringify(['F1', 'C1', 'stockout']),
  facilityId: 'F1',
  commodityId: 'C1',
  kind: 'stockout',
  state,
  level,
  overdue,
  openedPeriod: 2,
  ackPeriod: state === 'open' ? null : 3,
})

describe('escalationViewModel', () => {
  const cases: ReadonlyArray<{
    state: LifecycleState
    level: Level
    overdue: boolean
    stateLabel: string
    levelLabel: string
    overdueLabel: string | null
    canAcknowledge: boolean
  }> = [
    { state: 'open', level: 0, overdue: false, stateLabel: 'Open', levelLabel: 'LGA logistics officer', overdueLabel: null, canAcknowledge: true },
    { state: 'open', level: 1, overdue: true, stateLabel: 'Open', levelLabel: 'State store officer', overdueLabel: 'Overdue', canAcknowledge: true },
    { state: 'acknowledged', level: 0, overdue: false, stateLabel: 'Acknowledged', levelLabel: 'LGA logistics officer', overdueLabel: null, canAcknowledge: false },
    { state: 'acknowledged', level: 1, overdue: true, stateLabel: 'Acknowledged', levelLabel: 'State store officer', overdueLabel: 'Overdue', canAcknowledge: false },
    { state: 'resolved', level: 0, overdue: false, stateLabel: 'Resolved', levelLabel: 'LGA logistics officer', overdueLabel: null, canAcknowledge: false },
    { state: 'resolved', level: 1, overdue: false, stateLabel: 'Resolved', levelLabel: 'State store officer', overdueLabel: null, canAcknowledge: false },
  ]

  for (const c of cases) {
    it(`maps ${c.state} / level ${c.level} / overdue=${c.overdue}`, () => {
      expect(escalationViewModel(fixture(c.state, c.level, c.overdue))).toEqual({
        stateLabel: c.stateLabel,
        levelLabel: c.levelLabel,
        overdueLabel: c.overdueLabel,
        canAcknowledge: c.canAcknowledge,
      })
    })
  }

  it('returns null for a null result', () => {
    expect(escalationViewModel(null)).toBeNull()
  })
})
