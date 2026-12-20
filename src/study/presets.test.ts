import { describe, expect, it } from 'vitest'
import { checkMachineLimits, checkPressSizing, factorFromPreset, shotsInBarrel } from './presets'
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

describe('shotsInBarrel', () => {
  it('divides max shot volume by shot volume and returns undefined for missing or non-positive values', () => {
    expect(shotsInBarrel(25, 100)).toBe(4)
    expect(shotsInBarrel(40, 100)).toBeCloseTo(2.5, 6)
    expect(shotsInBarrel(undefined, 100)).toBeUndefined()
    expect(shotsInBarrel(25, undefined)).toBeUndefined()
    expect(shotsInBarrel(0, 100)).toBeUndefined()
    expect(shotsInBarrel(-10, 100)).toBeUndefined()
    expect(shotsInBarrel(25, 0)).toBeUndefined()
  })
})

describe('checkPressSizing', () => {
  it('checks shot volume against 20–80% capacity and reports shots in barrel', () => {
    const base = { ...createStudy('shot'), machine: { name: 'P1', maxShotVolume: 100 } }
    expect(checkPressSizing({ ...base, shotVolume: 15 }).shot?.verdict).toBe('low')
    expect(checkPressSizing({ ...base, shotVolume: 50 }).shot?.verdict).toBe('ok')
    expect(checkPressSizing({ ...base, shotVolume: 50 }).shot?.shotsInBarrel).toBe(2)
    expect(checkPressSizing({ ...base, shotVolume: 85 }).shot?.verdict).toBe('high')
    expect(checkPressSizing({ ...base, shotVolume: 110 }).shot?.verdict).toBe('over')
  })

  it('computes melt residence time from shots in barrel and cycle time', () => {
    const base = { ...createStudy('res'), machine: { name: 'P1', maxShotVolume: 100 }, shotVolume: 20, cycleTime: 30 }
    // 100 / 20 = 5 shots in barrel; 5 * 30 s = 150 s = 2.5 min.
    const noMax = checkPressSizing(base)
    expect(noMax.shot?.shotsInBarrel).toBe(5)
    expect(noMax.residence).toEqual({ shotsInBarrel: 5, cycleTime: 30, minutes: 2.5, verdict: 'ok' })

    const withinMax = checkPressSizing({ ...base, material: { name: 'ABS', maxResidence: 2.5 } })
    expect(withinMax.residence).toEqual({ shotsInBarrel: 5, cycleTime: 30, minutes: 2.5, maxMinutes: 2.5, verdict: 'ok' })

    const overMax = checkPressSizing({ ...base, material: { name: 'ABS', maxResidence: 2 } })
    expect(overMax.residence).toEqual({ shotsInBarrel: 5, cycleTime: 30, minutes: 2.5, maxMinutes: 2, verdict: 'over' })

    expect(checkPressSizing({ ...base, cycleTime: undefined }).residence).toBeUndefined()
    expect(checkPressSizing({ ...base, shotVolume: undefined }).residence).toBeUndefined()
    expect(checkPressSizing({ ...base, machine: { name: 'P1' } }).residence).toBeUndefined()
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

  it('converts hydraulic hold pressure with the intensification ratio before the clamp estimate', () => {
    const s = {
      ...createStudy('hydraulic'),
      doe: true,
      projectedArea: fromDisplay(10, 'area', 'imperial'),
      machine: { name: 'P2', pressureDisplay: 'hydraulic' as const, intensificationRatio: 10, clampForce: fromDisplay(35, 'force', 'imperial') },
      factors: [{ ...factorFromPreset('hold_pressure'), low: fromDisplay(400, 'pressure', 'imperial'), high: fromDisplay(600, 'pressure', 'imperial') }],
    }
    const res = checkPressSizing(s)
    expect(res.clamp?.displayedPressure).toBeCloseTo(fromDisplay(600, 'pressure', 'imperial'), 6)
    expect(res.clamp?.pressure).toBeCloseTo(fromDisplay(6000, 'pressure', 'imperial'), 6)
    expect(res.clamp?.requiredForce).toBeCloseTo(fromDisplay(30, 'force', 'imperial'), 4)
    const noRatio = checkPressSizing({ ...s, machine: { ...s.machine, intensificationRatio: undefined } })
    expect(noRatio.clamp).toBeUndefined()
    expect(noRatio.needsRatio).toBe(true)
  })

  it('applies the ratio in the DOE clamp check but compares setpoints with the displayed max', () => {
    const hold = factorFromPreset('hold_pressure')
    const machine = { name: 'P2', pressureDisplay: 'hydraulic' as const, intensificationRatio: 10, maxInjectionPressure: fromDisplay(2000, 'pressure', 'imperial'), clampForce: fromDisplay(25, 'force', 'imperial') }
    const v = checkMachineLimits([hold], { [hold.id]: fromDisplay(600, 'pressure', 'imperial') }, machine, fromDisplay(10, 'area', 'imperial'))
    expect(v.map((x) => x.limitName)).toEqual(['clampForce'])
    expect(v[0].value).toBeCloseTo(fromDisplay(30, 'force', 'imperial'), 4)
  })
})

describe('maxPressure', () => {
  it('turns a hydraulic max into plastic pressure, and is unknown without a ratio', async () => {
    const { maxPressure } = await import('../guide/info')
    const base = createStudy('max')
    expect(maxPressure({ ...base, machine: { name: 'P', maxInjectionPressure: 1500 } })).toBe(1500)
    expect(maxPressure({ ...base, machine: { name: 'P', pressureDisplay: 'hydraulic', intensificationRatio: 10, maxInjectionPressure: 150 } })).toBe(1500)
    expect(maxPressure({ ...base, machine: { name: 'P', pressureDisplay: 'hydraulic', maxInjectionPressure: 150 } })).toBeUndefined()
  })
})
