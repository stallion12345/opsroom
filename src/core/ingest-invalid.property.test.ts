import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { invalidReportArb, stateArb, validReportArb } from './arbitraries'
import { ingest } from './index'

describe('ingest with invalid reports', () => {
  // Feature: cyberstride, Property 1: Invalid reports never change the state
  // **Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.5**
  it('Property 1: Invalid reports never change the state', () => {
    fc.assert(
      fc.property(stateArb, invalidReportArb, validReportArb(), (state, invalid, valid) => {
        let after
        expect(() => {
          after = ingest(state, invalid)
        }).not.toThrow()
        expect(after).toEqual(state)

        const withInvalid = ingest(ingest(state, invalid), valid)
        const withoutInvalid = ingest(state, valid)
        expect(withInvalid).toEqual(withoutInvalid)
      }),
      { numRuns: 100 },
    )
  })
})
