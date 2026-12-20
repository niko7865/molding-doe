import { describe, expect, it } from 'vitest'
import { demoStudy } from '../study/demo'
import { createStudy } from '../study/schema'
import { dashboardData } from './dashboard'

describe('study dashboard', () => {
  it('shows an empty project without invented suggestions or DOE progress', () => {
    const data = dashboardData(createStudy('Blank'))
    expect(data.done).toBe(0)
    expect(data.studies).toHaveLength(7)
    expect(data.settings).toEqual([])
    expect(data.nextStudy?.key).toBe('viscosity')
    expect(data.doe).toBe(false)
    expect(data.signed).toBe(false)
  })

  it('links the demo results to their sources and respects display units', () => {
    const study = demoStudy()
    const data = dashboardData(study)
    expect(data.done).toBe(7)
    expect(data.nextStudy).toBeUndefined()
    expect(data.settings).toContainEqual({ label: 'Hold time', value: '6 s', source: 'gateSeal' })
    expect(data.settings.find((s) => s.source === 'viscosity')?.value).toMatch(/mm\/s$/)
    expect(data.notices.some((n) => n.target === 'viscosity')).toBe(true)
    expect(data.finished).toBe(data.runs.length)
    expect(data.signed).toBe(true)
    expect(data.confirmed).toBe(true)
    const imperial = dashboardData({ ...study, units: 'imperial' })
    expect(imperial.settings.find((s) => s.source === 'viscosity')?.value).toMatch(/in\/s$/)
  })

  it('counts skipped and incomplete work separately and ignores inactive runs', () => {
    const study = demoStudy()
    const data = dashboardData({
      ...study, doe: false,
      guide: {
        ...study.guide,
        viscosity: { ...study.guide!.viscosity!, skipped: true },
        cooling: { ...study.guide!.cooling!, rows: [{ time: 6, value: null }] },
      },
    })
    expect([data.done, data.skipped, data.nextStudy?.key]).toEqual([5, 1, 'cooling'])
    expect(data.settings.some((s) => s.source === 'viscosity' || s.source === 'cooling')).toBe(false)
    expect(data.notices.some((n) => n.target === 'viscosity')).toBe(false)
    expect(data.runs).toHaveLength(0)
  })

  it('distinguishes archived runs, missing readings and partial confirmation data', () => {
    const study = demoStudy()
    const runs = study.runs.map((run, i) => i < 2 ? { ...run, status: 'pending' as const, archived: i === 0 } : run)
    const measured = runs[2]
    const grid = measured.shotValues!.weight
    runs[2] = { ...measured, shotValues: { ...measured.shotValues, weight: [[null, ...grid[0].slice(1)], ...grid.slice(1)] } }
    const analysis = { ...study.analysis!, confirmation: { runs: 3, values: { 'weight:mean': [38, null, null] } } }
    const data = dashboardData({ ...study, runs, analysis })
    expect(data.pending?.id).toBe(runs[1].id)
    expect(data.confirmed).toBe(false)
    expect(data.notices.some((n) => n.target === 'run')).toBe(true)
  })

  it('keeps invalid limits out of suggestions and flags incomplete press setup', () => {
    const study = demoStudy()
    const data = dashboardData({
      ...study,
      machine: { name: 'Hydraulic', pressureDisplay: 'hydraulic' },
      guide: { ...study.guide, cooling: { ...study.guide!.cooling!, specLow: 54, specHigh: 52 } },
    })
    expect(data.settings.some((s) => s.source === 'cooling' || s.source === 'viscosity')).toBe(false)
    expect(data.notices.map((n) => n.target)).toEqual(expect.arrayContaining(['press', 'cooling']))
  })
})
