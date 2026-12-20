import { describe, expect, it } from 'vitest'
import { balanceVerdict, cavityBalance, coolingTime, gateSeal, guideStatus, packHold, packHoldSignals, pressureDrop, processWindow, screwRecovery, screwSurfaceSpeed, shortShotSeries, viscosityCurve } from './studies'

describe('viscosity curve', () => {
  it('computes relative viscosity and finds where it levels off', () => {
    // Fill time halves with speed; pressure rises slowly once shear thinning flattens out.
    const speeds = [10, 20, 40, 60, 80, 100]
    const fill = [4, 2, 1, 0.66, 0.5, 0.4]
    const hyd = [40, 52, 66, 90, 115, 141]
    const r = viscosityCurve({ method: 'step', rows: speeds.map((s, i) => ({ speed: s, fillTime: fill[i], pressure: hyd[i] })) }, undefined, 10)
    expect(r.points[0].viscosity).toBeCloseTo(40 * 10 * 4, 9)
    expect(r.points[0].pressure).toBe(400)
    expect(r.points[1].drop).toBeCloseTo(1 - 1040 / 1600, 9)
    // 660 → 594 is a 10% step; 594 → 575 → 564 are under 10%, so it levels off from 60 mm/s.
    expect(r.flatFrom).toBe(60)
    const rows = speeds.map((s, i) => ({ speed: s, fillTime: fill[i], pressure: hyd[i] }))
    expect(viscosityCurve({ method: 'step', threshold: 15, rows }, undefined, 10).flatFrom).toBe(40)
    expect(viscosityCurve({ method: 'step', threshold: 3, rows }, undefined, 10).flatFrom).toBe(80)
    // Wareham & Ratzlaff is the default: min 564 + 2.5% of (1600 − 564) = 589.9, crossed between 60 and 80.
    const wr = viscosityCurve({ rows }, undefined, 10)
    expect(wr.method).toBe('wr')
    expect(wr.selectedViscosity).toBeCloseTo(564 + 0.025 * (1600 - 564), 6)
    expect(wr.flatFrom).toBeGreaterThan(60)
    expect(wr.flatFrom).toBeLessThan(80)
  })

  it('smooths a noisy reading so the curve still levels off', () => {
    // The fastest reading comes out high (noise): an 11% rise at the end stops the raw step rule.
    const speeds = [10, 20, 35, 50, 70, 90]
    const fill = [4, 2, 1.15, 0.8, 0.58, 0.45]
    const visc = [1600, 1120, 828, 760, 700, 780]
    const rows = speeds.map((speed, i) => ({ speed, fillTime: fill[i], pressure: visc[i] / fill[i] }))
    expect(viscosityCurve({ method: 'step', smooth: false, rows }).flatFrom).toBeNull()
    const smoothed = viscosityCurve({ method: 'step', rows })
    expect(smoothed.smooth).toBe(true)
    // 700 and 780 pool to 740, so viscosity never rises with speed.
    expect(smoothed.points.map((p) => Math.round(p.smoothed!))).toEqual([1600, 1120, 828, 760, 740, 740])
    expect(smoothed.flatFrom).toBe(35)
    expect(viscosityCurve({ rows }).flatFrom).not.toBeNull()
  })

  it('finds the knee of the demo study', async () => {
    const { demoStudy } = await import('../study/demo')
    const { maxPressure } = await import('./info')
    const s = demoStudy()
    const r = viscosityCurve(s.guide!.viscosity!, maxPressure(s))
    expect(r.method).toBe('wr')
    expect(r.wideRange).toBe(true)
    expect(r.flatSpeed).toBeGreaterThan(50)
    expect(r.flatSpeed).toBeLessThan(90)
  })

  it('returns null when viscosity is flat or rising across the speeds tested', () => {
    const flat = [10, 20, 40].map((speed) => ({ speed, fillTime: 1, pressure: 600 }))
    const rising = [10, 20, 40].map((speed, i) => ({ speed, fillTime: 1, pressure: [500, 600, 700][i] }))
    for (const rows of [flat, rising]) {
      for (const method of ['wr', 'step'] as const) {
        for (const smooth of [true, false]) {
          const r = viscosityCurve({ method, smooth, rows })
          expect(r.flatSpeed).toBeNull()
          expect(r.flatFrom).toBeNull()
        }
      }
    }
  })

  it('flags pressure-limited points at or above 90% of press max and excludes them from level-off', () => {
    // Pressure-limited final point (≥ 90% of press max 1000) is marked and excluded from the level-off check.
    const capped = [
      { speed: 10, fillTime: 4, pressure: 400 },
      { speed: 20, fillTime: 2, pressure: 520 },
      { speed: 40, fillTime: 1, pressure: 660 },
      { speed: 60, fillTime: 0.67, pressure: 800 },
      { speed: 100, fillTime: 0.6, pressure: 910 },
    ]
    const limited = viscosityCurve({ rows: capped }, 1000)
    expect(limited.points.at(-1)!.pressureLimited).toBe(true)
    expect(limited.points.slice(0, -1).every((p) => !p.pressureLimited)).toBe(true)
  })

  it('ignores incomplete rows and sorts by speed', () => {
    const r = viscosityCurve({ rows: [{ speed: 50, fillTime: 1, pressure: 500 }, { speed: null, fillTime: 2, pressure: 1 }, { speed: 20, fillTime: 2, pressure: 400 }] })
    expect(r.points.map((p) => p.speed)).toEqual([20, 50])
    expect(r.flatFrom).toBeNull()
  })

  it('works the level-off out against speed even when displaying effective shear rate', () => {
    // Exact power law in shear rate s = 1 / fillTime: viscosity = 500 + 240 · s^−1.2.
    const fillTimes = [4, 2, 1, 0.67, 0.5, 0.4]
    const speeds = [10, 20, 40, 60, 80, 100]
    const rows = fillTimes.map((ft, i) => {
      const s = 1 / ft
      const visc = 500 + 240 * s ** -1.2
      return { speed: speeds[i], fillTime: ft, pressure: visc / ft }
    })
    const r = viscosityCurve({ xAxis: 'shear', rows })
    const bySpeed = viscosityCurve({ rows })
    expect(r.xAxis).toBe('shear')
    expect(bySpeed.flatSpeed).not.toBeNull()
    expect(r.flatSpeed).toBe(bySpeed.flatSpeed)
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
    const a = viscosityCurve({ rows: KULKARNI_8_1 }, undefined, 10.5)
    const b = viscosityCurve({ xAxis: 'shear', rows: KULKARNI_8_1 }, undefined, 10.5)
    expect(a.flatSpeed).not.toBeNull()
    expect(b.flatSpeed).toBe(a.flatSpeed)
  })

  it('picks the Wareham & Ratzlaff speed from Johnson Figure 11.5 (5.1 in/s)', () => {
    // Johnson, Practical Statistical Methods for Injection Molding, Figure 11.5 (p261): in/s, s, transfer psi.
    const rows = [
      [11.8, 0.21, 13600], [7.87, 0.3, 12320], [5.25, 0.44, 10650], [3.5, 0.65, 9500], [2.34, 0.98, 8450], [1.56, 1.41, 7850],
      [1.04, 2.25, 7120], [0.69, 3.22, 6610], [0.46, 4.5, 6350], [0.31, 7.54, 6550], [0.21, 11.24, 7220],
    ].map(([inS, ft, psi]) => ({ speed: inS * 25.4, fillTime: ft, pressure: psi / 14.503773773 }))
    const r = viscosityCurve({ method: 'wr', rows })
    expect(r.method).toBe('wr')
    expect(r.wideRange).toBe(true)
    expect(r.flatSpeed! / 25.4).toBeCloseTo(5.1, 1)
    expect(r.selectedViscosity! * 14.503773773).toBeCloseTo(2856 + 0.025 * (81153 - 2856), -1)
  })

  it('tracks distinct rowIndex values when duplicate speed and fillTime rows are present', () => {
    const r = viscosityCurve({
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
    const r = pressureDrop({ rows: [{ segment: 'Nozzle', pressure: 30 }, { segment: 'Runner', pressure: 80 }, { segment: 'Part', pressure: 165 }] }, 1800, 10)
    expect(r.segments.map((s) => s.drop)).toEqual([300, 500, 850])
    expect(r.usage).toBeCloseTo(1650 / 1800, 9)
    expect(r.verdict).toBe('limited')
    expect(r.nonIncreasing).toBe(false)
  })

  it('flags non-increasing segment pressures and requires at least two segments for done status', () => {
    const r = pressureDrop({ rows: [{ segment: 'Nozzle', pressure: 500 }, { segment: 'Runner', pressure: 400 }] }, 1800)
    expect(r.nonIncreasing).toBe(true)
    expect(guideStatus({ pressureDrop: { rows: [{ segment: 'Nozzle', pressure: 500 }] } }, 'pressureDrop', 1)).toBe('open')
    expect(guideStatus({ pressureDrop: { rows: [{ segment: 'Nozzle', pressure: 500 }, { segment: 'Runner', pressure: 900 }] } }, 'pressureDrop', 1)).toBe('done')
  })
})

describe('gate seal', () => {
  it('reads Kulkarni Table 8.6 as sealed at 6 s with about 1 s added (p205)', () => {
    const rows = [12.98, 13.26, 13.84, 14.06, 14.12, 14.23, 14.23, 14.23].map((weight, i) => ({ time: i + 1, weight }))
    const r = gateSeal({ rows })
    expect(r.sealTime).toBe(6)
    expect(r.suggested).toBe(7)
  })

  it('takes the hold time from the cavity that seals last and keeps each cavity\'s result', () => {
    const c1 = [30.1, 30.6, 30.9, 31.0, 31.01, 31.005, 31.01, 31.01]
    const c2 = [29.5, 30.0, 30.4, 30.7, 30.9, 31.0, 31.0, 31.0]
    const rows = c1.map((w, i) => ({ time: i + 1, weight: w, others: [c2[i]] }))
    const r = gateSeal({ rows }, 2)
    expect(r.cavities.map((c) => c.sealTime)).toEqual([4, 6])
    expect(r.governing).toBe(1)
    expect(r.sealTime).toBe(6)
    expect(r.suggested).toBe(7)
    // Older single-weight files still read as one cavity.
    expect(gateSeal({ rows: rows.map(({ time, weight }) => ({ time, weight })) }, 2).cavities).toHaveLength(1)
  })

  const rows7 = [1, 2, 3, 4, 5, 6, 7].map((t, i) => ({ time: t, weight: [30.1, 30.6, 30.9, 31.0, 31.01, 31.005, 31.01][i] }))
  it('finds the hold time where weight stops rising and adds a margin', () => {
    const r = gateSeal({ rows: rows7 })
    expect(r.sealTime).toBe(4)
    expect(r.suggested).toBeCloseTo(5, 9)
    expect(r.stillRising).toBe(false)
  })

  it('uses a custom sealed weight-change threshold', () => {
    const rows = [1, 2, 3, 4, 5, 6].map((t, i) => ({ time: t, weight: [30, 30.5, 30.9, 30.96, 30.99, 31][i] }))
    expect(gateSeal({ rows }).sealTime).toBe(5)
    expect(gateSeal({ rows, tolerance: 0.2 }).sealTime).toBe(4)
  })

  it('says so when the weight is still rising', () => {
    const r = gateSeal({ rows: [1, 2, 3].map((t) => ({ time: t, weight: 30 + t })) })
    expect(r.stillRising).toBe(true)
    expect(r.suggested).toBeNull()
  })

  it('does not shift the seal time to the last row on slight downward scale noise', () => {
    const r = gateSeal({ rows: [1, 2, 3, 4].map((t, i) => ({ time: t, weight: [37.0, 38.0, 38.2, 38.1][i] })) })
    expect(r.stillRising).toBe(false)
    expect(r.sealTime).toBe(3)
  })
})

describe('smoothing gate seal and cooling readings', () => {
  it('reads gate seal through a noisy dip', () => {
    // 5 s reads low. Smoothing pools it with 4 s, so the curve never falls, and the seal time holds at 6 s.
    const rows = [1, 2, 3, 4, 5, 6, 7].map((time, i) => ({ time, weight: [36.9, 37.5, 37.9, 38.1, 38.02, 38.2, 38.19][i] }))
    const smoothed = gateSeal({ rows })
    expect(smoothed.points.map((p) => p.smoothed)).toEqual([36.9, 37.5, 37.9, 38.06, 38.06, 38.195, 38.195])
    expect(smoothed.sealTime).toBe(6)
    expect(gateSeal({ rows, smooth: false }).sealTime).toBe(6)
  })

  it('smooths cooling readings in the direction they trend', () => {
    // 14 s reads high; smoothing pools it with 16 s, so the stable point doesn't jump back and forth.
    const rows = [6, 8, 10, 12, 14, 16, 18].map((time, i) => ({ time, value: [52.31, 52.36, 52.4, 52.43, 52.47, 52.43, 52.45][i] }))
    const r = coolingTime({ label: 'Boss', quantity: 'length', rows, specLow: 52.4, specHigh: 52.46 })
    expect(r.points.map((p) => Number(p.smoothed.toFixed(3)))).toEqual([52.31, 52.36, 52.4, 52.43, 52.45, 52.45, 52.45])
    expect(r.shortest).toBe(10)
    // Raw, 14 s is out of spec, so only 16 s and longer count.
    expect(coolingTime({ label: 'Boss', quantity: 'length', rows, specLow: 52.4, specHigh: 52.46, smooth: false }).shortest).toBe(16)
  })
})

describe('cooling time', () => {
  const rows = [8, 10, 12, 14, 16, 18].map((t, i) => ({ time: t, value: [52.2, 52.32, 52.39, 52.42, 52.43, 52.43][i] }))
  it('uses the spec when given', () => {
    expect(coolingTime({ label: 'Boss', quantity: 'length', specLow: 52.38, specHigh: 52.5, rows }).shortest).toBe(12)
  })
  it('falls back to where the value stops changing', () => {
    const r = coolingTime({ label: 'Boss', quantity: 'length', rows })
    expect(r.basis).toBe('stable')
    expect(r.shortest).toBe(14)
  })
  it('handles a falling measurement against an upper limit', () => {
    const exact = [5, 10, 15, 20, 25].map((t) => ({ time: t, value: 1.2 + 2 * Math.exp(-(t - 5) / 6) }))
    const r = coolingTime({ label: 'Warp', quantity: 'length', specHigh: 1.5, rows: exact })
    expect(r.shortest).toBe(20)
    expect(r.unbracketed).toBe(false)
  })

  it('flags when every tested cooling time is already in spec (unbracketed)', () => {
    const exact = [8, 10, 12, 14, 16, 18].map((t) => ({ time: t, value: 52.45 - 0.4 * Math.exp(-(t - 8) / 3) }))
    // Rising curve with only an upper spec above all points never crosses the spec limit.
    const r = coolingTime({ label: 'Boss', quantity: 'length', specHigh: 52.6, rows: exact })
    expect(r.shortest).toBe(8)
    expect(r.unbracketed).toBe(true)
  })

  it('returns null when specLow is above specHigh', () => {
    const exact = [8, 10, 12, 14, 16, 18].map((t) => ({ time: t, value: 52.45 - 0.4 * Math.exp(-(t - 8) / 3) }))
    const r = coolingTime({ label: 'Boss', quantity: 'length', specLow: 52.5, specHigh: 52.4, rows: exact })
    expect(r.shortest).toBeNull()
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

describe('separating pack and hold', () => {
  // Kulkarni Fig 8.34: LDPE part weight vs compensation time, still creeping at 10 s.
  const LDPE = [9.88, 10.45, 10.77, 10.94, 11.07, 11.1, 11.12, 11.14, 11.16, 11.17, 11.18]
  const ldpe = { rows: LDPE.map((weight, time) => ({ time, weight })) }

  it('flags Kulkarni Fig 8.34 as creeping and suggests a 5 s pack time', () => {
    const r = gateSeal(ldpe)
    const s = packHoldSignals(ldpe, r)
    expect(s.creep).toBe(true)
    expect(s.suggestedPackTime).toBe(5)
    expect(s.recommend).toBe(true)
  })

  it('does not flag Kulkarni Table 8.6, which seals cleanly', () => {
    const g = { rows: [12.98, 13.26, 13.84, 14.06, 14.12, 14.23, 14.23, 14.23].map((weight, i) => ({ time: i + 1, weight })) }
    expect(packHoldSignals(g, gateSeal(g)).recommend).toBe(false)
  })

  it('leaves a gate that seals cleanly alone', () => {
    const g = { rows: [1, 2, 3, 4, 5, 6, 7, 8].map((time, i) => ({ time, weight: [36.9, 37.45, 37.82, 38.05, 38.17, 38.19, 38.2, 38.19][i] })) }
    const s = packHoldSignals(g, gateSeal(g))
    expect(s.creep).toBe(false)
    expect(s.neverLevels).toBe(false)
    expect(s.lateJump).toBeNull()
    expect(s.recommend).toBe(false)
  })

  it('flags weight still rising, a late jump, the gate type and soft materials', () => {
    const rising = { rows: [1, 2, 3, 4].map((time) => ({ time, weight: 10 + time })) }
    expect(packHoldSignals(rising, gateSeal(rising)).neverLevels).toBe(true)
    const jump = { rows: [1, 2, 3, 4, 5, 6].map((time, i) => ({ time, weight: [10, 11, 11, 11, 11, 11.1][i] })) }
    expect(packHoldSignals(jump, gateSeal(jump)).lateJump).toBe(6)
    const flat = { rows: [1, 2, 3, 4].map((time) => ({ time, weight: 10 })) }
    expect(packHoldSignals({ ...flat, gate: 'hot' }, gateSeal(flat)).gate).toBe('hot')
    expect(packHoldSignals({ ...flat, gate: 'cold' }, gateSeal(flat)).recommend).toBe(false)
    expect(packHoldSignals(flat, gateSeal(flat), 'LDPE film grade').softMaterial).toBe(true)
    expect(packHoldSignals(flat, gateSeal(flat), 'ABS, general purpose').softMaterial).toBe(false)
  })

  it('finds hold pressure and time as in Kulkarni p208–209', () => {
    // Pack-only weight 11.10 g; hold pressure stepped down by 250 psi, then hold time down by 1 s at 5250.
    const g = {
      rows: [],
      packHold: {
        packPressure: 8000,
        packTime: 5,
        packOnlyWeight: 11.1,
        pressureRows: [8000, 7000, 6000, 5500, 5250, 5000, 4750].map((pressure, i) => ({ pressure, weight: [11.23, 11.19, 11.14, 11.11, 11.1, 11.07, 11.04][i] })),
        timeRows: [10, 5, 4, 3, 2].map((time, i) => ({ time, weight: [11.1, 11.1, 11.1, 11.1, 11.08][i] })),
      },
    }
    expect(packHold(g)).toEqual({ target: 11.1, holdPressure: 5250, pressureUnbracketed: false, holdTime: 3, timeUnbracketed: false })
    expect(packHold({ rows: [] })).toEqual({ target: null, holdPressure: null, pressureUnbracketed: false, holdTime: null, timeUnbracketed: false })
  })

  it('flags step-downs where the weight has not dropped below the pack-only weight yet', () => {
    const g = {
      rows: [],
      packHold: {
        packPressure: 8000,
        packTime: 5,
        packOnlyWeight: 11.1,
        pressureRows: [{ pressure: 8000, weight: 11.23 }, { pressure: 7000, weight: 11.19 }],
        timeRows: [{ time: 5, weight: 11.12 }, { time: 4, weight: 11.1 }],
      },
    }
    expect(packHold(g)).toEqual({ target: 11.1, holdPressure: 7000, pressureUnbracketed: true, holdTime: 4, timeUnbracketed: true })
  })
})

describe('screw recovery', () => {
  it('computes screw surface speed from diameter and rpm', () => {
    // π × 45 × 90 / 60 = 212.0575 mm/s
    expect(screwSurfaceSpeed(45, 90)).toBeCloseTo((Math.PI * 45 * 90) / 60, 8)
    expect(screwSurfaceSpeed(undefined, 90)).toBeNull()
    expect(screwSurfaceSpeed(45, 0)).toBeNull()
  })

  it('picks the lowest back pressure with range under 1 s and flags surface speed and cooling margin', () => {
    const res = screwRecovery(
      {
        rpm: 120,
        maxRange: 1,
        rows: [
          { backPressure: 40, times: [9.8, 8.2, 9.1] }, // range 1.6
          { backPressure: 50, times: [8.5, 8.9, 8.2] }, // range 0.7 (< 1)
          { backPressure: 60, times: [8.6, 8.7, 8.5] }, // range 0.2
        ],
      },
      { ratio: 10, screwDiameter: 50, maxSurfaceSpeed: 300, coolingTime: 9.0 },
    )
    expect(res.suggestedBackPressure).toBe(50)
    expect(res.points[1].plasticPressure).toBe(500)
    expect(res.meanRecovery).toBeCloseTo((8.5 + 8.9 + 8.2) / 3, 8)
    // π × 50 × 120 / 60 ≈ 314.16 > 300
    expect(res.surfaceSpeedOver).toBe(true)
    // 9.0 - 8.533 ≈ 0.467 < 1 s margin
    expect(res.tightCooling).toBe(true)
  })

  it('judges the cooling margin on the slowest shot, not the mean', () => {
    const rows = [{ backPressure: 50, times: [7.6, 7.7, 8.4] }] // mean 7.9, slowest 8.4
    const res = screwRecovery({ rpm: 100, rows }, { coolingTime: 9.0 })
    expect(res.meanRecovery).toBeCloseTo(7.9, 8)
    expect(res.slowestRecovery).toBe(8.4)
    // The mean would leave 1.1 s; the slowest shot leaves only 0.6 s.
    expect(res.coolingMargin).toBeCloseTo(0.6, 8)
    expect(res.tightCooling).toBe(true)
  })

  it('returns null suggestedBackPressure when no step settles under maxRange', () => {
    const res = screwRecovery({
      rpm: 80,
      rows: [
        { backPressure: 40, times: [10, 8] },
        { backPressure: 50, times: [9.5, 8.2] },
      ],
    })
    expect(res.suggestedBackPressure).toBeNull()
    expect(res.meanRecovery).toBeCloseTo(8.85, 8)
  })
})
