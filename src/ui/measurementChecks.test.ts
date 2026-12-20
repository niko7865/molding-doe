import { describe, expect, it } from 'vitest'
import { GUIDE_STUDIES } from '../guide/info'
import { demoStudy } from '../study/demo'
import { createStudy } from '../study/schema'
import { fromDisplay } from '../study/units'
import { dashboardData } from './dashboard'
import { guideChecks, runChecks } from './measurementChecks'

describe('live measurement checks', () => {
  it('leaves normal demo readings, including deliberate changes across settings, alone', () => {
    const study = demoStudy()
    for (const { key } of GUIDE_STUDIES) expect(guideChecks(study, key)).toEqual([])
    for (const run of study.runs) expect(runChecks(study, run)).toEqual([])
  })

  it('checks started rows without flagging untouched schedules or skipped studies', () => {
    const study = createStudy('Mold')
    study.cavities = 2
    study.guide = {
      gateSeal: { rows: [{ time: 1, weight: null }, { time: 0, weight: 32, others: [null] }] },
      screwRecovery: { rows: [{ backPressure: 50, times: [null, null, null] }, { backPressure: 55, times: [2, 2, 20] }] },
      balance: { rows: [[null, null], [5, null]], series: [{ fill: 101, weights: [1, 1] }] },
      window: { temperature: 'melt', rows: [{ temp: null, hold: 0, outcome: 'good' }] },
    }
    expect(guideChecks(study, 'gateSeal')).toMatchObject([{ kind: 'blank', location: 'Row 2 · Cavity 2 weight' }])
    expect(guideChecks(study, 'screwRecovery')).toMatchObject([{ kind: 'outlier', location: 'Row 2 · Shot 3' }])
    expect(guideChecks(study, 'balance').map((c) => c.kind)).toEqual(['blank', 'range'])
    expect(guideChecks(study, 'window')).toMatchObject([{ kind: 'blank' }])
    study.guide.balance!.skipped = true
    expect(guideChecks(study, 'balance')).toEqual([])
  })

  it('uses pressure as displayed by the press and converts reported limits to the expected unit', () => {
    const study = createStudy('Hydraulic')
    study.machine = { name: 'Press', pressureDisplay: 'hydraulic', intensificationRatio: 10, maxInjectionPressure: fromDisplay(2000, 'pressure', 'metric') }
    study.guide = {
      pressureDrop: { rows: [{ segment: 'Gate', pressure: fromDisplay(2100, 'pressure', 'metric') }] },
      viscosity: { rows: [{ speed: 0, pressure: 100, fillTime: -1 }, { speed: null, pressure: null, fillTime: null }] },
    }
    expect(guideChecks(study, 'pressureDrop')[0].reason).toContain('2000 psi')
    expect(guideChecks(study, 'viscosity').map((c) => c.location)).toEqual(['Row 1 · Injection speed', 'Row 1 · Fill time'])
  })

  it('suggests units only when the alternate unit explains a large discrepancy', () => {
    const study = createStudy('Units')
    study.guide = { cooling: { label: 'Height', quantity: 'length', specLow: 25, specHigh: 25.8, rows: [{ time: 10, value: 1 }, { time: 12, value: 24.8 }] } }
    expect(guideChecks(study, 'cooling')).toMatchObject([{ kind: 'units', value: '1 mm' }])
    study.units = 'imperial'
    study.guide.cooling!.rows[0].value = fromDisplay(25.4, 'length', 'imperial')
    expect(guideChecks(study, 'cooling')[0].reason).toContain('field uses in')
  })

  it('compares shots separately per cavity and never changes the readings or flags inactive runs', () => {
    const study = demoStudy()
    const run = { ...study.runs[0], shotValues: { ...study.runs[0].shotValues, weight: [[38, 20], [38, 20], [380, 20]] } }
    const original = JSON.stringify(run)
    expect(runChecks(study, run)).toMatchObject([{ kind: 'outlier', location: 'Part weight · Shot 3 · Cavity 1' }])
    expect(JSON.stringify(run)).toBe(original)
    expect(runChecks(study, { ...run, archived: true })).toEqual([])
    expect(runChecks(study, { ...run, status: 'aborted' })).toEqual([])
    expect(dashboardData({ ...study, runs: [run] }).notices).toContainEqual(expect.objectContaining({ runId: run.id }))
  })
})
