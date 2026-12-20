import { maxPressure, pressRatio } from '../guide/info'
import { coolingTime, gateSeal, packHold, processWindow, screwRecovery, viscosityCurve } from '../guide/studies'
import { fromCoded, tQuantile } from '../stats'
import { analyzeSeries, designRegion, seriesData, seriesList, type Series, type SeriesAnalysis } from './analysis'
import type { Factor, Response, Study } from './schema'
import { toDisplay, unitLabel } from './units'

export type ToleranceBasis = 'pi95' | 'pi90' | 'mean'

export const DEFAULT_ALARM_FRACTION = 0.5
export const DEFAULT_TOLERANCE_BASIS: ToleranceBasis = 'pi95'

export interface FactorTolerance {
  factor: Factor
  factorIndex: number
  /** Coded setpoint value for this factor. */
  setpointCoded: number
  /** Metric setpoint value. */
  setpoint: number
  /** Lower and upper acceptable process tolerance limits (metric). */
  low: number
  high: number
  /** Distance from setpoint to lower/upper tolerance limit (metric). */
  minus: number
  plus: number
  /** Alarm limits inside the tolerance band: setpoint ± alarmFraction × distance (metric). */
  alarmLow: number
  alarmHigh: number
  /** True when the tolerance reached the tested design boundary without violating spec. */
  clippedLow: boolean
  clippedHigh: boolean
  /** Name of the response that stopped the sweep, if any. */
  limitingLow: string | null
  limitingHigh: string | null
}

export interface FactorConstraint {
  min?: number
  max?: number
  minSource?: string
  maxSource?: string
}

function tightenMin(c: FactorConstraint, value: number | null | undefined, source: string) {
  if (value === null || value === undefined || !Number.isFinite(value)) return
  if (c.min === undefined || value > c.min) {
    c.min = value
    c.minSource = source
  }
}

function tightenMax(c: FactorConstraint, value: number | null | undefined, source: string) {
  if (value === null || value === undefined || !Number.isFinite(value)) return
  if (c.max === undefined || value < c.max) {
    c.max = value
    c.maxSource = source
  }
}

/**
 * Extracts physical process bounds for a factor from completed (non-skipped) scientific
 * molding studies and material datasheet temperature ranges, in metric storage units.
 */
export function moldingConstraintsFor(study: Study, factor: Factor): FactorConstraint {
  const c: FactorConstraint = {}
  const g = study.guide
  switch (factor.preset) {
    case 'hold_time': {
      const gs = g?.gateSeal
      if (gs && !gs.skipped) {
        const res = gateSeal(gs, study.cavities)
        if (res.suggested !== null) {
          tightenMin(c, res.suggested, 'Gate seal study')
        } else if (gs.gate !== 'valve') {
          // The weight never levelled off, so there is no seal time to hold past. With pack and hold separated,
          // the press's hold time is the hold stage, and the pack and hold step gives its shortest value — unless
          // the shortest time tested still held the weight, in which case the real minimum is lower and unknown.
          const ph = packHold(gs)
          if (ph.holdTime !== null && !ph.timeUnbracketed) tightenMin(c, ph.holdTime, 'Pack and hold step (hold stage)')
        }
      }
      break
    }
    case 'cooling_time': {
      const cl = g?.cooling
      if (cl && !cl.skipped) {
        tightenMin(c, coolingTime(cl).shortest, 'Cooling time study')
      }
      break
    }
    case 'injection_speed': {
      const v = g?.viscosity
      if (v && !v.skipped) {
        const res = viscosityCurve(v, maxPressure(study), pressRatio(study))
        tightenMin(c, res.xAxis === 'shear' ? res.flatSpeed : res.flatFrom, 'Viscosity curve')
      }
      break
    }
    case 'hold_pressure': {
      const w = g?.window
      if (w && !w.skipped) {
        const res = processWindow(w)
        if (res.hold) {
          tightenMin(c, res.hold[0], 'Process window')
          tightenMax(c, res.hold[1], 'Process window')
        }
      }
      break
    }
    case 'melt_temp':
    case 'mold_temp': {
      const kind = factor.preset === 'melt_temp' ? 'melt' : 'mold'
      const w = g?.window
      if (w && !w.skipped && w.temperature === kind) {
        const res = processWindow(w)
        if (res.temp) {
          tightenMin(c, res.temp[0], 'Process window')
          tightenMax(c, res.temp[1], 'Process window')
        }
      }
      const matRange = study.material?.[kind]
      if (matRange) {
        tightenMin(c, matRange.low, 'Material datasheet')
        tightenMax(c, matRange.high, 'Material datasheet')
      }
      break
    }
    case 'back_pressure': {
      const sr = g?.screwRecovery
      if (sr && !sr.skipped) {
        const res = screwRecovery(sr, { ratio: pressRatio(study) })
        tightenMin(c, res.suggestedBackPressure, 'Screw recovery study')
      }
      break
    }
  }
  return c
}

function fmtFactor(v: number, factor: Factor, study: Study): string {
  const unit = unitLabel(factor.quantity, study.units)
  const val = Number(toDisplay(v, factor.quantity, study.units).toPrecision(5))
  return unit ? `${val} ${unit}` : String(val)
}

export interface ProcessTolerancesResult {
  basis: ToleranceBasis
  alarmFraction: number
  setpoint: number[]
  setpointOk: boolean
  failingAtSetpoint: string[]
  constraintWarnings: string[]
  specResponses: {
    response: Response
    series: Series
    analysis: SeriesAnalysis
    specLow?: number
    specHigh?: number
    /**
     * What the sweep checks against spec. On a multi-cavity mold with a per-cavity response this is every
     * cavity's own fit, so one cavity drifting out of spec stops the tolerance even when the mean is still in.
     */
    checks: { label: string; analysis: SeriesAnalysis }[]
  }[]
  factors: FactorTolerance[]
}

function confidenceOf(basis: ToleranceBasis): number {
  return basis === 'pi90' ? 0.9 : 0.95
}

/** Primary series for a response: `:mean` when per-cavity on a multi-cavity mold, else `:value`. */
export function primarySeriesFor(study: Study, resp: Response): Series | undefined {
  const all = seriesList(study)
  const key = resp.perCavity && study.cavities > 1 ? `${resp.id}:mean` : `${resp.id}:value`
  return all.find((s) => s.key === key)
}

/**
 * Fits to check against spec for one response: each cavity's own series on a multi-cavity mold with a
 * per-cavity response (falling back to the mean for any cavity that can't be fitted yet), else the primary series.
 */
function cavityChecks(study: Study, response: Response, primary: SeriesAnalysis): { label: string; analysis: SeriesAnalysis }[] {
  if (!response.perCavity || study.cavities <= 1) return [{ label: response.name, analysis: primary }]
  const all = seriesList(study)
  const checks: { label: string; analysis: SeriesAnalysis }[] = []
  let fellBack = false
  for (let c = 0; c < study.cavities; c++) {
    const series = all.find((s) => s.key === `${response.id}:c${c + 1}`)
    try {
      if (!series) throw new Error('missing cavity series')
      checks.push({ label: `${response.name}, cavity ${c + 1}`, analysis: analyzeSeries(study, series) })
    } catch {
      fellBack = true
    }
  }
  if (fellBack || checks.length === 0) checks.push({ label: `${response.name}, cavity mean`, analysis: primary })
  return checks
}

function evaluateBound(
  a: SeriesAnalysis,
  point: number[],
  basis: ToleranceBasis,
  specLow: number | undefined,
  specHigh: number | undefined,
): { ok: boolean; fit: number; lo: number; hi: number } {
  const predict = a.splitPlot?.ok ? a.splitPlot.predict : a.fit.predict
  const p = predict(point, confidenceOf(basis))
  const lo = basis === 'mean' || !p.pi ? p.fit : p.pi[0]
  const hi = basis === 'mean' || !p.pi ? p.fit : p.pi[1]
  const okLow = specLow === undefined || lo >= specLow - 1e-9
  const okHigh = specHigh === undefined || hi <= specHigh + 1e-9
  return { ok: okLow && okHigh, fit: p.fit, lo, hi }
}

/**
 * Computes one-factor-at-a-time (OFAT) process tolerances and alarm limits around a setpoint
 * across every continuous, non-monitored response with spec limits.
 * Uses the active predictor (`splitPlot.predict` when REML split-plot is active, else `fit.predict`).
 */
export function computeProcessTolerances(
  study: Study,
  opts: { setpoint?: number[]; basis?: ToleranceBasis; alarmFraction?: number } = {},
): ProcessTolerancesResult {
  const basis = opts.basis ?? study.analysis?.tolerances?.basis ?? DEFAULT_TOLERANCE_BASIS
  const alarmFraction = opts.alarmFraction ?? study.analysis?.tolerances?.alarmFraction ?? DEFAULT_ALARM_FRACTION
  const factorIds = study.design?.factorIds ?? []
  const factors = factorIds.map((id) => study.factors.find((f) => f.id === id)!)
  const k = factors.length
  const center = new Array(k).fill(0)
  const rawSp = opts.setpoint ?? study.analysis?.tolerances?.setpoint ?? study.analysis?.optimum ?? center
  const setpoint = rawSp.length === k ? [...rawSp] : center

  const specResponses: ProcessTolerancesResult['specResponses'] = []
  for (const response of study.responses) {
    if (response.kind !== 'continuous' || response.monitored) continue
    if (response.specLow === undefined && response.specHigh === undefined) continue
    const series = primarySeriesFor(study, response)
    if (!series) continue
    try {
      const analysis = analyzeSeries(study, series)
      const specLow = response.specLow !== undefined ? toDisplay(response.specLow, response.quantity, study.units) : undefined
      const specHigh = response.specHigh !== undefined ? toDisplay(response.specHigh, response.quantity, study.units) : undefined
      specResponses.push({ response, series, analysis, specLow, specHigh, checks: cavityChecks(study, response, analysis) })
    } catch {
      // Skip responses that don't have enough finished runs to fit yet.
    }
  }

  const checkPoint = (pt: number[]): { ok: boolean; failing: string[] } => {
    const failing: string[] = []
    for (const item of specResponses) {
      for (const check of item.checks) {
        if (!evaluateBound(check.analysis, pt, basis, item.specLow, item.specHigh).ok) failing.push(check.label)
      }
    }
    return { ok: failing.length === 0, failing }
  }

  const atSetpoint = checkPoint(setpoint)
  const region = designRegion(study)

  const sweep = (j: number, target: number): { coded: number; clipped: boolean; limiter: string | null } => {
    const start = setpoint[j]
    if (!atSetpoint.ok || Math.abs(target - start) < 1e-12) {
      return { coded: start, clipped: atSetpoint.ok, limiter: atSetpoint.ok ? null : (atSetpoint.failing[0] ?? null) }
    }
    const steps = 60
    let lastOk = start
    let firstFail: number | null = null
    let limiter: string | null = null
    for (let i = 1; i <= steps; i++) {
      const t = start + ((target - start) * i) / steps
      const pt = [...setpoint]
      pt[j] = t
      const res = checkPoint(pt)
      if (res.ok) {
        lastOk = t
      } else {
        firstFail = t
        limiter = res.failing[0] ?? null
        break
      }
    }
    if (firstFail === null) return { coded: target, clipped: true, limiter: null }
    let lo = lastOk
    let hi = firstFail
    for (let iter = 0; iter < 25; iter++) {
      const mid = (lo + hi) / 2
      const pt = [...setpoint]
      pt[j] = mid
      const res = checkPoint(pt)
      if (res.ok) lo = mid
      else {
        hi = mid
        limiter = res.failing[0] ?? limiter
      }
    }
    return { coded: lo, clipped: false, limiter }
  }

  const constraintWarnings: string[] = []
  const factorResults: FactorTolerance[] = factors.map((factor, j) => {
    const [boundLo, boundHi] = region.bounds[j] ?? [-1, 1]
    const spCoded = Math.min(boundHi, Math.max(boundLo, setpoint[j]))
    const spMetric = fromCoded(spCoded, factor.low, factor.high)
    const loSweep = sweep(j, boundLo)
    const hiSweep = sweep(j, boundHi)
    let lowMetric = fromCoded(loSweep.coded, factor.low, factor.high)
    let highMetric = fromCoded(hiSweep.coded, factor.low, factor.high)
    let clippedLow = loSweep.clipped
    let clippedHigh = hiSweep.clipped
    let limitingLow = loSweep.limiter
    let limitingHigh = hiSweep.limiter

    const constraint = moldingConstraintsFor(study, factor)
    if (constraint.min !== undefined && spMetric < constraint.min - 1e-9) {
      constraintWarnings.push(`${factor.name} setpoint (${fmtFactor(spMetric, factor, study)}) is below ${constraint.minSource ?? 'molding study'} minimum (${fmtFactor(constraint.min, factor, study)}).`)
    }
    if (constraint.max !== undefined && spMetric > constraint.max + 1e-9) {
      constraintWarnings.push(`${factor.name} setpoint (${fmtFactor(spMetric, factor, study)}) is above ${constraint.maxSource ?? 'molding study'} maximum (${fmtFactor(constraint.max, factor, study)}).`)
    }

    if (constraint.min !== undefined && constraint.min > lowMetric + 1e-9) {
      lowMetric = constraint.min
      clippedLow = false
      limitingLow = constraint.minSource ?? 'Molding study'
    }
    if (constraint.max !== undefined && constraint.max < highMetric - 1e-9) {
      highMetric = constraint.max
      clippedHigh = false
      limitingHigh = constraint.maxSource ?? 'Molding study'
    }
    if (lowMetric > highMetric + 1e-9) {
      constraintWarnings.push(`${factor.name} has no feasible tolerance window: ${limitingLow ?? 'lower bound'} (${fmtFactor(lowMetric, factor, study)}) exceeds ${limitingHigh ?? 'upper bound'} (${fmtFactor(highMetric, factor, study)}).`)
      highMetric = lowMetric
    }

    const effSetpoint = Math.min(highMetric, Math.max(lowMetric, spMetric))
    const minus = Math.max(0, effSetpoint - lowMetric)
    const plus = Math.max(0, highMetric - effSetpoint)
    return {
      factor,
      factorIndex: j,
      setpointCoded: spCoded,
      setpoint: spMetric,
      low: lowMetric,
      high: highMetric,
      minus,
      plus,
      alarmLow: effSetpoint - alarmFraction * minus,
      alarmHigh: effSetpoint + alarmFraction * plus,
      clippedLow,
      clippedHigh,
      limitingLow,
      limitingHigh,
    }
  })

  return {
    basis,
    alarmFraction,
    setpoint,
    setpointOk: atSetpoint.ok,
    failingAtSetpoint: atSetpoint.failing,
    constraintWarnings,
    specResponses,
    factors: factorResults,
  }
}

export interface SensitivityPoint {
  x: number
  fit: number
  lo: number
  hi: number
}

/** 41 points across the factor's tested range holding all other factors at `setpoint`. */
export function sensitivityCurve(
  study: Study,
  factorIndex: number,
  analysis: SeriesAnalysis,
  setpoint: number[],
  basis: ToleranceBasis,
): SensitivityPoint[] {
  const factorId = study.design?.factorIds[factorIndex]
  const factor = study.factors.find((f) => f.id === factorId)
  if (!factor) return []
  const region = designRegion(study)
  const [bLo, bHi] = region.bounds[factorIndex] ?? [-1, 1]
  const predict = analysis.splitPlot?.ok ? analysis.splitPlot.predict : analysis.fit.predict
  const conf = confidenceOf(basis)
  const n = 40
  const out: SensitivityPoint[] = []
  for (let i = 0; i <= n; i++) {
    const coded = bLo + ((bHi - bLo) * i) / n
    const pt = [...setpoint]
    pt[factorIndex] = coded
    const p = predict(pt, conf)
    const xMetric = fromCoded(coded, factor.low, factor.high)
    out.push({
      x: toDisplay(xMetric, factor.quantity, study.units),
      fit: p.fit,
      lo: basis === 'mean' || !p.pi ? p.fit : p.pi[0],
      hi: basis === 'mean' || !p.pi ? p.fit : p.pi[1],
    })
  }
  return out
}

export interface MonitoringLimit {
  partResponse: Response
  monitoredResponse: Response
  n: number
  slope: number
  intercept: number
  rSquared: number
  /**
   * Limits on the monitored output where the 95% prediction interval for a single part stays inside spec,
   * so a part made at the limit is still expected in spec (not just the average part).
   */
  limitLow: number | null
  limitHigh: number | null
  /** Where the fitted line itself crosses the spec limits (about half the parts out of spec at these values). */
  meanLimitLow: number | null
  meanLimitHigh: number | null
  /** True when the prediction interval is wider than the spec everywhere, so no monitoring window exists. */
  noMargin: boolean
  unit: string
}

export const MONITORING_CONFIDENCE = 0.95

/**
 * Fits each spec'd continuous part response (Y) against a monitored press output (X) using
 * simple linear regression over finished non-archived DOE runs, then converts the part spec
 * limits into implied limits on X (Johnson p247–250).
 */
export function computeMonitoringLimits(study: Study, monitoredId: string): MonitoringLimit[] {
  const monResp = study.responses.find((r) => r.id === monitoredId && r.kind === 'continuous')
  if (!monResp) return []
  const monSeries = primarySeriesFor(study, monResp)
  if (!monSeries) return []
  const monData = seriesData(study, monSeries)
  const monByRun = new Map(monData.runs.map((r, i) => [r.id, monData.y[i]]))
  const monUnit = unitLabel(monResp.quantity, study.units)

  const out: MonitoringLimit[] = []
  for (const part of study.responses) {
    if (part.id === monitoredId || part.kind !== 'continuous') continue
    if (part.specLow === undefined && part.specHigh === undefined) continue
    const partSeries = primarySeriesFor(study, part)
    if (!partSeries) continue
    const partData = seriesData(study, partSeries)
    const xs: number[] = []
    const ys: number[] = []
    partData.runs.forEach((r, i) => {
      const mx = monByRun.get(r.id)
      if (mx !== undefined && Number.isFinite(mx)) {
        xs.push(mx)
        ys.push(partData.y[i])
      }
    })
    if (xs.length < 3) continue

    const n = xs.length
    const xMean = xs.reduce((a, b) => a + b, 0) / n
    const yMean = ys.reduce((a, b) => a + b, 0) / n
    let sxx = 0
    let sxy = 0
    let syy = 0
    for (let i = 0; i < n; i++) {
      const dx = xs[i] - xMean
      const dy = ys[i] - yMean
      sxx += dx * dx
      sxy += dx * dy
      syy += dy * dy
    }
    if (sxx <= 1e-18) continue
    const slope = sxy / sxx
    const intercept = yMean - slope * xMean
    let sse = 0
    for (let i = 0; i < n; i++) sse += (ys[i] - (intercept + slope * xs[i])) ** 2
    const rSquared = syy > 1e-18 ? Math.max(0, 1 - sse / syy) : 0

    let limitLow: number | null = null
    let limitHigh: number | null = null
    if (Math.abs(slope) > 1e-12) {
      const specLow = part.specLow !== undefined ? toDisplay(part.specLow, part.quantity, study.units) : undefined
      const specHigh = part.specHigh !== undefined ? toDisplay(part.specHigh, part.quantity, study.units) : undefined
      const bounds: number[] = []
      if (specLow !== undefined) bounds.push((specLow - intercept) / slope)
      if (specHigh !== undefined) bounds.push((specHigh - intercept) / slope)
      if (specLow !== undefined && specHigh !== undefined) {
        limitLow = Math.min(bounds[0], bounds[1])
        limitHigh = Math.max(bounds[0], bounds[1])
      } else if (slope > 0) {
        limitLow = specLow !== undefined ? (specLow - intercept) / slope : null
        limitHigh = specHigh !== undefined ? (specHigh - intercept) / slope : null
      } else {
        limitLow = specHigh !== undefined ? (specHigh - intercept) / slope : null
        limitHigh = specLow !== undefined ? (specLow - intercept) / slope : null
      }
    }

    const specLowD = part.specLow !== undefined ? toDisplay(part.specLow, part.quantity, study.units) : undefined
    const specHighD = part.specHigh !== undefined ? toDisplay(part.specHigh, part.quantity, study.units) : undefined
    const pi = predictionLimits({ n, xMean, sxx, slope, intercept, sse, xs, specLow: specLowD, specHigh: specHighD, meanLow: limitLow, meanHigh: limitHigh })

    out.push({
      partResponse: part,
      monitoredResponse: monResp,
      n,
      slope,
      intercept,
      rSquared,
      limitLow: pi.low,
      limitHigh: pi.high,
      meanLimitLow: limitLow,
      meanLimitHigh: limitHigh,
      noMargin: pi.noMargin,
      unit: monUnit,
    })
  }
  return out
}

/**
 * Narrows the line's spec crossings to where the prediction interval for one part,
 * fit ± t · s · √(1 + 1/n + (x − x̄)² / Sxx), stays inside spec. The interval only gets wider away from x̄,
 * so the window is found by bisection between an in-spec point and each line crossing.
 */
function predictionLimits(p: {
  n: number
  xMean: number
  sxx: number
  slope: number
  intercept: number
  sse: number
  xs: number[]
  specLow?: number
  specHigh?: number
  meanLow: number | null
  meanHigh: number | null
}): { low: number | null; high: number | null; noMargin: boolean } {
  if (p.meanLow === null && p.meanHigh === null) return { low: null, high: null, noMargin: false }
  const df = p.n - 2
  const s = df > 0 ? Math.sqrt(p.sse / df) : 0
  const tq = df > 0 ? tQuantile(1 - (1 - MONITORING_CONFIDENCE) / 2, df) : 0
  const ok = (x: number) => {
    const fit = p.intercept + p.slope * x
    const half = tq * s * Math.sqrt(1 + 1 / p.n + (x - p.xMean) ** 2 / p.sxx)
    return (p.specLow === undefined || fit - half >= p.specLow - 1e-12) && (p.specHigh === undefined || fit + half <= p.specHigh + 1e-12)
  }
  // Start from a point inside the window: the middle of the line's crossings, else the data's mean or ends.
  const candidates = [
    p.meanLow !== null && p.meanHigh !== null ? (p.meanLow + p.meanHigh) / 2 : null,
    p.xMean,
    Math.min(...p.xs),
    Math.max(...p.xs),
  ].filter((v): v is number => v !== null && Number.isFinite(v))
  let start = candidates.find(ok)
  // For a one-sided spec where every observed point fell outside spec, probe further into the valid side
  // as long as the line moves away from the spec boundary faster than the prediction interval widens.
  if (start === undefined && (p.meanLow === null) !== (p.meanHigh === null)) {
    const asymptote = (tq * s) / Math.sqrt(p.sxx)
    if (Math.abs(p.slope) > asymptote + 1e-12) {
      const bound = p.meanLow ?? p.meanHigh!
      const dir = p.meanLow !== null ? 1 : -1
      const step0 = Math.max(Math.sqrt(p.sxx / p.n), Math.abs(bound - p.xMean), 1)
      for (let i = 0; i < 20; i++) {
        const probe = bound + dir * step0 * 2 ** i
        if (ok(probe)) {
          start = probe
          break
        }
      }
    }
  }
  if (start === undefined) return { low: null, high: null, noMargin: true }
  const edge = (target: number | null): number | null => {
    if (target === null) return null
    let inside = start
    let outside = target
    if (ok(outside)) return outside
    for (let i = 0; i < 60; i++) {
      const mid = (inside + outside) / 2
      if (ok(mid)) inside = mid
      else outside = mid
    }
    return inside
  }
  return { low: edge(p.meanLow), high: edge(p.meanHigh), noMargin: false }
}
