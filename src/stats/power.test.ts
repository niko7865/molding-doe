import { describe, expect, it } from 'vitest'
import { tCdf } from './distributions'
import { baselineCapability, factorialPower, noncentralTCdf, requiredRuns } from './power'

describe('noncentralTCdf', () => {
  it('matches central Student t CDF when ncp = 0', () => {
    for (const df of [1, 5, 14, 30]) {
      for (const t of [-2.5, -0.7, 0, 1.2, 2.8]) {
        expect(noncentralTCdf(t, df, 0)).toBeCloseTo(tCdf(t, df), 12)
      }
    }
  })

  it('shifts probability mass sensibly for positive and negative noncentrality', () => {
    const central = tCdf(2, 15)
    expect(noncentralTCdf(2, 15, 2.5)).toBeLessThan(central)
    expect(noncentralTCdf(2, 15, -2.5)).toBeGreaterThan(central)
    expect(noncentralTCdf(-Infinity, 10, 1)).toBe(0)
    expect(noncentralTCdf(Infinity, 10, 1)).toBe(1)
  })
})

describe('factorialPower and requiredRuns (Johnson p213 Table 9.2)', () => {
  it('matches published Table 9.2 benchmarks at alpha = 0.05', () => {
    expect(requiredRuns(1.0, 0.9, 0.05)).toBe(48)
    expect(requiredRuns(1.0, 0.8, 0.05)).toBe(36)
    expect(requiredRuns(0.75, 0.9, 0.05)).toBe(80)
    expect(requiredRuns(2.0, 0.9, 0.05)).toBe(16)
  })

  it('gives higher power at alpha = 0.10 than alpha = 0.05 and rejects non-positive d', () => {
    expect(factorialPower(32, 1.0, 0.1)).toBeGreaterThan(factorialPower(32, 1.0, 0.05))
    expect(factorialPower(32, 0, 0.05)).toBe(0)
    expect(requiredRuns(0, 0.8, 0.05)).toBeNull()
  })
})

describe('baselineCapability', () => {
  it('returns null with fewer than 2 values', () => {
    expect(baselineCapability([])).toBeNull()
    expect(baselineCapability([10])).toBeNull()
  })

  it('computes mean, SD, moving-range within SD, and capability indices', () => {
    const values = [9.8, 10.2, 9.9, 10.1, 10.0, 10.2, 9.8, 10.0]
    const cap = baselineCapability(values, { low: 9.4, high: 10.6 })!
    expect(cap.n).toBe(8)
    expect(cap.mean).toBeCloseTo(10.0, 10)
    expect(cap.min).toBe(9.8)
    expect(cap.max).toBe(10.2)
    // Sample variance: 4*(0.04) + 2*(0.01) + 2*(0) = 0.18 -> s^2 = 0.18/7
    const expectedSd = Math.sqrt(0.18 / 7)
    expect(cap.sd).toBeCloseTo(expectedSd, 10)
    // Moving ranges: [0.4, 0.3, 0.2, 0.1, 0.2, 0.4, 0.2], sum = 1.8, mean = 1.8/7
    const expectedWithin = 1.8 / 7 / 1.128
    expect(cap.withinSd).toBeCloseTo(expectedWithin, 10)
    expect(cap.pp).toBeCloseTo(1.2 / (6 * expectedSd), 10)
    expect(cap.ppk).toBeCloseTo(cap.pp!, 10)
    expect(cap.cp).toBeCloseTo(1.2 / (6 * expectedWithin), 10)
    expect(cap.cpk).toBeCloseTo(cap.cp!, 10)
  })

  it('handles one-sided specs and missing specs cleanly', () => {
    const values = [10, 11, 12, 11, 10]
    const upperOnly = baselineCapability(values, { high: 14 })!
    expect(upperOnly.pp).toBeNull()
    expect(upperOnly.cp).toBeNull()
    expect(upperOnly.ppk).toBeGreaterThan(0)
    expect(upperOnly.cpk).toBeGreaterThan(0)

    const lowerOnly = baselineCapability(values, { low: 8 })!
    expect(lowerOnly.pp).toBeNull()
    expect(lowerOnly.ppk).toBeGreaterThan(0)

    const noSpec = baselineCapability(values)!
    expect(noSpec.pp).toBeNull()
    expect(noSpec.ppk).toBeNull()
    expect(noSpec.cp).toBeNull()
    expect(noSpec.cpk).toBeNull()
  })
})
