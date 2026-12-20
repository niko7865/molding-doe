import { describe, expect, it } from 'vitest'
import { demoStudy } from './demo'
import { applyDesign, defaultDraft, previewDesign } from './design'
import { factorFromPreset } from './presets'
import { createStudy, type Study } from './schema'
import { computeMonitoringLimits, computeProcessTolerances, moldingConstraintsFor } from './tolerances'

function linearStudy(opts: { noiseAmp?: number; specHalfWidth?: number; htc?: boolean } = {}): Study {
  const noiseAmp = opts.noiseAmp ?? 0.01
  const hw = opts.specHalfWidth ?? 1.0
  const mold = { ...factorFromPreset('mold_temp'), low: 40, high: 60, hardToChange: Boolean(opts.htc) }
  const hold = { ...factorFromPreset('hold_pressure'), low: 400, high: 600 }
  let s: Study = {
    ...createStudy('tol'),
    cavities: 1,
    factors: [mold, hold],
    responses: [
      { id: 'dim', name: 'Dimension', kind: 'continuous', quantity: 'none', perCavity: false, specLow: 10 - hw, specHigh: 10 + hw },
      { id: 'peak', name: 'Peak pressure', kind: 'continuous', quantity: 'none', perCavity: false, monitored: true },
    ],
  }
  const draft = { ...defaultDraft(2), type: 'full-factorial' as const, centerPoints: 2, replicates: 2, shotsPerRun: 1, seed: 3 }
  s = applyDesign(s, draft, previewDesign(s, draft))
  s.runs = s.runs.map((r, i) => {
    const [a, b] = r.coded!
    const noise = ((i % 3) - 1) * noiseAmp
    const dim = 10 + 1.0 * a + 0.5 * b + noise
    const peak = 1000 + 20 * a + 10 * b + 0.2 * noise
    return { ...r, status: 'done', results: { dim: [dim], peak: [peak] } }
  })
  return s
}

describe('process tolerances and alarm limits', () => {
  it('finds exact linear bounds on model mean and applies alarm fraction', () => {
    const s = linearStudy({ noiseAmp: 0, specHalfWidth: 0.5 })
    const r50 = computeProcessTolerances(s, { setpoint: [0, 0], basis: 'mean', alarmFraction: 0.5 })
    expect(r50.setpointOk).toBe(true)
    // Factor A: slope = 1.0, spec = [9.5, 10.5] -> coded [-0.5, +0.5] -> [45, 55] °C
    const fA = r50.factors[0]
    expect(fA.low).toBeCloseTo(45, 3)
    expect(fA.high).toBeCloseTo(55, 3)
    expect(fA.alarmLow).toBeCloseTo(47.5, 3)
    expect(fA.alarmHigh).toBeCloseTo(52.5, 3)
    expect(fA.limitingLow).toBe('Dimension')
    expect(fA.limitingHigh).toBe('Dimension')

    // Factor B: slope = 0.5, spec = [9.5, 10.5] -> reaches full coded range [-1, +1] -> [400, 600] bar
    const fB = r50.factors[1]
    expect(fB.clippedLow).toBe(true)
    expect(fB.clippedHigh).toBe(true)

    const r75 = computeProcessTolerances(s, { setpoint: [0, 0], basis: 'mean', alarmFraction: 0.75 })
    expect(r75.factors[0].alarmLow).toBeCloseTo(46.25, 3)
    expect(r75.factors[0].alarmHigh).toBeCloseTo(53.75, 3)
  })

  it('narrows tolerances under PI and flags when the PI at setpoint already exceeds spec', () => {
    const noisy = linearStudy({ noiseAmp: 0.25, specHalfWidth: 1.0 })
    const mean = computeProcessTolerances(noisy, { setpoint: [0, 0], basis: 'mean' })
    const pi95 = computeProcessTolerances(noisy, { setpoint: [0, 0], basis: 'pi95' })
    expect(mean.setpointOk).toBe(true)
    expect(pi95.factors[0].plus).toBeLessThan(mean.factors[0].plus)

    const tooTight = linearStudy({ noiseAmp: 0.5, specHalfWidth: 0.4 })
    const fail = computeProcessTolerances(tooTight, { setpoint: [0, 0], basis: 'pi95' })
    expect(fail.setpointOk).toBe(false)
    expect(fail.failingAtSetpoint).toEqual(['Dimension'])
  })

  it('uses the REML split-plot predictor when hard-to-change factors are present', () => {
    const s = linearStudy({ noiseAmp: 0.05, specHalfWidth: 0.8, htc: true })
    const res = computeProcessTolerances(s, { setpoint: [0, 0], basis: 'pi95' })
    expect(res.specResponses[0].analysis.splitPlot?.ok).toBe(true)
    expect(res.setpointOk).toBe(true)
    expect(res.factors[0].plus).toBeGreaterThan(0)
  })

  it('computes monitoring limits and R² for positive and negative correlations', () => {
    const s = linearStudy({ noiseAmp: 0, specHalfWidth: 0.5 })
    const pos = computeMonitoringLimits(s, 'peak')
    expect(pos).toHaveLength(1)
    expect(pos[0].rSquared).toBeCloseTo(1, 3)
    // dim = 10 + (peak - 1000)/20 -> spec [9.5, 10.5] maps to [990, 1010]
    expect(pos[0].limitLow).toBeCloseTo(990, 1)
    expect(pos[0].limitHigh).toBeCloseTo(1010, 1)

    const negStudy: Study = {
      ...s,
      runs: s.runs.map((r) => ({
        ...r,
        results: { ...r.results, peak: [2000 - (r.results.peak[0] ?? 0)] },
      })),
    }
    const neg = computeMonitoringLimits(negStudy, 'peak')
    expect(neg[0].slope).toBeLessThan(0)
    expect(neg[0].limitLow!).toBeLessThan(neg[0].limitHigh!)
    expect(neg[0].limitLow).toBeCloseTo(990, 1)
    expect(neg[0].limitHigh).toBeCloseTo(1010, 1)
  })

  it('keeps monitoring limits inside the line crossings by the prediction interval when there is scatter', () => {
    const s = linearStudy({ noiseAmp: 0.1, specHalfWidth: 0.5 })
    // Scatter that the monitored output does not explain, so the part-vs-peak fit has residual error.
    s.runs = s.runs.map((r, i) => ({ ...r, results: { ...r.results, dim: [(r.results.dim[0] ?? 0) + (i % 2 ? 0.08 : -0.08)] } }))
    const [m] = computeMonitoringLimits(s, 'peak')
    expect(m.noMargin).toBe(false)
    expect(m.limitLow!).toBeGreaterThan(m.meanLimitLow!)
    expect(m.limitHigh!).toBeLessThan(m.meanLimitHigh!)

    // A spec narrower than the scatter leaves no monitoring window at all.
    const tight: Study = { ...s, responses: s.responses.map((r) => (r.id === 'dim' ? { ...r, specLow: 9.95, specHigh: 10.05 } : r)) }
    const [none] = computeMonitoringLimits(tight, 'peak')
    expect(none.noMargin).toBe(true)
    expect(none.limitLow).toBeNull()

    // One-sided upper spec below all observed values still finds a valid PI-safe upper limit when slope outpaces PI growth.
    const oneSided: Study = { ...s, responses: s.responses.map((r) => (r.id === 'dim' ? { ...r, specLow: undefined, specHigh: 8.0 } : r)) }
    const [upper] = computeMonitoringLimits(oneSided, 'peak')
    expect(upper.noMargin).toBe(false)
    expect(upper.limitLow).toBeNull()
    expect(upper.limitHigh).not.toBeNull()
    expect(upper.limitHigh!).toBeLessThan(upper.meanLimitHigh!)
  })

  it('checks every cavity, so one cavity drifting out of spec limits the tolerance even when the mean is in', () => {
    let s = linearStudy({ noiseAmp: 0, specHalfWidth: 0.5 })
    s = { ...s, cavities: 2, responses: s.responses.map((r) => (r.id === 'dim' ? { ...r, perCavity: true } : r)) }
    // Cavity 2 runs 0.2 heavier, cavity 1 0.2 lighter: the mean follows dim = 10 + a + 0.5b exactly.
    s.runs = s.runs.map((r) => {
      const v = r.results.dim[0]!
      return { ...r, results: { ...r.results, dim: [v - 0.2, v + 0.2] } }
    })
    const res = computeProcessTolerances(s, { setpoint: [0, 0], basis: 'mean' })
    const fA = res.factors[0]
    // Mean alone would allow coded ±0.5 (45–55 °C); cavity 2 hits 10.5 at +0.3 and cavity 1 hits 9.5 at -0.3.
    expect(fA.high).toBeCloseTo(53, 2)
    expect(fA.low).toBeCloseTo(47, 2)
    expect(fA.limitingHigh).toBe('Dimension, cavity 2')
    expect(fA.limitingLow).toBe('Dimension, cavity 1')
  })

  it('tightens hold time tolerance using the gate seal study on the demo study', () => {
    const demo = demoStudy()
    const res = computeProcessTolerances(demo, { basis: 'mean' })
    const holdTime = res.factors.find((ft) => ft.factor.preset === 'hold_time')!
    expect(holdTime.low).toBeGreaterThanOrEqual(6 - 1e-6)
    expect(holdTime.limitingLow).toBe('Gate seal study')
    expect(holdTime.clippedLow).toBe(false)
    expect(holdTime.alarmLow).toBeGreaterThanOrEqual(holdTime.low - 1e-9)
    expect(holdTime.alarmHigh).toBeLessThanOrEqual(holdTime.high + 1e-9)
  })

  it('uses the pack and hold step for the hold-time minimum only when the gate never seals and the step is bracketed', () => {
    const demo = demoStudy()
    const rising = [1, 2, 3, 4, 5, 6].map((time) => ({ time, weight: 10 + time * 0.1 }))
    const packHold = {
      packPressure: 8000,
      packTime: 5,
      packOnlyWeight: 11.1,
      pressureRows: [],
      timeRows: [10, 5, 4, 3, 2].map((time, i) => ({ time, weight: [11.1, 11.1, 11.1, 11.1, 11.08][i] })),
    }
    const withGate = (gs: object): Study => ({ ...demo, guide: { ...demo.guide, gateSeal: { ...demo.guide!.gateSeal!, rows: rising, ...gs } } })
    const holdTime = factorFromPreset('hold_time')

    expect(moldingConstraintsFor(withGate({ packHold }), holdTime)).toMatchObject({ min: 3, minSource: 'Pack and hold step (hold stage)' })
    // Still rising with no pack and hold step: no seal time to hold past, so no minimum.
    expect(moldingConstraintsFor(withGate({ packHold: undefined }), holdTime)).toEqual({})
    // The shortest hold time tested still held the weight, so the real minimum is lower and unknown.
    const unbracketed = { ...packHold, timeRows: [{ time: 5, weight: 11.12 }, { time: 4, weight: 11.1 }] }
    expect(moldingConstraintsFor(withGate({ packHold: unbracketed }), holdTime)).toEqual({})
    // Valve gates have no hold phase.
    expect(moldingConstraintsFor(withGate({ packHold, gate: 'valve' }), holdTime)).toEqual({})
  })

  it('applies molding study and material datasheet constraints and ignores skipped studies', () => {
    const demo = demoStudy()
    const coolingFactor = factorFromPreset('cooling_time')
    const speedFactor = factorFromPreset('injection_speed')
    const backFactor = factorFromPreset('back_pressure')
    const holdPressFactor = factorFromPreset('hold_pressure')
    const meltFactor = factorFromPreset('melt_temp')

    expect(moldingConstraintsFor(demo, coolingFactor).minSource).toBe('Cooling time study')
    expect(moldingConstraintsFor(demo, speedFactor).minSource).toBe('Viscosity curve')
    expect(moldingConstraintsFor(demo, backFactor).minSource).toBe('Screw recovery study')
    expect(moldingConstraintsFor(demo, holdPressFactor)).toMatchObject({ minSource: 'Process window', maxSource: 'Process window' })
    expect(moldingConstraintsFor(demo, meltFactor)).toMatchObject({ min: demo.factors[0].low, max: demo.factors[0].high })

    const skipped: Study = {
      ...demo,
      guide: {
        ...demo.guide,
        gateSeal: { ...demo.guide!.gateSeal!, skipped: true },
      },
    }
    expect(moldingConstraintsFor(skipped, factorFromPreset('hold_time'))).toEqual({})

    // Setpoint below gate seal minimum warns and keeps alarm limits inside [low, high].
    const lowSp = computeProcessTolerances(demo, { basis: 'mean', setpoint: [0, 0, -0.5, 0] })
    expect(lowSp.constraintWarnings.some((w) => w.includes('Hold time') && w.includes('Gate seal study'))).toBe(true)
    const ht = lowSp.factors.find((ft) => ft.factor.preset === 'hold_time')!
    expect(ht.alarmLow).toBeGreaterThanOrEqual(ht.low - 1e-9)
    expect(ht.alarmHigh).toBeLessThanOrEqual(ht.high + 1e-9)
  })
})
