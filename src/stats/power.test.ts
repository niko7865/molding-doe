import { describe, expect, it } from 'vitest'
import { tCdf } from './distributions'
import { baselineCapability, designModelTerms, designPower, factorialPower, noncentralTCdf, requiredReplicates, requiredRuns } from './power'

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

describe('designPower (power of a real design)', () => {
  const corners = (k: number): number[][] =>
    Array.from({ length: 2 ** k }, (_, i) => Array.from({ length: k }, (_, j) => ((i >> j) & 1 ? 1 : -1)))

  it('reduces to Johnson Table 9.2 for one factor at two levels', () => {
    const oneFactor = Array.from({ length: 24 }, (_, i) => [i % 2 ? 1 : -1])
    expect(designPower(oneFactor, 2, 1.0, 0.05)).toBeCloseTo(factorialPower(48 / 2, 1.0, 0.05), 12)
    // Table 9.2 steps by 4 runs (48); one replicate here is 2 runs, so it lands on the step-2 answer.
    expect(requiredReplicates([[-1], [1]], 1, 2, 1.0, 0.9, 0.05)! * 2).toBe(requiredRuns(1.0, 0.9, 0.05, 2))
  })

  it('charges the model terms against the error degrees of freedom', () => {
    const plan = [...corners(3), ...corners(3)]
    // Main effects + 2FI = 7 terms leaves 9 error DF; the two-term table assumption leaves 14.
    expect(designPower(plan, 7, 1.5, 0.05)).toBeLessThan(factorialPower(16, 1.5, 0.05, 2))
  })

  it('counts center points toward error DF but not toward the effect', () => {
    const plan = corners(3)
    const withCenters = [...plan, [0, 0, 0], [0, 0, 0], [0, 0, 0]]
    // An unreplicated 2^3 with all two-factor interactions has 1 error DF; centers add DF, not effect runs.
    expect(designPower(withCenters, 7, 2, 0.1)).toBeGreaterThan(designPower(plan, 7, 2, 0.1))
    expect(designPower(withCenters, 7, 2, 0.1)).toBeLessThan(factorialPower(11, 2, 0.1, 7))
  })

  it('needs more replicates than the two-term table suggests for an RSM model', () => {
    const ccdFace = [...corners(2), [-1, 0], [1, 0], [0, -1], [0, 1], [0, 0], [0, 0]]
    const reps = requiredReplicates(ccdFace, 1, designModelTerms('central-composite', 2), 1.0, 0.8, 0.05)!
    // Effect runs per replicate = 6 (corners + 2 axial), so the table's 36 effect runs need at least 6 replicates.
    expect(reps).toBeGreaterThanOrEqual(6)
    expect(designModelTerms('plackett-burman', 5)).toBe(6)
    expect(designModelTerms('full-factorial', 3)).toBe(7)
    expect(designModelTerms('box-behnken', 3)).toBe(10)
  })
})
