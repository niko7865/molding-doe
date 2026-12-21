import { describe, expect, it } from 'vitest'
import { demoStudy } from './demo'
import { factorFromPreset } from './presets'
import { createStudy } from './schema'
import { buildSetupSheet } from './setupSheet'
import { fromDisplay } from './units'

describe('buildSetupSheet', () => {
  it('reconciles DOE targets over study settings and flags shifted rows on the demo study', () => {
    const demo = demoStudy()
    const sheet = buildSetupSheet(demo)
    expect(sheet.status).toBe('released')
    expect(sheet.draftReasons).toEqual([])
    expect(sheet.hasBackPage).toBe(true)
    expect(sheet.pressName).toBe('Press 7 (200 ton)')
    expect(sheet.pressureBasis).toBe('plastic')
    expect(sheet.updatedDate).toBe(demo.updatedAt.slice(0, 10))
    expect(sheet.signOff?.date).toBe('2026-10-20')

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

  it('keeps unsigned, open-checklist, stale, blank, and unconfirmed/failed DOE studies in draft', () => {
    const unsigned = createStudy('New mold')
    unsigned.qualification = { signOff: { approvedBy: 'NM', date: '2026-10-20' } }
    const blankSigned = buildSetupSheet(unsigned)
    expect(blankSigned.status).toBe('draft')
    expect(blankSigned.draftReasons).toContain('No process recorded')
    expect(blankSigned.hasBackPage).toBe(false)

    // Removed confirmation
    const noConf = demoStudy()
    noConf.analysis!.confirmation = undefined
    const noConfSheet = buildSetupSheet(noConf)
    expect(noConfSheet.status).toBe('draft')
    expect(noConfSheet.groups.flatMap((g) => g.rows).find((r) => r.id === 'melt')?.source).toContain('provisional')

    // Out-of-range confirmation
    const badConf = demoStudy()
    badConf.analysis!.confirmation!.values['dimension:mean'] = [80, 80, 80]
    const badConfSheet = buildSetupSheet(badConf)
    expect(badConfSheet.status).toBe('draft')
    expect(badConfSheet.draftReasons).toContain('Confirmation outside range')

    // Pending active run
    const pendingRun = demoStudy()
    pendingRun.runs.find((r) => !r.archived)!.status = 'pending'
    const pendingSheet = buildSetupSheet(pendingRun)
    expect(pendingSheet.status).toBe('draft')
    expect(pendingSheet.draftReasons).toContain('DOE runs pending')

    // Open checklist + changed design
    const stale = demoStudy()
    stale.qualification!.checklist![0].done = false
    stale.factors.pop()
    const staleSheet = buildSetupSheet(stale)
    expect(staleSheet.status).toBe('draft')
    expect(staleSheet.draftReasons).toContain('1 checklist item open')
    expect(staleSheet.draftReasons).toContain('Design changed')
    expect(staleSheet.notes.some((n) => n.includes('DOE targets withheld'))).toBe(true)
  }, 15000)

  it('computes tolerances at the printed optimum and suppresses failing zero-width limits', () => {
    const shifted = demoStudy()
    shifted.analysis!.tolerances = { setpoint: [0, 0, 1, 0], basis: 'pi95', alarmFraction: 0.5 }
    const baseline = buildSetupSheet(demoStudy())
    const s1 = buildSetupSheet(shifted)
    expect(s1.status).toBe('released')
    expect(s1.groups.flatMap((g) => g.rows).find((r) => r.id === 'hold-pressure')?.limit)
      .toBe(baseline.groups.flatMap((g) => g.rows).find((r) => r.id === 'hold-pressure')?.limit)

    const failing = demoStudy()
    failing.responses.find((r) => r.id === 'dimension')!.specHigh = 51
    const s2 = buildSetupSheet(failing)
    expect(s2.status).toBe('draft')
    expect(s2.draftReasons).toContain('Tolerance limits failing')
    expect(s2.groups.flatMap((g) => g.rows).find((r) => r.id === 'hold-pressure')?.alarm).toBe('—')
    expect(s2.notes.some((n) => n.includes('DOE tolerance limits unavailable'))).toBe(true)
  })

  it('handles target-only, one-sided, and tight-precision specs plus low moisture without crashing', () => {
    const s = demoStudy()
    s.units = 'imperial'
    s.material!.maxMoisture = 0.005
    const dim = s.responses.find((r) => r.id === 'dimension')!
    dim.target = 25.4
    dim.specLow = 25.375
    dim.specHigh = 25.425
    s.responses.push(
      { id: 'targetOnly', name: 'Target only', kind: 'continuous', quantity: 'length', perCavity: false, target: 10 },
      { id: 'lowOnly', name: 'Low only', kind: 'continuous', quantity: 'mass', perCavity: false, specLow: 5 },
      { id: 'highOnly', name: 'High only', kind: 'continuous', quantity: 'mass', perCavity: false, specHigh: 10.008, target: 10.002 },
    )
    const sheet = buildSetupSheet(s)
    expect(sheet.material?.maxMoisture).toBe('0.005%')
    const dimSpec = sheet.specs.find((x) => x.label === 'Boss height')!
    expect(dimSpec.target).toBe('1.000 in')
    expect(dimSpec.spec).toBe('0.999–1.001 in')
    expect(sheet.specs.find((x) => x.label === 'Target only')?.spec).toBe('—')
    expect(sheet.specs.find((x) => x.label === 'Low only')?.spec).toContain('≥')
    expect(sheet.specs.find((x) => x.label === 'High only')?.spec).toContain('≤')
    expect(sheet.specs.find((x) => x.label === 'High only')?.target).not.toBe(
      sheet.specs.find((x) => x.label === 'High only')?.spec.replace(/^≤\s*/, ''),
    )
  })

  it('deduplicates screw_rpm, skips varied settings, checks every water circuit, and handles hydraulic/missing presses', () => {
    // Missing press & null recovery rpm
    const noPress = createStudy('No press')
    noPress.machine = null
    noPress.guide = {
      window: {
        temperature: 'melt',
        rows: [],
        settings: {
          hold: fromDisplay(8000, 'pressure', 'imperial'),
          nozzle: fromDisplay(440, 'temperature', 'imperial'),
          moldMoving: fromDisplay(140, 'temperature', 'imperial'),
        },
      },
      screwRecovery: { rpm: undefined, maxRange: 1, rows: [{ backPressure: 100, times: [4, 4.1, 4] }] },
    }
    const npSheet = buildSetupSheet(noPress)
    expect(npSheet.pressureBasis).toBe('unknown')
    expect(npSheet.pressReadoutLabel).toContain('basis unspecified')
    expect(npSheet.groups.flatMap((g) => g.rows).some((r) => r.id === 'hold-pressure' || r.id === 'setting-hold' || r.id === 'setting-nozzle')).toBe(false)
    expect(npSheet.groups.flatMap((g) => g.rows).find((r) => r.id === 'setting-moldMoving')?.source).toBe('Process window')
    expect(npSheet.groups.flatMap((g) => g.rows).some((r) => r.target.includes('null'))).toBe(false)

    // Hydraulic with ratio & missing ratio
    const hyd = createStudy('Hydraulic')
    hyd.cavities = 1
    hyd.units = 'imperial'
    hyd.machine = { name: 'Press 3', pressureDisplay: 'hydraulic', intensificationRatio: 10 }
    hyd.qualification = {
      waterLines: [{ id: 'w1', half: 'moving', circuit: 'M1', portIn: 'A1', portOut: 'A2', flowRate: 3.785411784 }],
    }
    const hydSheet = buildSetupSheet(hyd)
    expect(hydSheet.pressReadoutLabel).toContain('10:1')
    expect(hydSheet.waterLines[0].flow).toBe('1 gpm')

    hyd.machine = { name: 'Press 3', pressureDisplay: 'hydraulic' }
    const noRatio = buildSetupSheet(hyd)
    expect(noRatio.pressReadoutLabel).toContain('ratio missing')
    expect(noRatio.notes.some((n) => n.includes('intensification ratio is missing'))).toBe(true)

    // Mismatch on later water circuits still warns when circuit 1 matches DOE mold_temp
    const wm = demoStudy()
    wm.qualification!.waterLines![0].supplyTemp = fromDisplay(158.77, 'temperature', 'imperial')
    const wmSheet = buildSetupSheet(wm)
    expect(wmSheet.notes.some((n) => n.includes('M2') && n.includes('temp map target'))).toBe(true)

    // Single screw speed row when DOE includes screw_rpm
    const rpmStudy = demoStudy()
    const rpmFactor = { ...factorFromPreset('screw_rpm'), low: 60, high: 90 }
    rpmStudy.factors.push(rpmFactor)
    rpmStudy.design!.factorIds.push(rpmFactor.id)
    rpmStudy.analysis!.optimum!.push(0) // 75 rpm
    for (const r of rpmStudy.runs) r.settings[rpmFactor.id] = 75
    const rpmSheet = buildSetupSheet(rpmStudy)
    const rpmRows = rpmSheet.groups.flatMap((g) => g.rows).filter((r) => r.label === 'Screw speed')
    expect(rpmRows).toHaveLength(1)
    expect(rpmRows[0].target).toBe('75 rpm')
    expect(rpmRows[0].note).toContain('90 rpm')
  })
})
