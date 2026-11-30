import { describe, expect, it } from 'vitest'
import { initSimulation, lastPeriod, pad3 } from './simulation'

describe('pad3', () => {
  it('zero-pads to 3 digits', () => {
    expect(pad3(0)).toBe('000')
    expect(pad3(42)).toBe('042')
    expect(pad3(90)).toBe('090')
    expect(pad3(123)).toBe('123')
  })
})

describe('lastPeriod', () => {
  it('is 89 for the default 90-period grid', () => {
    expect(lastPeriod(initSimulation(101, 'calm'))).toBe(89)
  })
})
