import { describe, expect, it } from 'vitest'
import { demoStudy } from './demo'
import { createStudy } from './schema'
import { buildSetupSheet } from './setupSheet'

describe('buildSetupSheet', () => {
  it('reconciles DOE targets over study settings and flags shifted rows on the demo study', () => {
    const demo = demoStudy()
    const sheet = buildSetupSheet(demo)
    expect(sheet.status).toBe('released')
    expect(sheet.draftReasons).toEqual([])
    expect(sheet.hasBackPage).toBe(true)
    expect(sheet.pressName).toBe('Press 7 (200 ton)')
    expect(sheet.pressureBasis).toBe('plastic')

    const allRows = sheet.groups.flatMap((g) => g.rows)
    const melt = allRows.find((r) => r.id === 'melt')!
    expect(melt.target).toBe('450 °F')
    expect(melt.source).toBe('DOE')
    expect(melt.shifted).toBe(true)
    expect(melt.note).toContain('465 °F')

    const mold = allRows.find((r) => r.id === 'mold')!
    expect(mold.source).toBe('DOE')
    expect(mold.shifted).toBe(true)
    expect(mold.note).toContain('140 °F')

    const holdTime = allRows.find((r) => r.id === 'hold-time')!
    expect(holdTime.source).toBe('DOE + Gate seal')
    expect(holdTime.limitNote).toBe('min: gate seal')

    const back = allRows.find((r) => r.id === 'back-pressure')!
    expect(back.target).toBe('800 psi')
    expect(back.shifted).toBe(true)
    expect(back.note).toContain('100 psi')

    expect(sheet.notes.some((n) => n.includes('mold temp target mismatch'))).toBe(true)
    expect(sheet.benchmarks.map((b) => b.label)).toEqual([
      'Target fill time',
      'Gate seal time',
      'Cavity balance',
      'Recovery time',
      'Full shot weight',
    ])
    expect(sheet.specs.map((s) => s.label)).toEqual(['Part weight', 'Boss height', 'Flash (rating 1–5)'])
  })

  it('marks unsigned, open-checklist, or stale studies as draft with clear reasons', () => {
    const unsigned = createStudy('New mold')
    const s1 = buildSetupSheet(unsigned)
    expect(s1.status).toBe('draft')
    expect(s1.draftReasons).toContain('Unsigned')
    expect(s1.hasBackPage).toBe(false)

    const demo = demoStudy()
    demo.qualification!.checklist![0].done = false
    demo.factors.pop()
    const s2 = buildSetupSheet(demo)
    expect(s2.status).toBe('draft')
    expect(s2.draftReasons).toContain('1 checklist item open')
    expect(s2.draftReasons).toContain('Design changed')
    expect(s2.notes.some((n) => n.includes('DOE targets withheld'))).toBe(true)
  })

  it('omits single-cavity balance benchmark, formats imperial water flow, and labels hydraulic pressure basis', () => {
    const s = createStudy('Single cavity')
    s.cavities = 1
    s.units = 'imperial'
    s.machine = { name: 'Press 3', pressureDisplay: 'hydraulic', intensificationRatio: 10 }
    s.guide = {
      balance: { rows: [[10]], skipped: false },
      screwRecovery: { rpm: 60, maxRange: 1, rows: [{ backPressure: 100, times: [4, 4.1, 4] }] },
    }
    s.qualification = {
      waterLines: [{ id: 'w1', half: 'moving', circuit: 'M1', portIn: 'A1', portOut: 'A2', flowRate: 3.785411784 }],
    }
    const sheet = buildSetupSheet(s)
    expect(sheet.pressureBasis).toBe('hydraulic')
    expect(sheet.pressReadoutLabel).toContain('hydraulic')
    expect(sheet.benchmarks.some((b) => b.label === 'Cavity balance')).toBe(false)
    expect(sheet.hasBackPage).toBe(true)
    expect(sheet.waterLines[0].flow).toBe('1 gpm')
  })
})
