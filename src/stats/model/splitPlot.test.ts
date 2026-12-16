import { describe, expect, it } from 'vitest'
import { buildDesign } from '../designs/build'
import { centralCompositeDesign } from '../designs/centralComposite'
import { fullFactorialDesign } from '../designs/fullFactorial'
import { confirmationCheck } from '../optimize/confirm'
import { fitModel } from './fit'
import { splitPlotAnalysis } from './splitPlot'
import { factorialTerms, standardTerms, termName } from './terms'

describe('splitPlotAnalysis', () => {
  // 2^4 with D (mold temperature) hard to change: 4 whole plots of 4 runs.
  const design = buildDesign(fullFactorialDesign(4), {
    centerPoints: 0,
    replicates: 1,
    blocking: { kind: 'none' },
    randomize: true,
    seed: 3,
    hardToChange: [3],
  })
  const x = design.runs.map((r) => r.coded)
  const wholePlots = design.runs.map((r) => r.wholePlot!)
  // Large whole-plot-to-whole-plot variation (mold temp never resets exactly), small run-to-run noise.
  const wpShift: Record<number, number> = { 1: 3, 2: -2.5, 3: 2, 4: -2.5 }
  const noise = [0.1, -0.2, 0.15, -0.05, 0.2, -0.1, 0.05, -0.15, 0.1, 0.0, -0.1, 0.2, -0.2, 0.05, 0.1, -0.05]
  const y = x.map((r, i) => 50 + 3 * r[0] - 2 * r[1] + 1.5 * r[3] + wpShift[wholePlots[i]] + noise[i])
  const terms = standardTerms(4, 'linear')
  const result = splitPlotAnalysis({ x, y, terms, wholePlots, hardToChange: [3] })

  it('uses REML by default on balanced split-plot designs', () => {
    expect(new Set(wholePlots).size).toBe(4)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.method).toBe('reml')
  })

  it('keeps the least-squares estimates on balanced designs', () => {
    if (!result.ok) throw new Error(result.reason)
    const ols = fitModel({ x, y, terms })
    result.coefficients.forEach((c, i) => expect(c.estimate).toBeCloseTo(ols.coefficients[i].estimate, 9))
  })

  it('tests the hard-to-change factor against whole-plot error via Satterthwaite DF', () => {
    if (!result.ok) throw new Error(result.reason)
    expect(result.wholePlotError.df).toBe(2) // 4 whole plots − intercept − D
    expect(result.subplotError.df).toBe(16 - 4 - 3) // runs − whole plots − A, B, C
    const d = result.rows.find((r) => r.source === 'D')!
    const a = result.rows.find((r) => r.source === 'A')!
    expect(d.stratum).toBe('whole')
    expect(a.stratum).toBe('sub')
    expect(d.dfDenom).toBeCloseTo(2, 2)
    expect(a.dfDenom).toBeCloseTo(9, 2)
    // Whole-plot variation swamps D, but run-to-run noise is small, so A is clear.
    expect(d.p!).toBeGreaterThan(0.05)
    expect(a.p!).toBeLessThan(0.001)
    // Ordinary ANOVA would wrongly call D significant.
    const naive = fitModel({ x, y, terms }).anova.terms.find((r) => r.source === 'D')!
    expect(naive.p!).toBeLessThan(d.p!)
  })

  it('widens prediction and confirmation intervals for whole-plot variance', () => {
    if (!result.ok) throw new Error(result.reason)
    const ols = fitModel({ x, y, terms })
    const point = [0.5, -0.5, 0, 0.5]
    const spPred = result.predict(point)
    const olsPred = ols.predict(point)
    expect(result.sigma2Whole).toBeGreaterThan(result.sigma2Sub)
    expect(spPred.pi![1] - spPred.pi![0]).toBeGreaterThan(olsPred.pi![1] - olsPred.pi![0])

    // Confirmation mean of 3 runs in a new whole plot includes whole-plot variance,
    // so a +1.5 whole-plot shift lands inside the split-plot interval while OLS rejects it.
    const observed = [spPred.fit + 1.5, spPred.fit + 1.4, spPred.fit + 1.6]
    const spConf = result.confirm(point, observed)
    const olsConf = confirmationCheck(olsPred.fit, olsPred.leverage, ols.mse!, ols.dfError, observed)
    expect(spConf.inside).toBe(true)
    expect(olsConf.inside).toBe(false)
    expect(spConf.interval[1] - spConf.interval[0]).toBeGreaterThan(olsConf.interval[1] - olsConf.interval[0])
  })

  it('analyzes unbalanced whole plots (after dropping a run) via REML', () => {
    // Orthogonal whole-plot shifts across the 2 whole plots at each D level.
    const yBal = x.map((row, i) => 50 + 3 * row[0] - 2 * row[1] + 1.5 * row[3] + (wholePlots[i] <= 2 ? 2.5 : -2.5) * (wholePlots[i] % 2 === 1 ? 1 : -1) + noise[i])
    const r = splitPlotAnalysis({ x: x.slice(1), y: yBal.slice(1), terms, wholePlots: wholePlots.slice(1), hardToChange: [3] })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.method).toBe('reml')
    expect(r.sigma2Whole).toBeGreaterThan(r.sigma2Sub)
    const a = r.rows.find((row) => row.source === 'A')!
    const d = r.rows.find((row) => row.source === 'D')!
    expect(a.p!).toBeLessThan(0.001)
    expect(d.p!).toBeGreaterThan(0.05)
    expect(d.dfDenom).toBeLessThan(a.dfDenom!)
  })

  it('analyzes a split-plot central composite design (RSM) via REML', () => {
    const ccd = buildDesign(centralCompositeDesign(3, 'face-centered'), {
      centerPoints: 4,
      replicates: 1,
      blocking: { kind: 'none' },
      randomize: true,
      seed: 11,
      hardToChange: [2],
    })
    const xc = ccd.runs.map((r) => r.coded)
    const wp = ccd.runs.map((r) => r.wholePlot!)
    const yc = xc.map((row, i) => 40 + 2 * row[0] - 1.5 * row[1] + 0.5 * row[2] - 1.2 * row[0] ** 2 - 0.8 * row[2] ** 2 + ((wp[i] % 2 === 0 ? 1.5 : -1.5)) + ((i % 3) - 1) * 0.08)
    const r = splitPlotAnalysis({ x: xc, y: yc, terms: standardTerms(3, 'quadratic'), wholePlots: wp, hardToChange: [2] })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.method).toBe('reml')
    expect(r.rows.find((row) => row.source === 'A')!.p!).toBeLessThan(0.001)
    expect(r.rows.find((row) => row.source === 'A²')!.p!).toBeLessThan(0.01)
  })

  it('analyzes a blocked split-plot design via REML', () => {
    const blocked = buildDesign(fullFactorialDesign(3), {
      centerPoints: 0,
      replicates: 2,
      blocking: { kind: 'replicates' },
      randomize: true,
      seed: 7,
      hardToChange: [2],
    })
    const xb = blocked.runs.map((r) => r.coded)
    const wp = blocked.runs.map((r) => r.wholePlot!)
    const blk = blocked.runs.map((r) => r.block)
    const yb = xb.map((row, i) => 20 + 2.5 * row[0] - 1.2 * row[1] + 0.8 * row[2] + (blk[i] === 2 ? 4 : 0) + (wp[i] % 2 === 0 ? 1.8 : -1.8) + ((i % 2) - 0.5) * 0.1)
    const r = splitPlotAnalysis({ x: xb, y: yb, terms: standardTerms(3, 'linear'), blocks: blk, wholePlots: wp, hardToChange: [2] })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.method).toBe('reml')
    expect(r.rows.find((row) => row.source === 'A')!.p!).toBeLessThan(0.001)
  })

  it('refuses invalid whole plots where HTC varies or whole-plot error has 0 DF', () => {
    const varied = splitPlotAnalysis({ x, y, terms, wholePlots: x.map(() => 1), hardToChange: [3] })
    expect(varied.ok).toBe(false)
    // Only 2 whole plots for intercept + D leaves 0 whole-plot error DF.
    const twoPlots = splitPlotAnalysis({
      x: x.slice(0, 8),
      y: y.slice(0, 8),
      terms,
      wholePlots: x.slice(0, 8).map((r) => (r[3] > 0 ? 1 : 2)),
      hardToChange: [3],
    })
    expect(twoPlots.ok).toBe(false)
  })

  it('supports default center points in their own whole plot and aliases subplot terms confounded with whole plots', () => {
    const withCenters = buildDesign(fullFactorialDesign(4), {
      centerPoints: 3,
      replicates: 1,
      blocking: { kind: 'none' },
      randomize: true,
      seed: 3,
      hardToChange: [3],
    })
    const xc = withCenters.runs.map((r) => r.coded)
    const wp = withCenters.runs.map((r) => r.wholePlot!)
    const yc = xc.map((r, i) => 50 + 3 * r[0] - 2 * r[1] + 1.5 * r[3] + (wpShift[wp[i]] ?? 0) + (noise[i % noise.length] ?? 0))
    const r = splitPlotAnalysis({ x: xc, y: yc, terms, wholePlots: wp, hardToChange: [3] })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.method).toBe('reml')
    expect(r.wholePlotError.df).toBe(3)
    expect(r.rows.find((row) => row.source === 'A')!.p!).toBeLessThan(0.001)
    expect(r.rows.find((row) => row.source === 'D')!.p!).toBeGreaterThan(0.05)

    // Full factorial candidate terms: ABC and ABCD are confounded with the 4 whole-plot splits.
    const full = splitPlotAnalysis({ x: xc, y: yc, terms: factorialTerms(4, 4), wholePlots: wp, hardToChange: [3] })
    expect(full.ok).toBe(true)
    if (!full.ok) return
    expect(full.aliased.map((t) => termName(t))).toEqual(['ABC', 'ABCD'])
    expect(full.wholePlotError.df).toBe(3)
  })
})
