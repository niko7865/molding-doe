import { describe, expect, it } from 'vitest'
import { balanceVerdict, cavityBalance, coolingTime, gateSeal, guideStatus, pressureDrop, processWindow, shortShotSeries, viscosityCurve } from './studies'

describe('viscosity curve', () => {
  it('computes relative viscosity and finds where it levels off', () => {
    // Fill time halves with speed; pressure rises slowly once shear thinning flattens out.
    const speeds = [10, 20, 40, 60, 80, 100]
    const fill = [4, 2, 1, 0.66, 0.5, 0.4]
    const hyd = [40, 52, 66, 90, 115, 141]
    const r = viscosityCurve({ ratio: 10, fit: false, rows: speeds.map((s, i) => ({ speed: s, fillTime: fill[i], pressure: hyd[i] })) })
    expect(r.points[0].viscosity).toBeCloseTo(40 * 10 * 4, 9)
    expect(r.points[0].pressure).toBe(400)
    expect(r.points[1].drop).toBeCloseTo(1 - 1040 / 1600, 9)
    // 660 → 594 is a 10% step; 594 → 575 → 564 are under 10%, so it levels off from 60 mm/s.
    expect(r.flatFrom).toBe(60)
    expect(r.basis).toBe('data')
    const rows = speeds.map((s, i) => ({ speed: s, fillTime: fill[i], pressure: hyd[i] }))
    expect(viscosityCurve({ ratio: 10, fit: false, threshold: 15, rows }).flatFrom).toBe(40)
    expect(viscosityCurve({ ratio: 10, fit: false, threshold: 3, rows }).flatFrom).toBe(80)
  })

  it('fits a leveling power law and applies the threshold independently of row spacing', () => {
    // Exact curve: 500 + 20000 · speed^−1.2.
    const speeds = [10, 20, 40, 60, 80, 100]
    const rows = speeds.map((s) => ({ speed: s, fillTime: 1, pressure: 500 + 20000 * s ** -1.2 }))
    const r = viscosityCurve({ ratio: 1, rows })
    expect(r.basis).toBe('fit')
    expect(r.fit!.floor).toBeCloseTo(500, 3)
    expect(r.fit!.m).toBeCloseTo(1.2, 4)
    expect(r.fit!.r2).toBeCloseTo(1, 9)
    // On the fitted curve, +50% speed drops viscosity < 10% from 52 mm/s and < 6% from 89 mm/s.
    expect(r.flatFrom).toBe(52)
    expect(viscosityCurve({ ratio: 1, threshold: 6, rows }).flatFrom).toBe(89)
    // Adding extra intermediate speeds does not move where the fitted curve levels off.
    const dense = [10, 15, 20, 25, 30, 35, 40, 50, 60, 70, 80, 90, 100].map((s) => ({ speed: s, fillTime: 1, pressure: 500 + 20000 * s ** -1.2 }))
    expect(viscosityCurve({ ratio: 1, rows: dense }).flatFrom).toBe(52)
  })

  it('smooths a noisy point that would stop the step rule', () => {
    const speeds = [10, 20, 40, 60, 80, 100]
    const noise = [0, 0, 0, 0, 25, -25]
    const rows = speeds.map((s, i) => ({ speed: s, fillTime: 1, pressure: 500 + 20000 * s ** -1.2 + noise[i] }))
    expect(viscosityCurve({ ratio: 1, fit: false, rows }).flatFrom).toBeNull()
    expect(viscosityCurve({ ratio: 1, rows }).flatFrom).toBe(53)
  })

  it('keeps the fitted viscosity floor non-negative and excludes pressure-limited points', () => {
    // Linearly decreasing points would give a negative intercept in an unconstrained power-law fit.
    const rows = [10, 20, 30, 40, 50].map((s) => ({ speed: s, fillTime: 1, pressure: 1000 - 15 * s }))
    const r = viscosityCurve({ ratio: 1, rows })
    expect(r.fit!.floor).toBeGreaterThanOrEqual(0)

    // Pressure-limited final point (≥ 95% of press max 1000) is marked and excluded from the fit.
    const capped = [
      { speed: 10, fillTime: 4, pressure: 400 },
      { speed: 20, fillTime: 2, pressure: 520 },
      { speed: 40, fillTime: 1, pressure: 660 },
      { speed: 60, fillTime: 0.67, pressure: 800 },
      { speed: 100, fillTime: 0.6, pressure: 980 },
    ]
    const limited = viscosityCurve({ ratio: 1, rows: capped }, 1000)
    expect(limited.points.at(-1)!.pressureLimited).toBe(true)
    expect(limited.points.slice(0, -1).every((p) => !p.pressureLimited)).toBe(true)
  })

  it('ignores incomplete rows and sorts by speed', () => {
    const r = viscosityCurve({ ratio: 1, rows: [{ speed: 50, fillTime: 1, pressure: 500 }, { speed: null, fillTime: 2, pressure: 1 }, { speed: 20, fillTime: 2, pressure: 400 }] })
    expect(r.points.map((p) => p.speed)).toEqual([20, 50])
    expect(r.flatFrom).toBeNull()
  })

  it('draws the shear-rate fit but works the level-off out against speed, so the axis never changes the result', () => {
    // Exact power law in shear rate s = 1 / fillTime: viscosity = 500 + 240 · s^−1.2.
    const fillTimes = [4, 2, 1, 0.67, 0.5, 0.4]
    const speeds = [10, 20, 40, 60, 80, 100]
    const rows = fillTimes.map((ft, i) => {
      const s = 1 / ft
      const visc = 500 + 240 * s ** -1.2
      return { speed: speeds[i], fillTime: ft, pressure: visc / ft }
    })
    const r = viscosityCurve({ ratio: 1, xAxis: 'shear', rows })
    const bySpeed = viscosityCurve({ ratio: 1, rows })
    expect(r.xAxis).toBe('shear')
    expect(r.fit!.floor).toBeCloseTo(500, 3)
    expect(r.fit!.m).toBeCloseTo(1.2, 4)
    expect(r.fit!.r2).toBeCloseTo(1, 9)
    expect(bySpeed.flatSpeed).not.toBeNull()
    expect(r.flatSpeed).toBe(bySpeed.flatSpeed)
    expect(r.basis).toBe(bySpeed.basis)
    // The shear-rate marker is the shear rate interpolated at that speed.
    const i = rows.findIndex((x) => x.speed >= r.flatSpeed!)
    expect(r.flatFrom!).toBeGreaterThanOrEqual(1 / fillTimes[i - 1])
    expect(r.flatFrom!).toBeLessThanOrEqual(1 / fillTimes[i])
  })

  // Kulkarni, Robust Process Development and Scientific Molding, Table 8.1 (p171): in/s, s, hydraulic psi, IR 10.5.
  const KULKARNI_8_1 = [
    [0.2, 5.75, 735], [0.5, 2.37, 805], [1, 1.28, 963], [1.5, 0.87, 1112], [2, 0.68, 1240], [2.5, 0.57, 1339],
    [3, 0.5, 1427], [3.5, 0.44, 1504], [4, 0.41, 1588], [4.5, 0.38, 1663], [5, 0.36, 1669],
  ].map(([inS, ft, psi]) => ({ speed: inS * 25.4, fillTime: ft, pressure: psi / 14.503773773 }))

  it('gives the same level-off speed on either axis for Kulkarni Table 8.1', () => {
    for (const fit of [true, false]) {
      const a = viscosityCurve({ ratio: 10.5, fit, rows: KULKARNI_8_1 })
      const b = viscosityCurve({ ratio: 10.5, fit, xAxis: 'shear', rows: KULKARNI_8_1 })
      expect(a.flatSpeed).not.toBeNull()
      expect(b.flatSpeed).toBe(a.flatSpeed)
    }
  })

  it('picks the Wareham & Ratzlaff speed from Johnson Figure 11.5 (5.1 in/s)', () => {
    // Johnson, Practical Statistical Methods for Injection Molding, Figure 11.5 (p261): in/s, s, transfer psi.
    const rows = [
      [11.8, 0.21, 13600], [7.87, 0.3, 12320], [5.25, 0.44, 10650], [3.5, 0.65, 9500], [2.34, 0.98, 8450], [1.56, 1.41, 7850],
      [1.04, 2.25, 7120], [0.69, 3.22, 6610], [0.46, 4.5, 6350], [0.31, 7.54, 6550], [0.21, 11.24, 7220],
    ].map(([inS, ft, psi]) => ({ speed: inS * 25.4, fillTime: ft, pressure: psi / 14.503773773 }))
    const r = viscosityCurve({ ratio: 1, method: 'wr', rows })
    expect(r.method).toBe('wr')
    expect(r.wideRange).toBe(true)
    expect(r.flatSpeed! / 25.4).toBeCloseTo(5.1, 1)
    expect(r.selectedViscosity! * 14.503773773).toBeCloseTo(2856 + 0.025 * (81153 - 2856), -1)
  })

  it('tracks distinct rowIndex values when duplicate speed and fillTime rows are present', () => {
    const r = viscosityCurve({
      ratio: 1,
      fit: false,
      rows: [
        { speed: 20, fillTime: 2, pressure: 500 },
        { speed: 20, fillTime: 2, pressure: 450 },
        { speed: 40, fillTime: 1, pressure: 600 },
      ],
    })
    expect(r.points.map((p) => p.rowIndex).sort((a, b) => a - b)).toEqual([0, 1, 2])
    const first = r.points.find((p) => p.rowIndex === 0)!
    const second = r.points.find((p) => p.rowIndex === 1)!
    expect(first.viscosity).toBe(1000)
    expect(second.viscosity).toBe(900)
    expect(first.drop).not.toBe(second.drop)
  })
})

describe('cavity balance', () => {
  it('reports the spread as a percent of the average cavity weight', () => {
    const r = cavityBalance({ rows: [[10, 9.5, null], [10, 9.3, null]] }, 3)
    expect(r.means).toEqual([10, 9.4, null])
    expect(r.average).toBeCloseTo(9.7, 9)
    expect(r.imbalance).toBeCloseTo((0.6 / 9.7) * 100, 9)
    expect(r.heaviest).toBe(0)
    expect(r.lightest).toBe(1)
    expect(balanceVerdict(r.imbalance!)).toBe('watch')
    expect(balanceVerdict(r.imbalance!, 8)).toBe('good')
    expect(balanceVerdict(r.imbalance!, 2)).toBe('poor')
  })

  it('matches Kulkarni Table 8.3 variation from average (heavier cavities positive)', () => {
    const r = cavityBalance({ rows: [[5.154, 5.634, 5.468, 5.446]] }, 4)
    expect(r.average).toBeCloseTo(5.4255, 4)
    expect(r.variation.map((v) => Number(v!.toFixed(2)))).toEqual([-5.0, 3.84, 0.78, 0.38])
    expect(r.maxVariation).toBeCloseTo(5.0, 1)
    expect(r.imbalance).toBeCloseTo(((5.634 - 5.154) / 5.4255) * 100, 3)
  })

  it('reads a short-shot series to tell flow-channel from in-cavity imbalance', () => {
    const full = [[10, 9.2]]
    const runner = shortShotSeries({ rows: full, series: [{ fill: 10, weights: [1.1, 0.9] }, { fill: 50, weights: [5.3, 4.7] }] }, 2)
    expect(runner.levels.map((l) => l.fill)).toEqual([10, 50, 97])
    expect(runner.cause).toBe('flow-channels')
    const vents = shortShotSeries({ rows: full, series: [{ fill: 10, weights: [1, 1] }, { fill: 50, weights: [5.2, 4.8] }] }, 2)
    expect(vents.cause).toBe('venting-or-wall')
    const even = shortShotSeries({ rows: [[10, 9.9]], series: [{ fill: 10, weights: [1, 1] }] }, 2)
    expect(even.cause).toBe('balanced')
    expect(shortShotSeries({ rows: full }, 2).cause).toBe(null)
  })
})

describe('pressure drop', () => {
  it('converts readings to plastic pressure and flags a pressure-limited process', () => {
    const r = pressureDrop({ ratio: 10, rows: [{ segment: 'Nozzle', pressure: 30 }, { segment: 'Runner', pressure: 80 }, { segment: 'Part', pressure: 165 }] }, 1800)
    expect(r.segments.map((s) => s.drop)).toEqual([300, 500, 850])
    expect(r.usage).toBeCloseTo(1650 / 1800, 9)
    expect(r.verdict).toBe('limited')
    expect(r.nonIncreasing).toBe(false)
  })

  it('flags non-increasing segment pressures and requires at least two segments for done status', () => {
    const r = pressureDrop({ ratio: 1, rows: [{ segment: 'Nozzle', pressure: 500 }, { segment: 'Runner', pressure: 400 }] }, 1800)
    expect(r.nonIncreasing).toBe(true)
    expect(guideStatus({ pressureDrop: { ratio: 1, rows: [{ segment: 'Nozzle', pressure: 500 }] } }, 'pressureDrop', 1)).toBe('open')
    expect(guideStatus({ pressureDrop: { ratio: 1, rows: [{ segment: 'Nozzle', pressure: 500 }, { segment: 'Runner', pressure: 900 }] } }, 'pressureDrop', 1)).toBe('done')
  })
})

describe('gate seal', () => {
  it('reads Kulkarni Table 8.6 as sealed at 6 s with about 1 s added (p205)', () => {
    const rows = [12.98, 13.26, 13.84, 14.06, 14.12, 14.23, 14.23, 14.23].map((weight, i) => ({ time: i + 1, weight }))
    const r = gateSeal({ rows, fit: false })
    expect(r.sealTime).toBe(6)
    expect(r.suggested).toBe(7)
  })

  it('takes the hold time from the cavity that seals last and keeps each cavity\'s result', () => {
    const c1 = [30.1, 30.6, 30.9, 31.0, 31.01, 31.005, 31.01, 31.01]
    const c2 = [29.5, 30.0, 30.4, 30.7, 30.9, 31.0, 31.0, 31.0]
    const rows = c1.map((w, i) => ({ time: i + 1, weight: w, others: [c2[i]] }))
    const r = gateSeal({ rows, fit: false }, 2)
    expect(r.cavities.map((c) => c.sealTime)).toEqual([4, 6])
    expect(r.governing).toBe(1)
    expect(r.sealTime).toBe(6)
    expect(r.suggested).toBe(7)
    // Older single-weight files still read as one cavity.
    expect(gateSeal({ rows: rows.map(({ time, weight }) => ({ time, weight })), fit: false }, 2).cavities).toHaveLength(1)
  })

  const rows7 = [1, 2, 3, 4, 5, 6, 7].map((t, i) => ({ time: t, weight: [30.1, 30.6, 30.9, 31.0, 31.01, 31.005, 31.01][i] }))
  it('finds the hold time where weight stops rising and adds a margin', () => {
    const r = gateSeal({ rows: rows7, fit: false })
    expect(r.sealTime).toBe(4)
    expect(r.suggested).toBeCloseTo(5, 9)
    expect(r.stillRising).toBe(false)
    expect(r.basis).toBe('data')
  })

  it('uses a custom sealed weight-change threshold', () => {
    const rows = [1, 2, 3, 4, 5, 6].map((t, i) => ({ time: t, weight: [30, 30.5, 30.9, 30.96, 30.99, 31][i] }))
    expect(gateSeal({ rows, fit: false }).sealTime).toBe(5)
    expect(gateSeal({ rows, fit: false, tolerance: 0.2 }).sealTime).toBe(4)
    // The fitted curve moves the same way with the threshold.
    expect(gateSeal({ rows, tolerance: 0.2 }).sealTime!).toBeLessThan(gateSeal({ rows }).sealTime!)
  })

  it('fits a freeze-off curve and reads the seal time from it', () => {
    const r = gateSeal({ rows: rows7 })
    expect(r.basis).toBe('fit')
    expect(r.fit!.r2).toBeGreaterThan(0.99)
    expect(r.fit!.sealed).toBeCloseTo(31.015, 2)
    expect(r.sealTime!).toBeGreaterThan(3.5)
    expect(r.sealTime!).toBeLessThan(4.5)
    expect(r.suggested).toBeCloseTo(Math.ceil((r.sealTime! + 1) * 10 - 1e-9) / 10, 9)
  })

  it('reports a fitted seal time beyond the range tested as still rising', () => {
    // Freezes off at 10 s, but only 1–5 s tested.
    const w = (t: number) => { const g = 1 - Math.sqrt(Math.min(t, 10) / 10); return 31 - 3 * 10 * (g ** 3 / 3 - g ** 4 / 4) }
    const r = gateSeal({ rows: [1, 2, 3, 4, 5].map((t) => ({ time: t, weight: w(t) })) })
    expect(r.stillRising).toBe(true)
    expect(r.sealTime).toBeNull()
    expect(r.predicted!).toBeGreaterThan(5)
  })

  it('says so when the weight is still rising', () => {
    const r = gateSeal({ rows: [1, 2, 3].map((t) => ({ time: t, weight: 30 + t })) })
    expect(r.stillRising).toBe(true)
    expect(r.suggested).toBeNull()
  })

  it('does not shift the seal time to the last row on slight downward scale noise', () => {
    const r = gateSeal({ fit: false, rows: [1, 2, 3, 4].map((t, i) => ({ time: t, weight: [37.0, 38.0, 38.2, 38.1][i] })) })
    expect(r.stillRising).toBe(false)
    expect(r.sealTime).toBe(3)
  })
})

describe('cooling time', () => {
  const rows = [8, 10, 12, 14, 16, 18].map((t, i) => ({ time: t, value: [52.2, 52.32, 52.39, 52.42, 52.43, 52.43][i] }))
  it('uses the spec when given', () => {
    expect(coolingTime({ label: 'Boss', quantity: 'length', fit: false, specLow: 52.38, specHigh: 52.5, rows }).shortest).toBe(12)
  })
  it('falls back to where the value stops changing', () => {
    const r = coolingTime({ label: 'Boss', quantity: 'length', fit: false, rows })
    expect(r.basis).toBe('stable')
    expect(r.shortest).toBe(14)
  })
  it('fits an exponential approach and solves for the spec crossing', () => {
    // Exact curve: 52.45 − 0.4 · e^(−(t − 8)/3).
    const exact = [8, 10, 12, 14, 16, 18].map((t) => ({ time: t, value: 52.45 - 0.4 * Math.exp(-(t - 8) / 3) }))
    const r = coolingTime({ label: 'Boss', quantity: 'length', specLow: 52.4, rows: exact })
    expect(r.source).toBe('fit')
    expect(r.fit!.plateau).toBeCloseTo(52.45, 6)
    expect(r.fit!.tau).toBeCloseTo(3, 4)
    expect(r.shortest).toBe(Math.ceil((8 + 3 * Math.log(8)) * 10) / 10)
    // Without a spec: settled once within 5% of the change, 3·ln 20 after the first time.
    expect(coolingTime({ label: 'Boss', quantity: 'length', rows: exact }).shortest).toBe(Math.ceil((8 + 3 * Math.log(20)) * 10) / 10)
    // A plateau outside the spec never gets there.
    expect(coolingTime({ label: 'Boss', quantity: 'length', specLow: 52.5, rows: exact }).shortest).toBeNull()
  })
  it('handles a falling measurement against an upper limit', () => {
    const exact = [5, 10, 15, 20, 25].map((t) => ({ time: t, value: 1.2 + 2 * Math.exp(-(t - 5) / 6) }))
    const r = coolingTime({ label: 'Warp', quantity: 'length', specHigh: 1.5, rows: exact })
    expect(r.shortest).toBe(Math.ceil((5 + 6 * Math.log(2 / 0.3)) * 10) / 10)
    expect(r.unbracketed).toBe(false)
  })

  it('flags when every tested cooling time is already in spec (unbracketed)', () => {
    const exact = [8, 10, 12, 14, 16, 18].map((t) => ({ time: t, value: 52.45 - 0.4 * Math.exp(-(t - 8) / 3) }))
    // Rising curve with only an upper spec above the plateau never crosses the spec limit.
    const r = coolingTime({ label: 'Boss', quantity: 'length', specHigh: 52.6, rows: exact })
    expect(r.shortest).toBe(8)
    expect(r.unbracketed).toBe(true)
  })

  it('returns null when specLow is above specHigh for both fitted and raw modes', () => {
    const exact = [8, 10, 12, 14, 16, 18].map((t) => ({ time: t, value: 52.45 - 0.4 * Math.exp(-(t - 8) / 3) }))
    const fitted = coolingTime({ label: 'Boss', quantity: 'length', specLow: 52.5, specHigh: 52.4, rows: exact })
    expect(fitted.shortest).toBeNull()
    expect(fitted.predicted).toBeNull()
    const raw = coolingTime({ label: 'Boss', quantity: 'length', fit: false, specLow: 52.5, specHigh: 52.4, rows: exact })
    expect(raw.shortest).toBeNull()
    expect(raw.predicted).toBeNull()
  })
})

describe('process window', () => {
  it('boxes the good settings, shrinking the box to leave defects out', () => {
    const r = processWindow({
      rows: [
        { temp: 230, hold: 400, outcome: 'short' },
        { temp: 240, hold: 500, outcome: 'good' },
        { temp: 250, hold: 600, outcome: 'good' },
        { temp: 245, hold: 550, outcome: 'sink' },
        { temp: 260, hold: 700, outcome: 'flash' },
      ],
    })
    // The sink at (245, 550) sits inside the 240–250 / 500–600 box; every side pull keeps one good point.
    expect(r.trimmed).toBe(true)
    expect(r.temp === null || r.hold === null).toBe(true)
  })

  it('trims defective corners off a 3 × 3 grid', () => {
    const grid = [220, 235, 250].flatMap((temp) => [400, 550, 700].map((hold) => ({ temp, hold, outcome: 'good' as const })))
    grid[0] = { ...grid[0], outcome: 'short' as never }
    grid[8] = { ...grid[8], outcome: 'flash' as never }
    const r = processWindow({ rows: grid })
    expect(r.trimmed).toBe(true)
    const box = { temp: r.temp!, hold: r.hold! }
    expect(grid.filter((g) => g.outcome !== 'good').some((g) => g.temp >= box.temp[0] && g.temp <= box.temp[1] && g.hold >= box.hold[0] && g.hold <= box.hold[1])).toBe(false)
    expect(box.temp[1] - box.temp[0] > 0 && box.hold[1] - box.hold[0] > 0).toBe(true)
  })
})

describe('status', () => {
  it('distinguishes open, skipped and done', () => {
    expect(guideStatus(undefined, 'gateSeal', 1)).toBe('open')
    expect(guideStatus({ gateSeal: { skipped: true, rows: [] } }, 'gateSeal', 1)).toBe('skipped')
    expect(guideStatus({ balance: { rows: [[1, 1]] } }, 'balance', 2)).toBe('done')
  })
})
