import { describe, expect, it } from 'vitest'
import { factorFromPreset } from './presets'
import { createStudy, type Run, type Study } from './schema'
import { cyclesBetweenShots, discardGuidance, meansFromShotGrid, setShotValues, withinRunSd } from './shots'

function makeRun(settings: Record<string, number>): Run {
  return {
    id: 'r',
    order: 1,
    settings,
    results: { w: [null, null] },
    status: 'pending',
    notes: '',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }
}

describe('shots helpers', () => {
  it('computes per-cavity means and syncs run.results via setShotValues', () => {
    const grid = [
      [10, 20],
      [12, 22],
      [14, null],
    ]
    expect(meansFromShotGrid(grid, 2)).toEqual([12, 21])
    expect(meansFromShotGrid([[null, null]], 2)).toEqual([null, null])

    const updated = setShotValues(makeRun({}), 'w', grid, 2)
    expect(updated.shotValues?.w).toEqual(grid)
    expect(updated.results.w).toEqual([12, 21])
  })

  it('computes single-cavity and pooled multi-cavity within-run SD without cavity bias contamination', () => {
    // Single cavity: [10, 12, 14] -> variance = 4 -> SD = 2
    expect(withinRunSd([[10], [12], [14]])).toBeCloseTo(2, 12)
    // Two cavities offset by +100: cavity 1 = [10, 12, 14], cavity 2 = [110, 112, 114]
    // Pooled within-cavity SD must still be 2 (cavity bias does not inflate shot SD).
    expect(
      withinRunSd([
        [10, 110],
        [12, 112],
        [14, 114],
      ]),
    ).toBeCloseTo(2, 12)
    // Missing cells are skipped; need at least 2 observations in a cavity.
    expect(
      withinRunSd([
        [10, 50],
        [12, null],
        [null, null],
      ]),
    ).toBeCloseTo(Math.SQRT2, 12)
    expect(withinRunSd([[10, 20]])).toBeNull()
    expect(withinRunSd(undefined)).toBeNull()
  })

  it('recommends discard counts based on what changed between runs', () => {
    const melt = factorFromPreset('melt_temp')
    const hold = factorFromPreset('hold_pressure')
    const time = factorFromPreset('hold_time')
    const study: Study = {
      ...createStudy('discard'),
      shotVolume: 40,
      machine: { name: 'P1', maxShotVolume: 100 }, // 2.5 -> ceil = 3 shots in barrel
      factors: [melt, hold, time],
    }

    const r1 = makeRun({ [melt.id]: 230, [hold.id]: 500, [time.id]: 4 })
    expect(discardGuidance(study, r1, null)).toMatchObject({ kind: 'first', shots: 3, waitSetpoint: true })

    // No change
    expect(discardGuidance(study, r1, r1)).toMatchObject({ kind: 'none', shots: 0, waitSetpoint: false })

    // Pressure only
    const rPress = makeRun({ [melt.id]: 230, [hold.id]: 600, [time.id]: 4 })
    expect(discardGuidance(study, rPress, r1)).toMatchObject({ kind: 'pressure', shots: 2, waitSetpoint: false })

    // Time change -> barrel shots
    const rTime = makeRun({ [melt.id]: 230, [hold.id]: 600, [time.id]: 6 })
    expect(discardGuidance(study, rTime, rPress)).toMatchObject({ kind: 'barrel', shots: 3, waitSetpoint: false })

    // Temperature change -> wait for setpoint + barrel shots
    const rTemp = makeRun({ [melt.id]: 245, [hold.id]: 600, [time.id]: 6 })
    expect(discardGuidance(study, rTemp, rTime)).toMatchObject({ kind: 'temperature', shots: 3, waitSetpoint: true })

    // Missing barrel volume -> shots is null, still reports wait/kind
    const noVol: Study = { ...study, shotVolume: undefined }
    expect(discardGuidance(noVol, rTemp, rTime)).toMatchObject({ kind: 'temperature', shots: null, waitSetpoint: true })
  })

  it('computes cycles between kept shots from Johnson eq. 9.1', () => {
    const base: Study = {
      ...createStudy('eq91'),
      shotVolume: 50,
      machine: { name: 'P1', maxShotVolume: 200 },
    }
    // 2 * 200 / 50 = 8
    expect(cyclesBetweenShots(base)).toBe(8)
    // 2 * (200 + 30) / 50 = 9.2 -> ceil = 10
    expect(cyclesBetweenShots({ ...base, hotRunnerVolume: 30 })).toBe(10)
    expect(cyclesBetweenShots({ ...base, shotVolume: undefined })).toBeNull()
    expect(cyclesBetweenShots({ ...base, machine: null })).toBeNull()
  })
})
