import { lnGamma, normalCdf, tCdf, tQuantile } from './distributions'
import { DEFAULT_ALPHA } from './model/reduce'

/**
 * Cumulative distribution function P(T ≤ t) for a noncentral Student's t distribution with
 * `df` degrees of freedom and noncentrality parameter `ncp`.
 *
 * Uses the exact chi-density mixture representation:
 *   F(t; df, ncp) = ∫₀^∞ Φ((t / √df) · u − ncp) · g_χ(u; df) du
 * integrated with composite Simpson's rule in log-space for numerical stability.
 */
export function noncentralTCdf(t: number, df: number, ncp: number): number {
  if (!Number.isFinite(t)) return t > 0 ? 1 : 0
  if (ncp === 0) return tCdf(t, df)
  if (df <= 0) return NaN

  const halfDf = df / 2
  const logConst = (1 - halfDf) * Math.LN2 - lnGamma(halfDf)
  const u0 = Math.sqrt(Math.max(0, df - 1))
  const lo = Math.max(0, u0 - 9)
  const hi = u0 + 9
  const n = 128 // even number of subintervals for Simpson's rule
  const h = (hi - lo) / n
  const scale = t / Math.sqrt(df)

  const integrand = (u: number): number => {
    if (u <= 0) {
      if (df === 1) return normalCdf(-ncp) * Math.exp(logConst)
      return df > 1 ? 0 : 0
    }
    const logG = logConst + (df - 1) * Math.log(u) - 0.5 * u * u
    const p = normalCdf(scale * u - ncp)
    if (p <= 0) return 0
    return p * Math.exp(logG)
  }

  let sum = integrand(lo) + integrand(hi)
  for (let i = 1; i < n; i++) {
    const u = lo + i * h
    sum += (i % 2 === 0 ? 2 : 4) * integrand(u)
  }
  const result = (sum * h) / 3
  return Math.min(1, Math.max(0, result))
}

/**
 * Statistical power of a two-level factorial main effect with `totalRuns` **true replicates**
 * (shots within a run are repetitions and must not be counted here).
 *
 * Detects a difference of `d = delta / sigma` standard deviations between the low and high levels
 * at two-sided significance level `alpha`, assuming `modelDf` parameters consumed (default 2:
 * intercept + main effect, matching Johnson Table 9.2).
 */
export function factorialPower(totalRuns: number, d: number, alpha = DEFAULT_ALPHA, modelDf = 2): number {
  if (!Number.isFinite(totalRuns) || totalRuns <= modelDf || !Number.isFinite(d) || d <= 0) return 0
  const df = Math.max(1, totalRuns - modelDf)
  const tCrit = tQuantile(1 - alpha / 2, df)
  const ncp = (d * Math.sqrt(totalRuns)) / 2
  const beta = noncentralTCdf(tCrit, df, ncp) - noncentralTCdf(-tCrit, df, ncp)
  return Math.min(1, Math.max(0, 1 - beta))
}

/**
 * Smallest total number of true replicates (in multiples of `step`, default 4) needed for a
 * two-level factorial to detect `d` standard deviations at `targetPower` and `alpha`.
 */
export function requiredRuns(d: number, targetPower: number, alpha = DEFAULT_ALPHA, step = 4, maxRuns = 4000): number | null {
  if (!Number.isFinite(d) || d <= 0 || !Number.isFinite(targetPower) || targetPower <= 0 || targetPower >= 1) return null
  const inc = Math.max(1, Math.round(step))
  for (let n = Math.max(4, inc); n <= maxRuns; n += inc) {
    if (factorialPower(n, d, alpha) >= targetPower) return n
  }
  return null
}

export interface BaselineCapability {
  n: number
  mean: number
  /** Overall sample standard deviation (n − 1 denominator). */
  sd: number
  /** Short-term within SD estimated from mean moving range: MR̄ / d₂ (d₂ = 1.128 for n = 2). */
  withinSd: number | null
  min: number
  max: number
  pp: number | null
  ppk: number | null
  cp: number | null
  cpk: number | null
}

const D2_FOR_TWO = 1.128

function computeIndices(mean: number, sigma: number | null, spec?: { low?: number; high?: number }): { p: number | null; pk: number | null } {
  if (!spec || sigma === null || !Number.isFinite(sigma) || sigma <= 0) return { p: null, pk: null }
  const hasLow = spec.low !== undefined && Number.isFinite(spec.low)
  const hasHigh = spec.high !== undefined && Number.isFinite(spec.high)
  if (hasLow && hasHigh && spec.high! > spec.low!) {
    const p = (spec.high! - spec.low!) / (6 * sigma)
    const pk = Math.min((spec.high! - mean) / (3 * sigma), (mean - spec.low!) / (3 * sigma))
    return { p, pk }
  }
  if (hasHigh) return { p: null, pk: (spec.high! - mean) / (3 * sigma) }
  if (hasLow) return { p: null, pk: (mean - spec.low!) / (3 * sigma) }
  return { p: null, pk: null }
}

/**
 * Summary statistics and capability preview (Cp/Cpk/Pp/Ppk) for a baseline series of shots
 * (typically 30 consecutive pieces at the initial process).
 */
export function baselineCapability(values: number[], spec?: { low?: number; high?: number }): BaselineCapability | null {
  const clean = values.filter((v) => Number.isFinite(v))
  const n = clean.length
  if (n < 2) return null

  const mean = clean.reduce((a, b) => a + b, 0) / n
  let ss = 0
  let min = clean[0]
  let max = clean[0]
  let mrSum = 0
  for (let i = 0; i < n; i++) {
    const v = clean[i]
    ss += (v - mean) ** 2
    if (v < min) min = v
    if (v > max) max = v
    if (i > 0) mrSum += Math.abs(v - clean[i - 1])
  }
  const sd = Math.sqrt(ss / (n - 1))
  const withinSd = mrSum / (n - 1) / D2_FOR_TWO

  const overall = computeIndices(mean, sd, spec)
  const within = computeIndices(mean, withinSd, spec)

  return {
    n,
    mean,
    sd,
    withinSd,
    min,
    max,
    pp: overall.p,
    ppk: overall.pk,
    cp: within.p,
    cpk: within.pk,
  }
}
