import { describe, expect, it } from 'vitest'
import { checkMachineLimits, checkPressSizing, factorFromPreset } from './presets'
import { createStudy } from './schema'
import { fromDisplay } from './units'

describe('checkMachineLimits', () => {
  const speed = factorFromPreset('injection_speed')
  const hold = factorFromPreset('hold_pressure')
  const melt = factorFromPreset('melt_temp')
  const factors = [speed, hold, melt]

  it('flags setpoints above the press limits', () => {
    const v = checkMachineLimits(
      factors,
      { [speed.id]: 150, [hold.id]: 1500, [melt.id]: 400 },
      { name: 'Press 7', maxInjectionSpeed: 120, maxInjectionPressure: 2000 },
    )
    expect(v).toEqual([{ factorId: speed.id, factorName: 'Injection speed', value: 150, limit: 120, limitName: 'maxInjectionSpeed' }])
  })

  it('checks hold pressure against clamp force when projectedArea is set', () => {
    const area10in2 = fromDisplay(10, 'area', 'imperial')
    const p6000psi = fromDisplay(6000, 'pressure', 'imperial')
    const clamp25t = fromDisplay(25, 'force', 'imperial')
    const v = checkMachineLimits(
      factors,
      { [speed.id]: 80, [hold.id]: p6000psi, [melt.id]: 230 },
      { name: 'Press 7', clampForce: clamp25t },
      area10in2,
    )
    expect(v).toHaveLength(1)
    expect(v[0].limitName).toBe('clampForce')
    expect(v[0].value).toBeCloseTo(fromDisplay(30, 'force', 'imperial'), 4)
  })

  it('skips limits the profile leaves blank, and runs with no machine', () => {
    expect(checkMachineLimits(factors, { [speed.id]: 999 }, { name: 'Press 7' })).toEqual([])
    expect(checkMachineLimits(factors, { [speed.id]: 999 }, null)).toEqual([])
  })

  it('marks mold temperature as hard to change', () => {
    expect(factorFromPreset('mold_temp').hardToChange).toBe(true)
    expect(() => factorFromPreset('nope')).toThrow()
  })
})

describe('checkPressSizing', () => {
  it('checks shot volume against 20–80% capacity', () => {
    const base = { ...createStudy('shot'), machine: { name: 'P1', maxShotVolume: 100 } }
    expect(checkPressSizing({ ...base, shotVolume: 15 }).shot?.verdict).toBe('low')
    expect(checkPressSizing({ ...base, shotVolume: 50 }).shot?.verdict).toBe('ok')
    expect(checkPressSizing({ ...base, shotVolume: 85 }).shot?.verdict).toBe('high')
    expect(checkPressSizing({ ...base, shotVolume: 110 }).shot?.verdict).toBe('over')
  })

  it('checks clamp tonnage using 10 in² × 6,000 psi = 30 US tons', () => {
    const s = {
      ...createStudy('clamp'),
      doe: true,
      projectedArea: fromDisplay(10, 'area', 'imperial'),
      machine: { name: 'P1', clampForce: fromDisplay(35, 'force', 'imperial') },
      factors: [{ ...factorFromPreset('hold_pressure'), low: fromDisplay(4000, 'pressure', 'imperial'), high: fromDisplay(6000, 'pressure', 'imperial') }],
    }
    const res = checkPressSizing(s)
    expect(res.clamp?.pressureSource).toBe('max DOE hold pressure')
    expect(res.clamp?.requiredForce).toBeCloseTo(fromDisplay(30, 'force', 'imperial'), 4)
    expect(res.clamp?.verdict).toBe('tight')
    expect(checkPressSizing({ ...s, machine: { name: 'P1', clampForce: fromDisplay(25, 'force', 'imperial') } }).clamp?.verdict).toBe('over')
    expect(checkPressSizing({ ...s, machine: { name: 'P1', clampForce: fromDisplay(50, 'force', 'imperial') } }).clamp?.verdict).toBe('ok')
  })

  it('applies the intensification ratio to hold pressure recorded on the molding studies', () => {
    const base = {
      ...createStudy('recorded'),
      projectedArea: fromDisplay(10, 'area', 'imperial'),
      machine: { name: 'P1', clampForce: fromDisplay(100, 'force', 'imperial') },
    }
    const hydraulic = fromDisplay(1000, 'pressure', 'imperial')
    // A 10:1 press showing 1,000 psi hydraulic is 10,000 psi plastic: 10 in² × 10,000 psi = 50 US tons.
    const withRatio = { ...base, guide: { viscosity: { ratio: 10, rows: [] }, gateSeal: { settings: { hold: hydraulic }, rows: [] } } }
    const res = checkPressSizing(withRatio)
    expect(res.clamp?.pressureSource).toBe('recorded hold pressure')
    expect(res.clamp?.requiredForce).toBeCloseTo(fromDisplay(50, 'force', 'imperial'), 4)
    // Without a known ratio the press reading is not trusted; the typical cavity pressure is used.
    const noRatio = { ...base, guide: { gateSeal: { settings: { hold: hydraulic }, rows: [] } } }
    expect(checkPressSizing(noRatio).clamp?.pressureSource).toBe('typical 5,000 psi cavity pressure')
  })
})
