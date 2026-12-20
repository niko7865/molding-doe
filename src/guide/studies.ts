import { fitGateFreeze, fitPlateau, fitPowerDecay, freezeWithin, type FreezeFit, type PlateauFit, type PowerDecayFit } from '../stats/curves'
import type { Guide } from '../study/schema'

/**
 * The six scientific molding studies. Each returns plain numbers plus a suggestion; all advisory.
 * Inputs and outputs are metric; the UI converts for display.
 */

const finite = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v)

/** Below this R² a fit is shown but the result falls back to the raw points. */
export const MIN_FIT_R2 = 0.9

/** Fitted times are rounded up to the 0.1 s a press is set in, which errs on the safe side. */
const upToTenth = (t: number) => Math.ceil(t * 10 - 1e-9) / 10

/** Where a study's result came from: the fitted curve, or the measured points step by step. */
export type ResultBasis = 'fit' | 'data'

// 1. Viscosity curve -------------------------------------------------------------------------

export interface ViscosityPoint {
  rowIndex: number
  speed: number
  fillTime: number
  /** Plastic pressure, bar. */
  pressure: number
  /** Proportional to 1 / fill time (1/s). */
  shearRate: number
  /** Relative viscosity: plastic pressure × fill time (bar·s). */
  viscosity: number
  /** Drop from the previous (slower) point, as a fraction of its viscosity. */
  drop: number | null
  /** Viscosity on the fitted curve at this speed. */
  fitted?: number
  /** Peak pressure is at or above 90% of the press maximum, so the press may not hold speed. */
  pressureLimited?: boolean
}

export type ViscosityAxis = 'speed' | 'shear'

/**
 * How the level-off point is chosen.
 * 'step': the first speed from which a +50% faster speed changes viscosity by less than the threshold.
 * 'wr': Wareham & Ratzlaff (SPE ANTEC 1999; Johnson, Practical Statistical Methods for Injection
 * Molding, eq. 11.5): the speed where the curve falls to min + 2.5% of (max − min) relative viscosity.
 */
export type ViscosityMethod = 'step' | 'wr'

export interface ViscosityResult {
  points: ViscosityPoint[]
  /** Horizontal axis used for display: injection speed or effective shear rate (1/s). */
  xAxis: ViscosityAxis
  method: ViscosityMethod
  /** Where viscosity levels off on the display axis (speed, or shear rate when xAxis === 'shear'). */
  flatFrom: number | null
  /**
   * Injection speed (mm/s) where viscosity levels off. The result is always worked out against
   * injection speed, the setting on the press, so switching the display axis never changes it.
   */
  flatSpeed: number | null
  /** Fitted curve on the display axis, when fitting is on and at least four usable points are in. */
  fit: PowerDecayFit | null
  /** Whether the result came from the fitted curve (step method only) or the points. */
  basis: ResultBasis
  /** Wareham & Ratzlaff target relative viscosity (method 'wr'). */
  selectedViscosity: number | null
  /** Slowest fill time is at least 10 s or 40 times the fastest, the range the W&R rule expects. */
  wideRange: boolean
}

/** Standard relative x multiplier (+50%) used on the fitted curve so row spacing does not move the result. */
export const FIT_SPEED_STEP = 1.5

/** Peak pressure at or above this fraction of the press maximum counts as pressure-limited (Kulkarni p193). */
export const PRESSURE_LIMIT_FRACTION = 0.9

/** Slowest of `xs` from which every further step changes `values` by less than `threshold` (and doesn't trend upward). */
function levelsOffFrom(xs: number[], values: number[], threshold: number): number | null {
  if (xs.length < 3) return null
  if (values.at(-1)! > values[0]) return null
  let from: number | null = null
  for (let i = xs.length - 2; i >= 0; i--) {
    const drop = (values[i] - values[i + 1]) / values[i]
    if (drop < threshold && drop > -threshold) from = xs[i]
    else break
  }
  return from
}

/**
 * Lowest x in [minX, maxX] where increasing x by FIT_SPEED_STEP (+50%) drops
 * fitted viscosity by less than `threshold`. Independent of how closely the user spaced rows.
 */
function fittedFlatFrom(fit: PowerDecayFit, minX: number, maxX: number, threshold: number): number | null {
  const c = 1 - FIT_SPEED_STEP ** -fit.m
  if (threshold >= c) return minX
  if (!(fit.floor > 0)) return null
  const exact = ((fit.k * (c - threshold)) / (threshold * fit.floor)) ** (1 / fit.m)
  if (!Number.isFinite(exact) || exact > maxX) return null
  const rounded = exact >= 10 ? Math.ceil(exact - 1e-9) : exact >= 1 ? upToTenth(exact) : Math.ceil(exact * 100 - 1e-9) / 100
  return Math.max(minX, Math.min(maxX, rounded))
}

/** Linearly interpolates the effective shear rate at an injection speed from points sorted by speed. */
function shearAtSpeed(points: ViscosityPoint[], speed: number): number | null {
  if (!points.length) return null
  if (speed <= points[0].speed) return points[0].shearRate
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    if (speed <= b.speed) {
      const span = b.speed - a.speed
      if (!(span > 0)) return b.shearRate
      return a.shearRate + ((speed - a.speed) / span) * (b.shearRate - a.shearRate)
    }
  }
  return points.at(-1)!.shearRate
}

/**
 * Wareham & Ratzlaff: the speed where the measured curve (points sorted by speed) falls to the
 * target viscosity, interpolated between points. When the curve crosses more than once (it rises
 * again at the fastest speeds), the fastest crossing is used, as in Johnson's worksheet.
 */
function warehamRatzlaff(points: ViscosityPoint[]): { target: number; speed: number | null } | null {
  if (points.length < 3) return null
  const vs = points.map((p) => p.viscosity)
  const max = Math.max(...vs)
  const min = Math.min(...vs)
  const target = min + 0.025 * (max - min)
  let speed: number | null = null
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    if (a.viscosity > target && b.viscosity <= target) {
      const t = (a.viscosity - target) / (a.viscosity - b.viscosity)
      speed = a.speed + t * (b.speed - a.speed)
    }
  }
  if (speed === null && points[0].viscosity <= target) speed = points[0].speed
  return { target, speed: speed === null ? null : speed >= 10 ? Math.round(speed * 10) / 10 : Math.round(speed * 100) / 100 }
}

/** Default viscosity change, in percent, below which the curve counts as level. */
export const DEFAULT_FLAT_THRESHOLD = 10

export function viscosityCurve(v: NonNullable<Guide['viscosity']>, maxPressure?: number): ViscosityResult {
  const threshold = (v.threshold ?? DEFAULT_FLAT_THRESHOLD) / 100
  const xAxis: ViscosityAxis = v.xAxis ?? 'speed'
  const method: ViscosityMethod = v.method ?? 'step'
  const raw = v.rows
    .flatMap((r, rowIndex) =>
      finite(r.speed) && finite(r.fillTime) && finite(r.pressure) && r.fillTime! > 0
        ? [{ rowIndex, speed: r.speed!, fillTime: r.fillTime!, shearRate: 1 / r.fillTime!, pressure: r.pressure! * v.ratio }]
        : [],
    )
    .sort((a, b) => a.speed - b.speed || a.shearRate - b.shearRate)
  const points: ViscosityPoint[] = raw.map((r, i) => {
    const viscosity = r.pressure * r.fillTime
    const prev = i > 0 ? raw[i - 1].pressure * raw[i - 1].fillTime : null
    const pressureLimited = maxPressure !== undefined && r.pressure >= PRESSURE_LIMIT_FRACTION * maxPressure
    return { ...r, viscosity, drop: prev === null ? null : (prev - viscosity) / prev, pressureLimited }
  })
  // Exclude pressure-limited points from the fit and level-off check when enough reliable points remain.
  const reliable = points.filter((p) => !p.pressureLimited)
  const active = reliable.length >= 3 ? reliable : points
  const fillTimes = active.map((p) => p.fillTime)
  const wideRange = fillTimes.length > 0 && (Math.max(...fillTimes) >= 10 || Math.max(...fillTimes) >= 40 * Math.min(...fillTimes))
  const fitOn = (xs: number[]) => (v.fit === false || new Set(xs).size < 4 ? null : fitPowerDecay(xs, active.map((p) => p.viscosity)))
  const speeds = active.map((p) => p.speed)
  const speedFit = fitOn(speeds)
  const shownFit = xAxis === 'shear' ? fitOn(active.map((p) => p.shearRate)) : speedFit
  const shown = shownFit ? points.map((p) => ({ ...p, fitted: shownFit.predict(xAxis === 'shear' ? p.shearRate : p.speed) })) : points
  const onAxis = (speed: number | null) => (speed === null ? null : xAxis === 'shear' ? shearAtSpeed(active, speed) : speed)
  const base = { xAxis, method, fit: shownFit, wideRange }

  if (method === 'wr') {
    const wr = warehamRatzlaff(active)
    const speed = wr?.speed ?? null
    return { ...base, points: shown, flatSpeed: speed, flatFrom: onAxis(speed), basis: 'data', selectedViscosity: wr?.target ?? null }
  }
  // Shear thinning means viscosity falls with speed; anything else is not a curve to level off.
  if (speedFit && speedFit.r2 >= MIN_FIT_R2 && speedFit.k > 0) {
    const speed = fittedFlatFrom(speedFit, speeds[0], speeds.at(-1)!, threshold)
    return { ...base, points: shown, flatSpeed: speed, flatFrom: onAxis(speed), basis: 'fit', selectedViscosity: null }
  }
  const speed = levelsOffFrom(speeds, active.map((p) => p.viscosity), threshold)
  return { ...base, points: shown, flatSpeed: speed, flatFrom: onAxis(speed), basis: 'data', selectedViscosity: null }
}

// 2. Cavity balance --------------------------------------------------------------------------

export interface BalanceResult {
  /** Mean fill-only weight per cavity (null where no shots were weighed). */
  means: (number | null)[]
  /** Individual finite fill-only shot weights per cavity. */
  shotsPerCavity: number[][]
  shots: number
  /** Average of the cavity means. */
  average: number | null
  /**
   * Each cavity's variation from the average, percent: (cavity − average) / average × 100, positive
   * when the cavity fills more (Kulkarni p185, who writes it with the opposite sign).
   */
  variation: (number | null)[]
  /** Spread between the heaviest and lightest cavity as a percent of the average: (heaviest − lightest) / average × 100. */
  imbalance: number | null
  /** Largest |variation from average|, percent. */
  maxVariation: number | null
  heaviest: number | null
  lightest: number | null
}

const meanOf = (v: number[]) => v.reduce((a, x) => a + x, 0) / v.length

/** Variation from average and spread for a set of cavity weights (null entries are cavities not weighed). */
function balanceOf(means: (number | null)[]) {
  const known = means.flatMap((m, c) => (m === null ? [] : [{ m, c }]))
  if (known.length < 2) return null
  const average = meanOf(known.map((k) => k.m))
  if (!(average > 0)) return null
  const hi = known.reduce((a, x) => (x.m > a.m ? x : a))
  const lo = known.reduce((a, x) => (x.m < a.m ? x : a))
  const variation = means.map((m) => (m === null ? null : ((m - average) / average) * 100))
  return {
    average,
    variation,
    imbalance: ((hi.m - lo.m) / average) * 100,
    maxVariation: Math.max(...variation.filter((v): v is number => v !== null).map(Math.abs)),
    heaviest: hi.c,
    lightest: lo.c,
  }
}

export function cavityBalance(b: NonNullable<Guide['balance']>, cavities: number): BalanceResult {
  const shotsPerCavity = Array.from({ length: cavities }, (_, c) => b.rows.map((r) => r[c]).filter(finite))
  const means = shotsPerCavity.map((v) => (v.length ? meanOf(v) : null))
  const bal = balanceOf(means)
  if (!bal) return { means, shotsPerCavity, shots: 0, average: null, variation: means.map(() => null), imbalance: null, maxVariation: null, heaviest: null, lightest: null }
  return { means, shotsPerCavity, shots: b.rows.filter((r) => r.some(finite)).length, ...bal }
}

export interface ShortShotLevel {
  /** Approximate fill of the fullest cavity, percent. */
  fill: number
  imbalance: number
  variation: (number | null)[]
}

export type ImbalanceCause = 'flow-channels' | 'venting-or-wall' | 'balanced' | null

export interface ShortShotSeries {
  levels: ShortShotLevel[]
  /**
   * Likely cause from the pattern (Kulkarni p184): imbalanced already at the smallest short shot
   * points at runner and gate sizes; balanced early but not later points at venting or wall thickness.
   */
  cause: ImbalanceCause
}

/** Short-shot series plus the full (95–98%) shots, smallest fill first. Needs a level at or under 25% fill to judge the cause. */
export function shortShotSeries(b: NonNullable<Guide['balance']>, cavities: number, allowable = b.allowable ?? DEFAULT_ALLOWABLE_IMBALANCE): ShortShotSeries {
  const full = cavityBalance(b, cavities)
  const levels: ShortShotLevel[] = (b.series ?? [])
    .flatMap((r) => {
      if (!finite(r.fill)) return []
      const bal = balanceOf(Array.from({ length: cavities }, (_, c) => (finite(r.weights[c]) ? r.weights[c]! : null)))
      return bal ? [{ fill: r.fill!, imbalance: bal.imbalance, variation: bal.variation }] : []
    })
    .sort((x, y) => x.fill - y.fill)
  if (full.imbalance !== null) levels.push({ fill: 97, imbalance: full.imbalance, variation: full.variation })
  const early = levels.find((l) => l.fill <= 25)
  const late = levels.filter((l) => l.fill >= 40)
  let cause: ImbalanceCause = null
  if (early && late.length) {
    if (early.imbalance > allowable) cause = 'flow-channels'
    else if (late.some((l) => l.imbalance > allowable)) cause = 'venting-or-wall'
    else cause = 'balanced'
  }
  return { levels, cause }
}

/** Default allowable cavity imbalance (spread as a percent of the average), in percent. Johnson p257: fill-only weights within 5% of each other. */
export const DEFAULT_ALLOWABLE_IMBALANCE = 5

/** Good within the allowable imbalance, poor beyond twice it. */
export function balanceVerdict(imbalance: number, allowable = DEFAULT_ALLOWABLE_IMBALANCE): 'good' | 'watch' | 'poor' {
  return imbalance <= allowable ? 'good' : imbalance <= 2 * allowable ? 'watch' : 'poor'
}

// 3. Pressure drop ---------------------------------------------------------------------------

export interface PressureDropResult {
  segments: { segment: string; pressure: number; drop: number }[]
  /** Last segment's pressure as a fraction of the press maximum. */
  usage: number | null
  verdict: 'ok' | 'tight' | 'limited' | null
  /** True when a later segment has a lower cumulative pressure than the one before it. */
  nonIncreasing: boolean
}

export function pressureDrop(p: NonNullable<Guide['pressureDrop']>, maxPressure: number | undefined): PressureDropResult {
  const rows = p.rows.filter((r) => finite(r.pressure)).map((r) => ({ segment: r.segment, pressure: r.pressure! * p.ratio }))
  const segments = rows.map((r, i) => ({ ...r, drop: r.pressure - (i > 0 ? rows[i - 1].pressure : 0) }))
  const last = segments.at(-1)?.pressure
  const usage = last !== undefined && maxPressure ? last / maxPressure : null
  const nonIncreasing = segments.some((s, i) => i > 0 && s.drop < 0)
  return { segments, usage, verdict: usage === null ? null : usage >= 0.9 ? 'limited' : usage >= 0.8 ? 'tight' : 'ok', nonIncreasing }
}

// 4. Gate seal -------------------------------------------------------------------------------

export interface GateSealCavity {
  /** 0-based cavity index. */
  cavity: number
  points: { time: number; weight: number }[]
  sealTime: number | null
  stillRising: boolean
  predicted: number | null
  basis: ResultBasis
  fit: FreezeFit | null
}

export interface GateSealResult {
  /** Points of the governing cavity (the one that seals last). */
  points: { time: number; weight: number }[]
  /** First hold time after which the weight stays within the tolerance of its maximum (latest across cavities). */
  sealTime: number | null
  /** Seal time plus a margin: 10% of it, at least 1 s (Kulkarni p205; Johnson p264). */
  suggested: number | null
  /** The weight was still rising at the longest hold time tested (in any cavity). */
  stillRising: boolean
  /** Gate freeze-off curve of the governing cavity, when fitting is on and at least four hold times are in. */
  fit: FreezeFit | null
  basis: ResultBasis
  /** Seal time the fit predicts beyond the longest hold time tested. */
  predicted: number | null
  /** Each weighed cavity's own result, in cavity order. One entry for a single-cavity study. */
  cavities: GateSealCavity[]
  /** Index into `cavities` of the cavity the result comes from. */
  governing: number
}

/** Default weight change, in percent of the maximum, within which the gate counts as sealed. */
export const DEFAULT_SEAL_TOLERANCE = 0.1

/** Smallest margin added to the seal time, seconds (Kulkarni p205: about 1 s; Johnson p264: ½–2 s). */
export const MIN_SEAL_MARGIN = 1

/** Weights of one cavity from a gate seal row: `weight` is cavity 1, `others[i]` cavity i + 2. */
export function gateSealWeight(r: { weight: number | null; others?: (number | null)[] }, cavity: number): number | null {
  return cavity === 0 ? r.weight : (r.others?.[cavity - 1] ?? null)
}

const withSealMargin = (t: number) => upToTenth(t + Math.max(MIN_SEAL_MARGIN, t * 0.1))

function gateSealCavity(points: { time: number; weight: number }[], g: NonNullable<Guide['gateSeal']>, cavity: number): GateSealCavity {
  const none = { cavity, points, sealTime: null, stillRising: false, predicted: null, basis: 'data' as const, fit: null }
  if (points.length < 3) return none
  const fraction = (g.tolerance ?? DEFAULT_SEAL_TOLERANCE) / 100
  const fit = g.fit === false || new Set(points.map((p) => p.time)).size < 4 ? null : fitGateFreeze(points.map((p) => p.time), points.map((p) => p.weight))
  if (fit && fit.r2 >= MIN_FIT_R2 && fit.c > 0) {
    // Sealed once the fitted weight is within the tolerance of the sealed weight.
    const t = upToTenth(Math.max(points[0].time, freezeWithin(fit, fit.sealed * fraction)))
    const last = points.at(-1)!.time
    if (t > last) return { ...none, stillRising: true, fit, basis: 'fit', predicted: t }
    return { ...none, sealTime: t, fit, basis: 'fit' }
  }
  const max = Math.max(...points.map((p) => p.weight))
  const tol = max * fraction
  const n = points.length
  // Anchor at the last point within tolerance of the maximum so slight downward noise at the end doesn't shift seal time.
  let end = n - 1
  while (end > 0 && points[end].weight < max - tol) end--
  let idx = end
  while (idx > 0 && points[idx - 1].weight >= max - tol) idx--
  const stillRising = idx === n - 1 && points[n - 1].weight - points[n - 2].weight > tol
  if (stillRising) return { ...none, stillRising, fit }
  return { ...none, sealTime: points[idx].time, fit }
}

export function gateSeal(g: NonNullable<Guide['gateSeal']>, cavityCount = 1): GateSealResult {
  const cavities: GateSealCavity[] = []
  for (let c = 0; c < Math.max(1, cavityCount); c++) {
    const points = g.rows
      .flatMap((r) => {
        const w = gateSealWeight(r, c)
        return finite(r.time) && finite(w) ? [{ time: r.time!, weight: w }] : []
      })
      .sort((a, b) => a.time - b.time)
    if (c === 0 || points.length) cavities.push(gateSealCavity(points, g, c))
  }
  // The cavity that seals last sets the hold time; one still rising beats any that sealed.
  const ready = cavities.filter((c) => c.points.length >= 3)
  const rank = (c: GateSealCavity) => (c.stillRising ? 1e9 + (c.predicted ?? 0) : (c.sealTime ?? -1))
  const pick = ready.length ? ready.reduce((a, c) => (rank(c) > rank(a) ? c : a)) : cavities[0]
  const governing = cavities.indexOf(pick)
  return {
    points: pick.points,
    sealTime: pick.stillRising ? null : pick.sealTime,
    suggested: !pick.stillRising && pick.sealTime !== null ? withSealMargin(pick.sealTime) : null,
    stillRising: pick.stillRising,
    fit: pick.fit,
    basis: pick.basis,
    predicted: pick.predicted,
    cavities,
    governing,
  }
}

// 5. Cooling time ----------------------------------------------------------------------------

export interface CoolingResult {
  points: { time: number; value: number }[]
  /** Shortest cooling time from which every longer time is in spec (or stable without a spec). */
  shortest: number | null
  basis: 'spec' | 'stable' | null
  /** Value = plateau − gap · e^(−(t − t0)/τ), when fitting is on and at least four times are in. */
  fit: PlateauFit | null
  /** Whether `shortest` comes from the fitted curve or the measured points. */
  source: ResultBasis
  /** Shortest time the fit predicts beyond the longest time tested. */
  predicted: number | null
  /** True when a spec is given and even the shortest cooling time tested was already inside spec. */
  unbracketed: boolean
}

/** Settled once within this fraction of the change seen over the times tested. */
export const STABLE_FRACTION = 0.05

/** First time from which the fitted curve stays in spec (or settled); null if it never does. */
function fittedShortest(f: PlateauFit, c: NonNullable<Guide['cooling']>, hasSpec: boolean): number | null {
  // Time at which the remaining gap to the plateau shrinks to `room` (≥ 0).
  const reach = (room: number) => (room <= 0 ? null : Math.abs(f.gap) <= room ? f.x0 : f.x0 + f.tau * Math.log(Math.abs(f.gap) / room))
  if (!hasSpec) return reach(STABLE_FRACTION * Math.abs(f.gap))
  if (c.specLow !== undefined && c.specHigh !== undefined && c.specLow > c.specHigh) return null
  if ((c.specLow !== undefined && f.plateau < c.specLow) || (c.specHigh !== undefined && f.plateau > c.specHigh)) return null
  // Rising curves approach from below, so only the low limit can be broken; falling ones only the high.
  if (f.gap > 0) return c.specLow === undefined ? f.x0 : reach(f.plateau - c.specLow)
  return c.specHigh === undefined ? f.x0 : reach(c.specHigh - f.plateau)
}

export function coolingTime(c: NonNullable<Guide['cooling']>): CoolingResult {
  const points = c.rows
    .filter((r) => finite(r.time) && finite(r.value))
    .map((r) => ({ time: r.time!, value: r.value! }))
    .sort((a, b) => a.time - b.time)
  if (points.length < 3) return { points, shortest: null, basis: null, fit: null, source: 'data', predicted: null, unbracketed: false }
  const hasSpec = c.specLow !== undefined || c.specHigh !== undefined
  const basis = hasSpec ? 'spec' : 'stable'
  const fit = c.fit === false || new Set(points.map((p) => p.time)).size < 4 ? null : fitPlateau(points.map((p) => p.time), points.map((p) => p.value))
  if (fit && fit.r2 >= MIN_FIT_R2 && fit.tau > 0 && fit.gap !== 0) {
    const exact = fittedShortest(fit, c, hasSpec)
    const t = exact === null ? null : upToTenth(exact)
    const last = points.at(-1)!.time
    if (t === null) return { points, shortest: null, basis, fit, source: 'fit', predicted: null, unbracketed: false }
    if (t > last) return { points, shortest: null, basis, fit, source: 'fit', predicted: t, unbracketed: false }
    const unbracketed = hasSpec && exact !== null && exact <= points[0].time + 1e-9
    return { points, shortest: t, basis, fit, source: 'fit', predicted: null, unbracketed }
  }
  const ok = hasSpec
    ? (v: number) => (c.specLow === undefined || v >= c.specLow) && (c.specHigh === undefined || v <= c.specHigh)
    : (() => {
        const values = points.map((p) => p.value)
        const range = Math.max(...values) - Math.min(...values)
        const final = values.at(-1)!
        return (v: number) => Math.abs(v - final) <= STABLE_FRACTION * range
      })()
  let idx = points.length
  while (idx > 0 && ok(points[idx - 1].value)) idx--
  const shortest = idx < points.length ? points[idx].time : null
  return { points, shortest, basis, fit, source: 'data', predicted: null, unbracketed: hasSpec && idx === 0 }
}

// 6. Process window --------------------------------------------------------------------------

export interface WindowResult {
  good: { temp: number; hold: number }[]
  bad: { temp: number; hold: number; outcome: string }[]
  /** Largest defect-free box of good settings: the process window, and a starting point for DOE ranges. */
  temp: [number, number] | null
  hold: [number, number] | null
  /** The box had to shrink to leave defects out. */
  trimmed: boolean
}

type Box = { temp: [number, number]; hold: [number, number] }
const inside = (p: { temp: number; hold: number }, b: Box) => p.temp >= b.temp[0] && p.temp <= b.temp[1] && p.hold >= b.hold[0] && p.hold <= b.hold[1]

export function processWindow(w: Pick<NonNullable<Guide['window']>, 'rows'>): WindowResult {
  const rows = w.rows.filter((r) => finite(r.temp) && finite(r.hold)).map((r) => ({ temp: r.temp!, hold: r.hold!, outcome: r.outcome }))
  const good = rows.filter((r) => r.outcome === 'good')
  const bad = rows.filter((r) => r.outcome !== 'good')
  const none = { good, bad, temp: null, hold: null, trimmed: false }
  if (good.length < 2) return none
  const ts = [...new Set(good.map((g) => g.temp))].sort((a, b) => a - b)
  const hs = [...new Set(good.map((g) => g.hold))].sort((a, b) => a - b)
  if (ts.length < 2 || hs.length < 2) return none
  const full: Box = { temp: [ts[0], ts.at(-1)!], hold: [hs[0], hs.at(-1)!] }
  if (!bad.some((b) => inside(b, full))) return { good, bad, temp: full.temp, hold: full.hold, trimmed: false }

  // Exact search over all defect-free rectangles spanned by good settings: maximizes enclosed good
  // points, breaking ties by largest normalized area and then closeness to the good-point centroid.
  const tSpan = full.temp[1] - full.temp[0]
  const hSpan = full.hold[1] - full.hold[0]
  const meanT = good.reduce((a, g) => a + g.temp, 0) / good.length
  const meanH = good.reduce((a, g) => a + g.hold, 0) / good.length
  let best: { box: Box; count: number; area: number; dist: number } | null = null
  for (let i1 = 0; i1 < ts.length; i1++) {
    for (let i2 = i1 + 1; i2 < ts.length; i2++) {
      for (let j1 = 0; j1 < hs.length; j1++) {
        for (let j2 = j1 + 1; j2 < hs.length; j2++) {
          const box: Box = { temp: [ts[i1], ts[i2]], hold: [hs[j1], hs[j2]] }
          if (bad.some((b) => inside(b, box))) continue
          const count = good.filter((g) => inside(g, box)).length
          const area = ((ts[i2] - ts[i1]) / tSpan) * ((hs[j2] - hs[j1]) / hSpan)
          const dist = Math.hypot(((ts[i1] + ts[i2]) / 2 - meanT) / tSpan, ((hs[j1] + hs[j2]) / 2 - meanH) / hSpan)
          if (
            !best ||
            count > best.count ||
            (count === best.count && (area > best.area + 1e-9 || (Math.abs(area - best.area) <= 1e-9 && dist < best.dist - 1e-9)))
          ) {
            best = { box, count, area, dist }
          }
        }
      }
    }
  }
  if (!best) return { ...none, trimmed: true }
  return { good, bad, temp: best.box.temp, hold: best.box.hold, trimmed: true }
}

// Status -------------------------------------------------------------------------------------

export type GuideKey = keyof Guide
export type GuideStatus = 'done' | 'skipped' | 'open'

/** Done once the study has enough data for its suggestion. */
export function guideStatus(guide: Guide | undefined, key: GuideKey, cavities: number, maxPressure?: number): GuideStatus {
  const g = guide?.[key]
  if (!g) return 'open'
  if (g.skipped) return 'skipped'
  switch (key) {
    case 'viscosity':
      return viscosityCurve(guide!.viscosity!, maxPressure).points.length >= 3 ? 'done' : 'open'
    case 'balance':
      return cavityBalance(guide!.balance!, cavities).imbalance !== null ? 'done' : 'open'
    case 'pressureDrop':
      return pressureDrop(guide!.pressureDrop!, maxPressure).segments.length >= 2 ? 'done' : 'open'
    case 'gateSeal':
      return gateSeal(guide!.gateSeal!, cavities).points.length >= 3 ? 'done' : 'open'
    case 'cooling':
      return coolingTime(guide!.cooling!).points.length >= 3 ? 'done' : 'open'
    case 'window':
      return processWindow(guide!.window!).good.length >= 2 ? 'done' : 'open'
  }
}
