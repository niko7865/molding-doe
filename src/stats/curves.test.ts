import { describe, expect, it } from 'vitest'
import { fitGateFreeze, fitPlateau, fitPowerDecay, fitSeparable, freezeWithin, sampleCurve } from './curves'

describe('curves', () => {
  it('handles degenerate inputs in fitSeparable', () => {
    expect(fitSeparable([1, 2], [3, 4], (theta, x) => [1, x * theta], [0.1, 2])).toBeNull()
    expect(fitSeparable([1, 2, 3], [3, 4], (theta, x) => [1, x * theta], [0.1, 2])).toBeNull()
    expect(fitSeparable([1, 1, 1], [3, 3, 3], () => [1, 1], [0.1, 2])).toBeNull()
  })

  it('recovers power decay parameters and constrains floor >= 0', () => {
    expect(fitPowerDecay([10, 20, 30], [100, 80, 70])).toBeNull()
    expect(fitPowerDecay([0, 10, 20, 30], [100, 80, 70, 65])).toBeNull()

    const xs = [10, 20, 40, 80, 120]
    const ys = xs.map((x) => 400 + 8000 * x ** -1.1)
    const fit = fitPowerDecay(xs, ys)!
    expect(fit.floor).toBeCloseTo(400, 2)
    expect(fit.m).toBeCloseTo(1.1, 3)
    expect(fit.r2).toBeCloseTo(1, 8)

    // Linearly decreasing points force floor = 0 instead of a negative floor.
    const lin = fitPowerDecay([10, 20, 30, 40, 50], [900, 700, 500, 300, 100])!
    expect(lin.floor).toBe(0)
  })

  it('recovers gate freeze-off parameters and computes freezeWithin bounds', () => {
    expect(fitGateFreeze([1, 2, 3], [30, 31, 31])).toBeNull()
    expect(fitGateFreeze([-1, 1, 2, 3], [29, 30, 31, 31])).toBeNull()
    expect(fitGateFreeze([0, 0, 0, 0], [30, 30, 30, 30])).toBeNull()

    const shape = (tf: number, t: number) => {
      const w = 1 - Math.sqrt(Math.min(Math.max(t, 0), tf) / tf)
      return tf * (w ** 3 / 3 - w ** 4 / 4)
    }
    const ts = [1, 2, 3, 4, 5, 6, 8]
    const ys = ts.map((t) => 38.5 - 2.5 * shape(5.2, t))
    const fit = fitGateFreeze(ts, ys)!
    expect(fit.sealed).toBeCloseTo(38.5, 2)
    expect(fit.tf).toBeCloseTo(5.2, 2)
    expect(fit.r2).toBeGreaterThan(0.9999)
    expect(freezeWithin(fit, 1000)).toBe(0)
    expect(freezeWithin(fit, 1e-12)).toBeCloseTo(fit.tf, 2)
  })

  it('fits both rising and falling plateaus and rejects zero-span inputs', () => {
    expect(fitPlateau([1, 2, 3], [10, 12, 13])).toBeNull()
    expect(fitPlateau([5, 5, 5, 5], [10, 11, 12, 13])).toBeNull()

    const xs = [6, 9, 12, 15, 18]
    const rising = fitPlateau(xs, xs.map((t) => 52.5 - 0.5 * Math.exp(-(t - 6) / 3.5)))!
    expect(rising.plateau).toBeCloseTo(52.5, 3)
    expect(rising.gap).toBeCloseTo(0.5, 3)
    expect(rising.tau).toBeCloseTo(3.5, 2)

    const falling = fitPlateau(xs, xs.map((t) => 1.1 + 1.8 * Math.exp(-(t - 6) / 4)))!
    expect(falling.plateau).toBeCloseTo(1.1, 3)
    expect(falling.gap).toBeCloseTo(-1.8, 3)
    expect(falling.tau).toBeCloseTo(4, 2)
  })

  it('samples curves evenly across [from, to]', () => {
    const pts = sampleCurve((x) => x * x, 0, 10, 4)
    expect(pts).toEqual([
      { x: 0, y: 0 },
      { x: 2.5, y: 6.25 },
      { x: 5, y: 25 },
      { x: 7.5, y: 56.25 },
      { x: 10, y: 100 },
    ])
  })
})
