import { fSurvival, tQuantile, tTwoSidedP } from '../distributions'
import { choleskyInverse, dot, independentColumns, inverse, logDet, matVec, transpose, type Matrix } from '../linalg'
import type { ConfirmationResult } from '../optimize/confirm'
import { fitModel, type AnovaRow, type Coefficient, type Fit, type FitInput, type Prediction } from './fit'
import { termName, termValue, type Term } from './terms'

export interface SplitPlotInput extends FitInput {
  /** Whole-plot label per observation (runs sharing one setting of the hard-to-change factors). */
  wholePlots: number[]
  /** Indices of the hard-to-change factors. */
  hardToChange: number[]
}

export interface Stratum {
  df: number
  ms: number | null
}

export type SplitPlotRow = AnovaRow & { stratum: 'whole' | 'sub'; dfDenom?: number }
export type SplitPlotCoefficient = Coefficient & { stratum: 'whole' | 'sub' | null; dfDenom?: number }

export type SplitPlotResult =
  | {
      ok: true
      method: 'reml'
      /** Ordinary least squares fit; kept for residual diagnostics and summary stats. */
      fit: Fit
      wholePlotError: Stratum
      subplotError: Stratum
      sigma2Whole: number
      sigma2Sub: number
      /** Terms tested against whole-plot error, then those tested against subplot error. */
      rows: SplitPlotRow[]
      coefficients: SplitPlotCoefficient[]
      /** Terms confounded with whole plots or otherwise not separately estimable. */
      aliased: Term[]
      predict: (point: number[], confidence?: number) => Prediction
      confirm: (point: number[], observed: number[], confidence?: number) => ConfirmationResult
    }
  | { ok: false; reason: string }

/** A term belongs to the whole plot when it involves only hard-to-change factors. */
export function isWholePlotTerm(t: Term, hardToChange: number[]): boolean {
  return t.every((p, j) => p === 0 || hardToChange.includes(j))
}

const isTwoLevelTerm = (t: Term) => t.every((p) => p <= 1)

function blockColumns(blocks: number[] | undefined): { cols: (row: number) => number[]; count: number } {
  if (!blocks) return { cols: () => [], count: 0 }
  const levels = [...new Set(blocks)].sort((a, b) => a - b)
  const b = levels.length
  return {
    count: Math.max(0, b - 1),
    cols: (i: number) => levels.slice(0, -1).map((lv) => (blocks[i] === lv ? 1 : blocks[i] === levels[b - 1] ? -1 : 0)),
  }
}

/** Applies H(γ)⁻¹ = (I + γ·ZZ')⁻¹ to a vector using closed-form block-diagonal Sherman–Morrison. */
function applyHInv(v: number[], groups: number[][], gamma: number): number[] {
  if (gamma === 0) return [...v]
  const out = [...v]
  for (const g of groups) {
    const c = gamma / (1 + g.length * gamma)
    let sum = 0
    for (const i of g) sum += v[i]
    const shift = c * sum
    for (const i of g) out[i] -= shift
  }
  return out
}

function logDetH(groups: number[][], gamma: number): number {
  if (gamma === 0) return 0
  let s = 0
  for (const g of groups) s += Math.log(1 + g.length * gamma)
  return s
}

interface MixedModelContext {
  X: Matrix
  groups: number[][]
  beta: number[]
  terms: Term[]
  blockCount: number
  sigma2Whole: number
  sigma2Sub: number
  fallbackDfWhole: number
  fallbackDfSub: number
}

interface MixedPredictors {
  dfFor: (contrast: number[], cw: number, ce: number) => { varBeta: number; totalVar: number; df: number }
  predict: (point: number[], confidence?: number) => Prediction
  confirm: (point: number[], observed: number[], confidence?: number) => ConfirmationResult
}

/**
 * Builds REML / Satterthwaite variance, degrees of freedom, prediction intervals,
 * and confirmation checks for a mixed model y = Xβ + Z u + ε with Var(u) = σ²_w I, Var(ε) = σ²_e I.
 */
function buildMixedPredictors(ctx: MixedModelContext): MixedPredictors {
  const { X, groups, beta, terms, blockCount, sigma2Whole, sigma2Sub, fallbackDfWhole, fallbackDfSub } = ctx
  const n = X.length
  const p = X[0]?.length ?? 1
  const dfMax = Math.max(1, n - p)

  // Effective variance scale for matrix inversion; falls back to OLS geometry when σ²_e ≈ 0.
  const effSub = sigma2Sub > 1e-15 ? sigma2Sub : Math.max(1e-12, sigma2Whole * 1e-12)
  const gamma = sigma2Whole > 0 ? sigma2Whole / effSub : 0

  const xCols = transpose(X)
  const hInvXCols = xCols.map((col) => applyHInv(col, groups, gamma))
  const hInvX = transpose(hInvXCols)
  const aMat = Array.from({ length: p }, (_, i) => Array.from({ length: p }, (_, j) => dot(xCols[i], hInvXCols[j])))
  const aInv = choleskyInverse(aMat) ?? inverse(aMat)
  const covBeta = aInv ? aInv.map((row) => row.map((v) => v * sigma2Sub)) : null

  // Exact 2×2 REML Fisher information matrix for θ = (σ²_w, σ²_e) when σ²_e > 0.
  let cTheta: [[number, number], [number, number]] | null = null
  let vInvX: Matrix | null = null
  if (sigma2Sub > 1e-15 && aInv) {
    const vInv = Array.from({ length: n }, () => new Array<number>(n).fill(0))
    for (const g of groups) {
      const off = -gamma / ((1 + g.length * gamma) * sigma2Sub)
      for (const i of g) {
        for (const j of g) vInv[i][j] = (i === j ? 1 / sigma2Sub : 0) + off
      }
    }
    vInvX = hInvX.map((row) => row.map((v) => v / sigma2Sub))
    const covForP = aInv.map((row) => row.map((v) => v * sigma2Sub))
    const proj = Array.from({ length: n }, (_, i) => {
      const covVi = matVec(covForP, vInvX![i])
      return Array.from({ length: n }, (_, j) => vInv[i][j] - dot(covVi, vInvX![j]))
    })
    let iee = 0
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) iee += proj[i][j] ** 2
    iee *= 0.5

    // PZ is n × w where column g sums P's columns in group g.
    const pz = groups.map((g) =>
      Array.from({ length: n }, (_, i) => {
        let s = 0
        for (const j of g) s += proj[i][j]
        return s
      }),
    )
    let iew = 0
    for (const col of pz) for (const v of col) iew += v * v
    iew *= 0.5

    let iww = 0
    for (let g = 0; g < groups.length; g++) {
      for (let h = 0; h < groups.length; h++) {
        let s = 0
        for (const i of groups[g]) s += pz[h][i]
        iww += s * s
      }
    }
    iww *= 0.5

    const detI = iww * iee - iew * iew
    if (detI > 1e-30 * Math.max(1e-300, iww * iee)) {
      cTheta = [
        [iee / detI, -iew / detI],
        [-iew / detI, iww / detI],
      ]
    }
  }

  const dfFor = (contrast: number[], cw: number, ce: number) => {
    const varBeta = covBeta ? Math.max(0, dot(contrast, matVec(covBeta, contrast))) : 0
    const totalVar = Math.max(0, varBeta + cw * sigma2Whole + ce * sigma2Sub)
    let df = cw > 0 && sigma2Whole > sigma2Sub * 0.05 ? fallbackDfWhole : fallbackDfSub
    if (cTheta && vInvX && aInv && totalVar > 0) {
      const q = matVec(vInvX, matVec(covBeta!, contrast))
      let zq2 = 0
      for (const g of groups) {
        let s = 0
        for (const i of g) s += q[i]
        zq2 += s * s
      }
      const q2 = dot(q, q)
      const gw = cw + zq2
      const ge = ce + q2
      const denom = gw * gw * cTheta[0][0] + 2 * gw * ge * cTheta[0][1] + ge * ge * cTheta[1][1]
      if (denom > 0 && Number.isFinite(denom)) {
        const sat = (2 * totalVar * totalVar) / denom
        if (Number.isFinite(sat)) df = Math.max(1, Math.min(dfMax, sat))
      }
    }
    return { varBeta, totalVar, df }
  }

  const rowFor = (point: number[]) => [1, ...new Array<number>(blockCount).fill(0), ...terms.map((t) => termValue(t, point))]

  const predict = (point: number[], confidence = 0.95): Prediction => {
    const row = rowFor(point)
    const fit = dot(row, beta)
    const ciInfo = dfFor(row, 0, 0)
    const piInfo = dfFor(row, 1, 1)
    const se = Math.sqrt(ciInfo.varBeta)
    const sePred = Math.sqrt(piInfo.totalVar)
    const tCi = tQuantile(1 - (1 - confidence) / 2, ciInfo.df)
    const tPi = tQuantile(1 - (1 - confidence) / 2, piInfo.df)
    return {
      fit,
      se,
      ci: [fit - tCi * se, fit + tCi * se],
      pi: [fit - tPi * sePred, fit + tPi * sePred],
      leverage: sigma2Sub > 0 ? ciInfo.varBeta / sigma2Sub : 0,
    }
  }

  const confirm = (point: number[], observed: number[], confidence = 0.95): ConfirmationResult => {
    const nc = observed.length
    if (nc === 0) throw new Error('Enter at least one confirmation result')
    const row = rowFor(point)
    const predicted = dot(row, beta)
    const observedMean = observed.reduce((a, b) => a + b, 0) / nc
    const info = dfFor(row, 1, 1 / nc)
    const half = tQuantile(1 - (1 - confidence) / 2, info.df) * Math.sqrt(info.totalVar)
    const interval: [number, number] = [predicted - half, predicted + half]
    return { observedMean, n: nc, interval, inside: observedMean >= interval[0] && observedMean <= interval[1] }
  }

  return { dfFor, predict, confirm }
}

interface RemlEval {
  objective: number
  beta: number[]
  sigma2Sub: number
  sigma2Whole: number
}

function evalReml(X: Matrix, xCols: number[][], y: number[], groups: number[][], gamma: number): RemlEval | null {
  const n = y.length
  const p = X[0]?.length ?? 1
  const df = n - p
  if (df < 1) return null
  const hInvXCols = xCols.map((col) => applyHInv(col, groups, gamma))
  const aMat = Array.from({ length: p }, (_, i) => Array.from({ length: p }, (_, j) => dot(xCols[i], hInvXCols[j])))
  const ldA = logDet(aMat)
  const aInv = choleskyInverse(aMat) ?? inverse(aMat)
  if (ldA === null || !aInv) return null
  const hInvY = applyHInv(y, groups, gamma)
  const xHInvY = xCols.map((col) => dot(col, hInvY))
  const beta = matVec(aInv, xHInvY)
  const resid = X.map((row, i) => y[i] - dot(row, beta))
  const q = dot(resid, applyHInv(resid, groups, gamma))
  const sigma2Sub = Math.max(0, q / df)
  const objective = logDetH(groups, gamma) + ldA + df * Math.log(Math.max(sigma2Sub, 1e-300))
  return Number.isFinite(objective) ? { objective, beta, sigma2Sub, sigma2Whole: gamma * sigma2Sub } : null
}

/**
 * REML mixed-model split-plot analysis with Satterthwaite degrees of freedom.
 * Handles balanced and unbalanced whole plots, blocked designs, and quadratic RSM models.
 */
export function splitPlotAnalysis(input: SplitPlotInput): SplitPlotResult {
  const { x, y, wholePlots, hardToChange } = input
  const n = y.length
  const ids = [...new Set(wholePlots)]
  const members = ids.map((id) => wholePlots.flatMap((w, i) => (w === id ? [i] : [])))
  for (const g of members) {
    for (const j of hardToChange) {
      if (g.some((i) => x[i][j] !== x[g[0]][j])) return { ok: false, reason: 'A hard-to-change factor varies within a whole plot.' }
    }
  }

  const zCols = members.map((g) => {
    const col = new Array<number>(n).fill(0)
    for (const i of g) col[i] = 1
    return col
  })

  // Any subplot term constant within every whole plot is confounded with whole plots,
  // so mark it aliased rather than letting it consume whole-plot error degrees of freedom.
  const spIndexed = input.terms.flatMap((t, idx) => (isWholePlotTerm(t, hardToChange) ? [] : [{ t, idx }]))
  const zSpMatrix = x.map((row, i) => [...zCols.map((c) => c[i]), ...spIndexed.map(({ t }) => termValue(t, row))])
  const zSpKeep = new Set(independentColumns(zSpMatrix))
  const wpConfoundedIdx = new Set(spIndexed.filter((_, j) => !zSpKeep.has(members.length + j)).map((s) => s.idx))
  const activeCandidates = input.terms.filter((_, idx) => !wpConfoundedIdx.has(idx))

  const blk = blockColumns(input.blocks)
  const lead = 1 + blk.count
  const allCols = (row: number[], i: number, terms: Term[]) => [1, ...blk.cols(i), ...terms.map((t) => termValue(t, row))]
  const candidate = x.map((row, i) => allCols(row, i, activeCandidates))
  const keep = new Set(independentColumns(candidate))
  for (let j = 0; j < lead; j++) {
    if (!keep.has(j)) return { ok: false, reason: 'The blocks are confounded with each other or with the mean.' }
  }
  const terms = activeCandidates.filter((_, j) => keep.has(lead + j))
  const keptSet = new Set(terms)
  const aliased = input.terms.filter((t) => !keptSet.has(t))
  const X = x.map((row, i) => allCols(row, i, terms))
  const p = X[0].length

  const xz = X.map((r, i) => [...r, ...zCols.map((c) => c[i])])
  const rankXZ = independentColumns(xz).length
  const dfWhole = rankXZ - p
  const dfSub = n - rankXZ
  if (dfWhole < 1) {
    return {
      ok: false,
      reason: 'There are too few whole plots to estimate whole-plot error. Each hard-to-change setting needs to be run in at least two separate whole plots.',
    }
  }
  if (dfSub < 1) {
    return { ok: false, reason: 'There are too few runs within whole plots to estimate subplot error.' }
  }

  const xCols = transpose(X)
  const boundary = evalReml(X, xCols, y, members, 0)
  if (!boundary) return { ok: false, reason: 'The model matrix is singular.' }

  // Grid + golden-section search in log(γ) over [1e-6, 1e6], then compare against γ = 0.
  const steps = 120
  const uLo = Math.log(1e-6)
  const uHi = Math.log(1e6)
  const grid = Array.from({ length: steps + 1 }, (_, i) => uLo + ((uHi - uLo) * i) / steps)
  let bestIdx = -1
  let bestObj = Infinity
  grid.forEach((u, i) => {
    const ev = evalReml(X, xCols, y, members, Math.exp(u))
    if (ev && ev.objective < bestObj) {
      bestObj = ev.objective
      bestIdx = i
    }
  })
  let bestEval = boundary
  if (bestIdx >= 0) {
    let a = grid[Math.max(0, bestIdx - 1)]
    let b = grid[Math.min(steps, bestIdx + 1)]
    const g = (Math.sqrt(5) - 1) / 2
    const objAt = (u: number) => evalReml(X, xCols, y, members, Math.exp(u))?.objective ?? Infinity
    let c = b - g * (b - a)
    let d = a + g * (b - a)
    let fc = objAt(c)
    let fd = objAt(d)
    for (let it = 0; it < 60; it++) {
      if (fc < fd) {
        b = d
        d = c
        fd = fc
        c = b - g * (b - a)
        fc = objAt(c)
      } else {
        a = c
        c = d
        fc = fd
        d = a + g * (b - a)
        fd = objAt(d)
      }
    }
    const u = fc < fd ? c : d
    const interior = evalReml(X, xCols, y, members, Math.exp(u))
    if (interior && interior.objective < boundary.objective) bestEval = interior
  }

  const fit = fitModel({ x, y, terms, blocks: input.blocks, factorNames: input.factorNames })
  const predictors = buildMixedPredictors({
    X,
    groups: members,
    beta: bestEval.beta,
    terms,
    blockCount: blk.count,
    sigma2Whole: bestEval.sigma2Whole,
    sigma2Sub: bestEval.sigma2Sub,
    fallbackDfWhole: dfWhole,
    fallbackDfSub: dfSub,
  })

  const coefFor = (col: number, term: Term | null): SplitPlotCoefficient => {
    const estimate = bestEval.beta[col]
    const contrast = Array.from({ length: p }, (_, j) => (j === col ? 1 : 0))
    const info = predictors.dfFor(contrast, 0, 0)
    const se = Math.sqrt(info.varBeta)
    const t = se > 0 ? estimate / se : null
    const pVal = t === null ? null : tTwoSidedP(t, info.df)
    return {
      term,
      name: term ? termName(term, input.factorNames) : 'Intercept',
      estimate,
      se,
      t,
      p: pVal,
      effect: term && isTwoLevelTerm(term) ? 2 * estimate : null,
      stratum: term ? (isWholePlotTerm(term, hardToChange) ? 'whole' : 'sub') : null,
      dfDenom: info.df,
    }
  }

  const coefficients: SplitPlotCoefficient[] = [coefFor(0, null), ...terms.map((t, j) => coefFor(lead + j, t))]
  const rows: SplitPlotRow[] = coefficients
    .filter((c): c is SplitPlotCoefficient & { term: Term; stratum: 'whole' | 'sub' } => c.term !== null && c.stratum !== null)
    .map((c) => {
      const f = c.t !== null ? c.t * c.t : null
      const dfDenom = c.dfDenom ?? (c.stratum === 'whole' ? dfWhole : dfSub)
      const pVal = f !== null ? fSurvival(f, 1, dfDenom) : null
      return {
        source: c.name,
        df: 1,
        ss: c.estimate * c.estimate,
        ms: c.estimate * c.estimate,
        f,
        p: pVal,
        term: c.term,
        stratum: c.stratum,
        dfDenom,
      }
    })

  const meanPlotSize = n / members.length
  return {
    ok: true,
    method: 'reml',
    fit,
    wholePlotError: { df: dfWhole, ms: bestEval.sigma2Sub + meanPlotSize * bestEval.sigma2Whole },
    subplotError: { df: dfSub, ms: bestEval.sigma2Sub },
    sigma2Whole: bestEval.sigma2Whole,
    sigma2Sub: bestEval.sigma2Sub,
    rows,
    coefficients,
    aliased,
    predict: predictors.predict,
    confirm: predictors.confirm,
  }
}
