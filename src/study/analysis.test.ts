import { describe, expect, it } from 'vitest'
import { analyzeSeries, confirmStudy, decode, designRegion, optimizeStudy, seriesData, seriesList } from './analysis'
import { applyDesign, createCustomRun, defaultDraft, previewDesign } from './design'
import { factorFromPreset } from './presets'
import { createStudy, type Study } from './schema'
import { setShotValues } from './shots'

const noise = (i: number) => (((i * 7919) % 13) - 6) / 100 // deterministic, roughly ±0.06

function runStudy(type: 'full-factorial' | 'central-composite', fill: (x: number[], cavity: number, i: number) => number | null): Study {
  let s: Study = {
    ...createStudy('test'),
    cavities: 2,
    factors: [factorFromPreset('melt_temp'), factorFromPreset('hold_pressure')],
    responses: [
      { id: 'w', name: 'Weight', kind: 'continuous', quantity: 'mass', perCavity: true },
      { id: 'f', name: 'Flash', kind: 'passfail', quantity: 'none', shots: 10, perCavity: false },
    ],
  }
  const draft = { ...defaultDraft(2), type, alpha: type === 'central-composite' ? ('rotatable' as const) : undefined, centerPoints: 3, replicates: type === 'full-factorial' ? 2 : 1, shotsPerRun: 1, seed: 5 }
  s = applyDesign(s, draft, previewDesign(s, draft))
  s.runs = s.runs.map((r, i) => ({
    ...r,
    status: 'done',
    results: { w: [fill(r.coded!, 0, i), fill(r.coded!, 1, i)], f: [Math.max(0, Math.min(10, Math.round(3 + 3 * r.coded![1])))] },
  }))
  return s
}

describe('analysis glue', () => {
  it('lists cavity summaries and single cavities as series', () => {
    const s = runStudy('full-factorial', () => 1)
    expect(seriesList(s).map((x) => x.key)).toEqual(['w:mean', 'w:sd', 'w:c1', 'w:c2', 'f:value'])
  })

  it('computes cavity mean, spread and fraction defective', () => {
    const s = runStudy('full-factorial', (_, c) => (c === 0 ? 12 : 12.4))
    const [mean, sd, , c2, frac] = seriesList(s)
    expect(seriesData(s, mean).y[0]).toBeCloseTo(12.2, 12)
    expect(seriesData(s, sd).y[0]).toBeCloseTo(Math.sqrt(0.08), 12)
    expect(seriesData(s, c2).y[0]).toBe(12.4)
    expect(seriesData(s, frac).y.every((v) => v >= 0 && v <= 1)).toBe(true)
  })

  it('finds the active effects and skips unfinished runs', () => {
    let s = runStudy('full-factorial', (x, c, i) => 12 + 0.3 * x[0] + 0.5 * x[1] + 0.05 * c + noise(i))
    s = { ...s, runs: s.runs.map((r, i) => (i === 0 ? { ...r, status: 'aborted' } : r)) }
    const a = analyzeSeries(s, seriesList(s)[0])
    expect(a.fit.terms.map((t) => t.join())).toEqual(['1,0', '0,1'])
    expect(a.fit.coefficients.find((c) => c.name === 'Hold pressure')!.estimate).toBeCloseTo(0.5, 1)
    expect(a.warnings.join(' ')).toMatch(/1 run is left out/)
    expect(a.curvature).not.toBeNull()
  })

  it('optimizes a response surface inside the tested sphere and checks confirmation runs', () => {
    // Weight peaks at coded (0.4, -0.3); target it.
    const peak = (x: number[]) => 12.5 - 0.3 * (x[0] - 0.4) ** 2 - 0.2 * (x[1] + 0.3) ** 2
    let s = runStudy('central-composite', (x, _c, i) => peak(x) + noise(i) / 3)
    const region = designRegion(s)
    expect(region.radius).toBeCloseTo(Math.SQRT2, 9)
    s = { ...s, analysis: { series: { 'w:mean': { auto: true, goal: { kind: 'maximize', low: 12, high: 12.6 } } } } }
    const out = optimizeStudy(s)
    expect(out.result.x[0]).toBeCloseTo(0.4, 1)
    expect(out.result.x[1]).toBeCloseTo(-0.3, 1)
    const melt = s.factors[0]
    expect(out.settings[melt.id]).toBeCloseTo(decode(s, out.result.x)[melt.id], 9)

    s = { ...s, analysis: { ...s.analysis!, optimum: out.result.x, confirmation: { runs: 3, values: { 'w:mean': [12.49, 12.51, 12.5] } } } }
    const [c] = confirmStudy(s)
    expect(c.check?.inside).toBe(true)
  })

  it('analyzes in display units while goals and confirmation values stay metric', () => {
    // Weight in grams; in imperial the model reads in ounces.
    let s = runStudy('central-composite', (x, _c, i) => 400 - 20 * (x[0] - 0.4) ** 2 - 10 * (x[1] + 0.3) ** 2 + noise(i))
    s = { ...s, units: 'imperial' }
    const a = analyzeSeries(s, seriesList(s)[0])
    expect(a.fit.coefficients[0].estimate).toBeCloseTo(400 / 28.349523125 - (20 * 0.16 + 10 * 0.09) / 28.349523125, 1)
    s = { ...s, analysis: { series: { 'w:mean': { auto: true, goal: { kind: 'maximize', low: 380, high: 400 } } } } }
    const out = optimizeStudy(s)
    expect(out.result.x[0]).toBeCloseTo(0.4, 1)
    expect(out.items[0].prediction.fit).toBeCloseTo(400 / 28.349523125, 1)
    s = { ...s, analysis: { ...s.analysis!, optimum: out.result.x, confirmation: { runs: 2, values: { 'w:mean': [400, 400] } } } }
    const [c] = confirmStudy(s)
    expect(c.check?.observedMean).toBeCloseTo(400 / 28.349523125, 6)
    expect(c.check?.inside).toBe(true)
  })

  it('reduces a split-plot design using whole-plot error for hard-to-change factors', () => {
    // 2^4 with mold_temp hard-to-change and default 3 center points.
    let s: Study = {
      ...createStudy('sp'),
      cavities: 1,
      factors: [
        factorFromPreset('melt_temp'),
        factorFromPreset('hold_pressure'),
        factorFromPreset('hold_time'),
        factorFromPreset('mold_temp'), // hardToChange: true
      ],
      responses: [{ id: 'y', name: 'Y', kind: 'continuous', quantity: 'none', perCavity: false }],
    }
    const draft = { ...defaultDraft(4), type: 'full-factorial' as const, centerPoints: 3, replicates: 1, seed: 3 }
    s = applyDesign(s, draft, previewDesign(s, draft))
    // Give the two whole plots at each mold-temp level opposite ±3 shifts so whole-plot noise swamps D.
    const seenByLevel = new Map<number, number[]>()
    for (const r of s.runs) {
      const lv = r.coded![3]
      const list = seenByLevel.get(lv) ?? []
      if (!list.includes(r.wholePlot!)) list.push(r.wholePlot!)
      seenByLevel.set(lv, list)
    }
    const wpShift = (r: (typeof s.runs)[number]) => {
      const list = seenByLevel.get(r.coded![3]) ?? []
      return list.length === 2 ? (list.indexOf(r.wholePlot!) === 0 ? 3 : -3) : 0
    }
    let centerIdx = 0
    const centerNoise = [0.2, -0.2, 0]
    s.runs = s.runs.map((r) => ({
      ...r,
      status: 'done',
      results: { y: [50 + 3 * r.coded![0] - 2 * r.coded![1] + 0.8 * r.coded![3] + wpShift(r) + (r.kind === 'center' ? centerNoise[centerIdx++] : 0)] },
    }))
    const a = analyzeSeries(s, seriesList(s)[0])
    expect(a.splitPlot?.ok).toBe(true)
    // Mold temperature is swamped by whole-plot variation and removed by split-plot backward elimination.
    expect(a.fit.coefficients.map((c) => c.name)).toEqual(['Intercept', 'Melt temperature', 'Hold pressure'])
  })

  it('excludes reused edge points from curvature factorial corners', () => {
    let s = runStudy('full-factorial', (x) => 10 + x[0] + x[1])
    const baseRun = s.runs[0]
    s = {
      ...s,
      runs: [
        ...s.runs,
        {
          ...baseRun,
          id: 'edge-1',
          order: s.runs.length + 1,
          coded: [0.5, 0.5],
          kind: 'edge',
          results: { w: [999, 999], f: [0] },
        },
      ],
    }
    const a = analyzeSeries(s, seriesList(s)[0])
    expect(a.curvature).not.toBeNull()
    expect(a.curvature!.factorialMean).toBeCloseTo(10, 6)
  })

  it('uses split-plot variance for optimization prediction and confirmation intervals', () => {
    let s: Study = {
      ...createStudy('sp-confirm'),
      cavities: 1,
      factors: [
        factorFromPreset('melt_temp'),
        factorFromPreset('hold_pressure'),
        factorFromPreset('hold_time'),
        factorFromPreset('mold_temp'),
      ],
      responses: [{ id: 'y', name: 'Y', kind: 'continuous', quantity: 'none', perCavity: false }],
    }
    const draft = { ...defaultDraft(4), type: 'full-factorial' as const, centerPoints: 0, replicates: 1, seed: 3 }
    s = applyDesign(s, draft, previewDesign(s, draft))
    // Assign orthogonal whole-plot shifts across the 2 whole plots at each mold-temp level.
    const seenByLevel = new Map<number, number[]>()
    for (const r of s.runs) {
      const lv = r.coded![3]
      const list = seenByLevel.get(lv) ?? []
      if (!list.includes(r.wholePlot!)) list.push(r.wholePlot!)
      seenByLevel.set(lv, list)
    }
    const wpShift = (r: (typeof s.runs)[number]) => {
      const list = seenByLevel.get(r.coded![3]) ?? []
      return list.indexOf(r.wholePlot!) === 0 ? 2.5 : -2.5
    }
    s.runs = s.runs.map((r, i) => ({
      ...r,
      status: 'done',
      results: { y: [50 + 3 * r.coded![0] - 2 * r.coded![1] + wpShift(r) + ((i % 3) - 1) * 0.08] },
    }))
    s = {
      ...s,
      analysis: {
        series: { 'y:value': { auto: true, goal: { kind: 'maximize', low: 45, high: 58 } } },
      },
    }
    const opt = optimizeStudy(s)
    const a = analyzeSeries(s, seriesList(s)[0])
    expect(a.splitPlot?.ok).toBe(true)
    const olsPi = a.fit.predict(opt.result.x).pi!
    const spPi = opt.items[0].prediction.pi!
    expect(spPi[1] - spPi[0]).toBeGreaterThan(olsPi[1] - olsPi[0])

    s = {
      ...s,
      analysis: {
        ...s.analysis!,
        optimum: opt.result.x,
        confirmation: { runs: 3, values: { 'y:value': [opt.items[0].prediction.fit + 1.8, opt.items[0].prediction.fit + 1.9, opt.items[0].prediction.fit + 1.7] } },
      },
    }
    const [conf] = confirmStudy(s)
    expect(conf.check?.inside).toBe(true)
  })

  it('analyzes a blocked split-plot study with REML', () => {
    let s: Study = {
      ...createStudy('sp-blocked'),
      cavities: 1,
      factors: [factorFromPreset('melt_temp'), factorFromPreset('hold_pressure'), factorFromPreset('mold_temp')],
      responses: [{ id: 'y', name: 'Y', kind: 'continuous', quantity: 'none', perCavity: false }],
    }
    const draft = { ...defaultDraft(3), type: 'full-factorial' as const, centerPoints: 0, replicates: 2, blocking: { kind: 'replicates' as const }, seed: 7 }
    s = applyDesign(s, draft, previewDesign(s, draft))
    s.runs = s.runs.map((r, i) => ({
      ...r,
      status: 'done',
      results: { y: [30 + 2 * r.coded![0] - r.coded![1] + ((r.block ?? 1) === 2 ? 3 : 0) + ((r.wholePlot ?? 1) % 2 === 0 ? 1.2 : -1.2) + ((i % 2) - 0.5) * 0.05] },
    }))
    const a = analyzeSeries(s, seriesList(s)[0])
    expect(a.splitPlot?.ok).toBe(true)
    if (a.splitPlot?.ok) expect(a.splitPlot.method).toBe('reml')
  })

  it('checks custom runs against the DOE model by default and augments with safeguards when enabled', () => {
    let s = runStudy('full-factorial', (x, _c, i) => 12 + 0.3 * x[0] + 0.5 * x[1] + noise(i) / 4)
    const plannedFit = analyzeSeries(s, seriesList(s)[0]).fit

    // Add an off-grid custom run outside the [-1, 1] DOE range, in its own isolated block.
    const c1 = {
      ...createCustomRun(s, { [s.factors[0].id]: 265, [s.factors[1].id]: 550 }),
      status: 'done' as const,
      results: { w: [12.6, 12.6], f: [0] },
    }
    const sCheck = { ...s, runs: [...s.runs, c1] }

    // Default (validation check mode): fit is unchanged and designRegion stays anchored to planned runs.
    const checkAnalysis = analyzeSeries(sCheck, seriesList(sCheck)[0])
    expect(checkAnalysis.includeCustomRuns).toBe(false)
    expect(checkAnalysis.fit.n).toBe(plannedFit.n)
    expect(checkAnalysis.warnings.some((w) => w.includes('left out'))).toBe(false)
    expect(checkAnalysis.customChecks).toHaveLength(1)
    expect(checkAnalysis.customChecks[0].outsideRange).toBe(true)
    expect(checkAnalysis.customChecks[0].insidePi).toBe(true)
    expect(designRegion(sCheck).bounds).toEqual([
      [-1, 1],
      [-1, 1],
    ])

    // Augment mode with a second custom run sharing block 1: warns on custom inclusion, outside range, shared block, and isolated 1-run block.
    const c2 = {
      ...createCustomRun(sCheck, { [s.factors[0].id]: 235, [s.factors[1].id]: 550 }, { block: 1 }),
      status: 'done' as const,
      results: { w: [12.0, 12.0], f: [0] },
    }
    const sAug = {
      ...sCheck,
      runs: [...sCheck.runs, c2],
      analysis: { series: {}, includeCustomRuns: true },
    }
    const augAnalysis = analyzeSeries(sAug, seriesList(sAug)[0])
    expect(augAnalysis.includeCustomRuns).toBe(true)
    expect(augAnalysis.fit.n).toBe(plannedFit.n + 2)
    expect(augAnalysis.warnings.some((w) => w.includes('Includes 2 custom'))).toBe(true)
    expect(augAnalysis.warnings.some((w) => w.includes('outside the planned DOE range'))).toBe(true)
    expect(augAnalysis.warnings.some((w) => w.includes('a block with planned DOE runs'))).toBe(true)
    expect(augAnalysis.warnings.some((w) => w.includes('alone in its block'))).toBe(true)
  })

  it('adds :shotSd alongside :sd when shotsPerRun > 1 without adding it for pass/fail', () => {
    let s: Study = {
      ...createStudy('shots'),
      cavities: 2,
      factors: [factorFromPreset('melt_temp'), factorFromPreset('hold_pressure')],
      responses: [
        { id: 'w', name: 'Weight', kind: 'continuous', quantity: 'mass', perCavity: true },
        { id: 'f', name: 'Flash', kind: 'passfail', quantity: 'none', shots: 10, perCavity: false },
      ],
    }
    const draft = { ...defaultDraft(2), type: 'full-factorial' as const, shotsPerRun: 3, centerPoints: 0, replicates: 1, seed: 1 }
    s = applyDesign(s, draft, previewDesign(s, draft))
    expect(seriesList(s).map((x) => x.key)).toEqual(['w:mean', 'w:sd', 'w:shotSd', 'w:c1', 'w:c2', 'f:value'])

    s.runs = s.runs.map((r) => ({
      ...setShotValues(
        r,
        'w',
        [
          [10, 20],
          [12, 22],
          [14, 24],
        ],
        2,
      ),
      status: 'done',
    }))
    const shotSdSeries = seriesList(s).find((x) => x.key === 'w:shotSd')!
    const meanSeries = seriesList(s).find((x) => x.key === 'w:mean')!
    expect(seriesData(s, meanSeries).y[0]).toBeCloseTo(17, 12)
    expect(seriesData(s, shotSdSeries).y[0]).toBeCloseTo(2, 12)
  })

  it('labels error estimates accurately for replicates, center points, pooled terms, and split-plot designs', () => {
    // Replicated full factorial
    const rep = runStudy('full-factorial', (x, _c, i) => 10 + x[0] + noise(i))
    const repA = analyzeSeries(rep, seriesList(rep)[0])
    expect(repA.errorEstimate.kind).toBe('replicates')
    expect(repA.errorEstimate.keepBorderline).toBe(false)

    // Unreplicated with center points
    let cp: Study = {
      ...createStudy('cp'),
      cavities: 1,
      factors: [factorFromPreset('melt_temp'), factorFromPreset('hold_pressure'), factorFromPreset('hold_time')],
      responses: [{ id: 'y', name: 'Y', kind: 'continuous', quantity: 'none', perCavity: false }],
    }
    const cpDraft = { ...defaultDraft(3), type: 'full-factorial' as const, centerPoints: 3, replicates: 1, shotsPerRun: 1, seed: 2 }
    cp = applyDesign(cp, cpDraft, previewDesign(cp, cpDraft))
    cp.runs = cp.runs.map((r, i) => ({ ...r, status: 'done', results: { y: [20 + 2 * r.coded![0] + noise(i)] } }))
    const cpA = analyzeSeries(cp, seriesList(cp)[0])
    expect(cpA.errorEstimate.kind).toBe('center-points')
    expect(cpA.errorEstimate.keepBorderline).toBe(false)

    // Unreplicated without center points
    let pooled: Study = {
      ...createStudy('pooled'),
      cavities: 1,
      factors: [factorFromPreset('melt_temp'), factorFromPreset('hold_pressure'), factorFromPreset('hold_time')],
      responses: [{ id: 'y', name: 'Y', kind: 'continuous', quantity: 'none', perCavity: false }],
    }
    const pDraft = { ...defaultDraft(3), type: 'full-factorial' as const, centerPoints: 0, replicates: 1, shotsPerRun: 1, seed: 2 }
    pooled = applyDesign(pooled, pDraft, previewDesign(pooled, pDraft))
    pooled.runs = pooled.runs.map((r, i) => ({ ...r, status: 'done', results: { y: [20 + 2 * r.coded![0] + noise(i)] } }))
    const pA = analyzeSeries(pooled, seriesList(pooled)[0])
    expect(pA.errorEstimate.kind).toBe('pooled-terms')
    expect(pA.errorEstimate.keepBorderline).toBe(true)
    expect(pA.errorEstimate.note).toMatch(/confirmation run/i)

    // REML split-plot reports both strata
    let sp: Study = {
      ...createStudy('spLabel'),
      cavities: 1,
      factors: [factorFromPreset('melt_temp'), factorFromPreset('hold_pressure'), factorFromPreset('mold_temp')],
      responses: [{ id: 'y', name: 'Y', kind: 'continuous', quantity: 'none', perCavity: false }],
    }
    const spDraft = { ...defaultDraft(3), type: 'full-factorial' as const, centerPoints: 3, replicates: 1, shotsPerRun: 1, seed: 4 }
    sp = applyDesign(sp, spDraft, previewDesign(sp, spDraft))
    sp.runs = sp.runs.map((r, i) => ({ ...r, status: 'done', results: { y: [30 + 2 * r.coded![0] + r.coded![2] + noise(i)] } }))
    const spA = analyzeSeries(sp, seriesList(sp)[0])
    expect(spA.splitPlot?.ok).toBe(true)
    expect(spA.errorEstimate.label).toContain('whole-plot error')
    expect(spA.errorEstimate.label).toContain('subplot error')
  })

  it('never pools shot-to-shot scatter as replicate error', () => {
    const build = (spread: number) => {
      let s: Study = {
        ...createStudy('noPool'),
        cavities: 1,
        factors: [factorFromPreset('melt_temp'), factorFromPreset('hold_pressure'), factorFromPreset('hold_time')],
        responses: [{ id: 'y', name: 'Y', kind: 'continuous', quantity: 'none', perCavity: false }],
      }
      const draft = { ...defaultDraft(3), type: 'full-factorial' as const, centerPoints: 0, replicates: 1, shotsPerRun: 5, seed: 7 }
      s = applyDesign(s, draft, previewDesign(s, draft))
      s.runs = s.runs.map((r, i) => {
        const mean = 50 + 2 * r.coded![0] - 1.5 * r.coded![1] + noise(i)
        const offsets = [-2, -1, 0, 1, 2].map((o) => mean + o * spread)
        return { ...setShotValues(r, 'y', offsets.map((v) => [v]), 1), status: 'done' as const }
      })
      return analyzeSeries(s, seriesList(s).find((x) => x.key === 'y:value')!)
    }

    const low = build(0)
    const high = build(2.0)
    expect(low.fit.n).toBe(8)
    expect(high.fit.n).toBe(8)
    expect(low.fit.anova.pureError).toBeNull()
    expect(high.fit.anova.pureError).toBeNull()
    expect(high.fit.dfError).toBe(low.fit.dfError)
    expect(high.fit.mse).toBeCloseTo(low.fit.mse ?? 0, 12)
    expect(high.fit.coefficients.map((c) => c.se)).toEqual(low.fit.coefficients.map((c) => c.se))
    expect(high.fit.coefficients.map((c) => c.t)).toEqual(low.fit.coefficients.map((c) => c.t))
    expect(high.fit.coefficients.map((c) => c.p)).toEqual(low.fit.coefficients.map((c) => c.p))
  })
})
