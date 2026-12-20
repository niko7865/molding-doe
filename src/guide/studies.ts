import { isotonicAuto, isotonicDecreasing, isotonicIncreasing } from '../stats/monotone'
import type { Guide } from '../study/schema'

/**
 * The scientific molding studies. Each returns plain numbers plus a suggestion; all advisory.
 * Inputs and outputs are metric; the UI converts for display.
 */

const finite = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v)

/** Times with a margin are rounded up to the 0.1 s a press is set in, which errs on the safe side. */
const upToTenth = (t: number) => Math.ceil(t * 10 - 1e-9) / 10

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
  /** Peak pressure is at or above 90% of the press maximum, so the press may not hold speed. */
  pressureLimited?: boolean
  /**
   * Viscosity after monotone smoothing (never rising with speed), the value the level-off rules
   * use. Equals `viscosity` when smoothing is off; missing on points left out as pressure-limited.
   */
  smoothed?: number
}

export type ViscosityAxis = 'speed' | 'shear'

/**
 * How the level-off point is chosen. 'wr' is the default: it is judged against the curve's whole
 * drop, so it always lands inside the speeds tested.
 * 'step': the first speed from which each faster step changes viscosity by less than the threshold.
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
  /** Readings were monotone-smoothed before the level-off rule was applied. */
  smooth: boolean
  /** Wareham & Ratzlaff target relative viscosity (method 'wr'). */
  selectedViscosity: number | null
  /** Slowest fill time is at least 10 s or 40 times the fastest, the range the W&R rule expects. */
  wideRange: boolean
}

/** Peak pressure at or above this fraction of the press maximum counts as pressure-limited (Kulkarni p193). */
export const PRESSURE_LIMIT_FRACTION = 0.9

/** Slowest of `xs` from which every further step changes `values` by less than `threshold` (and doesn't trend upward). */
function levelsOffFrom(xs: number[], values: number[], threshold: number): number | null {
  if (xs.length < 3) return null
  if (values.at(-1)! >= values[0]) return null
  let from: number | null = null
  for (let i = xs.length - 2; i >= 0; i--) {
    const drop = (values[i] - values[i + 1]) / values[i]
    if (drop < threshold && drop > -threshold) from = xs[i]
    else break
  }
  return from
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
  if (!(max > min) || points[0].viscosity <= points.at(-1)!.viscosity) return { target, speed: null }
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

/**
 * `ratio`: the press's intensification ratio (plastic ÷ shown pressure; 1 on presses that show
 * plastic pressure). Readings are multiplied by it, so `maxPressure` is a plastic pressure too.
 */
export function viscosityCurve(v: NonNullable<Guide['viscosity']>, maxPressure?: number, ratio = 1): ViscosityResult {
  const threshold = (v.threshold ?? DEFAULT_FLAT_THRESHOLD) / 100
  const xAxis: ViscosityAxis = v.xAxis ?? 'speed'
  const method: ViscosityMethod = v.method ?? 'wr'
  const smooth = v.smooth !== false
  const raw = v.rows
    .flatMap((r, rowIndex) =>
      finite(r.speed) && finite(r.fillTime) && finite(r.pressure) && r.fillTime! > 0
        ? [{ rowIndex, speed: r.speed!, fillTime: r.fillTime!, shearRate: 1 / r.fillTime!, pressure: r.pressure! * ratio }]
        : [],
    )
    .sort((a, b) => a.speed - b.speed || a.shearRate - b.shearRate)
  const points: ViscosityPoint[] = raw.map((r, i) => {
    const viscosity = r.pressure * r.fillTime
    const prev = i > 0 ? raw[i - 1].pressure * raw[i - 1].fillTime : null
    const pressureLimited = maxPressure !== undefined && r.pressure >= PRESSURE_LIMIT_FRACTION * maxPressure
    return { ...r, viscosity, drop: prev === null ? null : (prev - viscosity) / prev, pressureLimited }
  })
  // Exclude pressure-limited points from the level-off check when enough reliable points remain.
  const reliable = points.filter((p) => !p.pressureLimited)
  const used = reliable.length >= 3 ? reliable : points
  // Smooth noisy readings so viscosity never rises with speed (shear thinning), then judge level-off
  // on the smoothed values. No curve shape is assumed, so it can't fail to level off on its own.
  const smoothedValues = smooth ? isotonicDecreasing(used.map((p) => p.viscosity)) : used.map((p) => p.viscosity)
  used.forEach((p, i) => (p.smoothed = smoothedValues[i]))
  const active = used.map((p) => ({ ...p, viscosity: p.smoothed! }))
  const fillTimes = active.map((p) => p.fillTime)
  const wideRange = fillTimes.length > 0 && (Math.max(...fillTimes) >= 10 || Math.max(...fillTimes) >= 40 * Math.min(...fillTimes))
  const speeds = active.map((p) => p.speed)
  const onAxis = (speed: number | null) => (speed === null ? null : xAxis === 'shear' ? shearAtSpeed(active, speed) : speed)
  const base = { points, xAxis, method, smooth, wideRange }

  if (method === 'wr') {
    const wr = warehamRatzlaff(active)
    const speed = wr?.speed ?? null
    return { ...base, flatSpeed: speed, flatFrom: onAxis(speed), selectedViscosity: wr?.target ?? null }
  }
  const speed = levelsOffFrom(speeds, active.map((p) => p.viscosity), threshold)
  return { ...base, flatSpeed: speed, flatFrom: onAxis(speed), selectedViscosity: null }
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
  segments: { rowIndex: number; segment: string; pressure: number; drop: number }[]
  /** Last segment's pressure as a fraction of the press maximum. */
  usage: number | null
  verdict: 'ok' | 'tight' | 'limited' | null
  /** True when a later segment has a lower cumulative pressure than the one before it. */
  nonIncreasing: boolean
}

/** Readings are multiplied by `ratio`, the press's intensification ratio (1 for a plastic-pressure readout). */
export function pressureDrop(p: NonNullable<Guide['pressureDrop']>, maxPressure: number | undefined, ratio = 1): PressureDropResult {
  const rows = p.rows.flatMap((r, rowIndex) => finite(r.pressure) ? [{ rowIndex, segment: r.segment, pressure: r.pressure! * ratio }] : [])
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
  /** Measured weights, with `smoothed`: the monotone (never falling) fit the seal rule reads. */
  points: { rowIndex: number; time: number; weight: number; smoothed: number }[]
  sealTime: number | null
  stillRising: boolean
}

export interface GateSealResult {
  /** Points of the governing cavity (the one that seals last). */
  points: { rowIndex: number; time: number; weight: number; smoothed: number }[]
  /** First hold time after which the weight stays within the tolerance of its maximum (latest across cavities). */
  sealTime: number | null
  /** Seal time plus a margin: 10% of it, at least 1 s (Kulkarni p205; Johnson p264). */
  suggested: number | null
  /** The weight was still rising at the longest hold time tested (in any cavity). */
  stillRising: boolean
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

function gateSealCavity(raw: { rowIndex: number; time: number; weight: number }[], g: NonNullable<Guide['gateSeal']>, cavity: number): GateSealCavity {
  // Part weight can only rise with hold time, so a dip is noise: smooth it out before reading the seal.
  const fitted = g.smooth === false ? raw.map((p) => p.weight) : isotonicIncreasing(raw.map((p) => p.weight))
  const points = raw.map((p, i) => ({ ...p, smoothed: fitted[i] }))
  const none = { cavity, points, sealTime: null, stillRising: false }
  if (points.length < 3) return none
  const fraction = (g.tolerance ?? DEFAULT_SEAL_TOLERANCE) / 100
  const w = points.map((p) => p.smoothed)
  const max = Math.max(...w)
  const tol = max * fraction
  const n = points.length
  // Anchor at the last point within tolerance of the maximum so slight downward noise at the end doesn't shift seal time.
  let end = n - 1
  while (end > 0 && w[end] < max - tol) end--
  let idx = end
  while (idx > 0 && w[idx - 1] >= max - tol) idx--
  const stillRising = idx === n - 1 && w[n - 1] - w[n - 2] > tol
  if (stillRising) return { ...none, stillRising }
  return { ...none, sealTime: points[idx].time }
}

export function gateSeal(g: NonNullable<Guide['gateSeal']>, cavityCount = 1): GateSealResult {
  const cavities: GateSealCavity[] = []
  for (let c = 0; c < Math.max(1, cavityCount); c++) {
    const points = g.rows
      .flatMap((r, rowIndex) => {
        const w = gateSealWeight(r, c)
        return finite(r.time) && finite(w) ? [{ rowIndex, time: r.time!, weight: w }] : []
      })
      .sort((a, b) => a.time - b.time)
    if (c === 0 || points.length) cavities.push(gateSealCavity(points, g, c))
  }
  // The cavity that seals last sets the hold time; one still rising beats any that sealed.
  const ready = cavities.filter((c) => c.points.length >= 3)
  const rank = (c: GateSealCavity) => (c.stillRising ? 1e9 : (c.sealTime ?? -1))
  const pick = ready.length ? ready.reduce((a, c) => (rank(c) > rank(a) ? c : a)) : cavities[0]
  const governing = cavities.indexOf(pick)
  return {
    points: pick.points,
    sealTime: pick.stillRising ? null : pick.sealTime,
    suggested: !pick.stillRising && pick.sealTime !== null ? withSealMargin(pick.sealTime) : null,
    stillRising: pick.stillRising,
    cavities,
    governing,
  }
}

// 4b. Separating pack and hold ----------------------------------------------------------------

/**
 * Weight gain per second, in percent of the final weight, below which packing counts as done.
 * Kulkarni (p207) ends the pack phase where the step gain falls to about 0.25% of the final weight.
 */
export const PACK_GAIN = 0.3

/** Materials that tend to keep gaining weight in the gate seal study (Kulkarni p207). */
const SOFT_MATERIAL = /\b(PP|PE|HDPE|LDPE|LLDPE|MDPE|TPE|TPU|TPO|TPV|EVA|polyolefins?|polypropylene|polyethylene|elastomer)\b/i

export interface PackHoldSignals {
  /** The weight is still rising at the longest hold time tested (governing cavity). */
  neverLevels: boolean
  /**
   * The weight kept creeping up after packing slowed: more than three times the seal tolerance
   * gained after the suggested pack time. The "seal" time is then mostly overpacking (Kulkarni Fig 8.34).
   */
  creep: boolean
  /** First hold time at which the weight gain per second fell to PACK_GAIN or less: a starting pack time. */
  suggestedPackTime: number | null
  /** Hold time at which the weight jumped again after a flat stretch: the frozen gate may be forced (Kulkarni p206). */
  lateJump: number | null
  /** Gate type that usually needs pack and hold separated. */
  gate: 'hot' | 'sprue' | 'valve' | null
  /** The material name looks like a polyolefin or elastomer. */
  softMaterial: boolean
  /** Show the suggestion to separate pack and hold. */
  recommend: boolean
}

/** Reads the gate seal curve (smoothed when smoothing is on) for signs that pack and hold should be separated. */
export function packHoldSignals(g: NonNullable<Guide['gateSeal']>, r: GateSealResult, materialName?: string): PackHoldSignals {
  const gate = g.gate && g.gate !== 'cold' ? g.gate : null
  const softMaterial = materialName ? SOFT_MATERIAL.test(materialName) : false
  const pts = r.points
  let suggestedPackTime: number | null = null
  let lateJump: number | null = null
  let creep = false
  if (pts.length >= 3) {
    const w = pts.map((p) => p.smoothed)
    const final = w.at(-1)!
    const tol = final * ((g.tolerance ?? DEFAULT_SEAL_TOLERANCE) / 100)
    for (let i = 1; i < pts.length; i++) {
      const dt = pts[i].time - pts[i - 1].time
      if (!(dt > 0) || !(final > 0)) continue
      const gain = ((w[i] - w[i - 1]) / final / dt) * 100
      if (gain <= PACK_GAIN) {
        suggestedPackTime = pts[i].time
        creep = final - w[i] > 3 * tol
        break
      }
    }
    // Flat for two steps, then a rise of more than twice the seal tolerance.
    for (let i = 2; i < pts.length - 1; i++) {
      if (w[i - 1] - w[i - 2] <= tol && w[i] - w[i - 1] <= tol) {
        const j = w.findIndex((v, k) => k > i && v - w[k - 1] > 2 * tol)
        if (j > 0) lateJump = pts[j].time
        break
      }
    }
  }
  const neverLevels = r.stillRising
  return { neverLevels, creep, suggestedPackTime, lateJump, gate, softMaterial, recommend: neverLevels || creep || lateJump !== null || gate !== null || softMaterial }
}

export interface PackHoldResult {
  /** Pack-only part weight, the target the hold phase has to keep. */
  target: number | null
  /** Lowest hold pressure (as the press shows it) at which the part still weighs the pack-only weight. */
  holdPressure: number | null
  /** True when every hold pressure tested still kept the pack-only weight, so the drop-off was not bracketed. */
  pressureUnbracketed: boolean
  /** Shortest hold time from which the part keeps the pack-only weight. */
  holdTime: number | null
  /** True when every hold time tested still kept the pack-only weight, so the drop-off was not bracketed. */
  timeUnbracketed: boolean
}

/**
 * Kulkarni p208–209: hold pressure is the lowest pressure that still holds the pack-only weight;
 * hold time is the shortest time from which the weight stays there (he cut time 1 s at a time and
 * added the last second back). "Holds the weight" means within the gate seal tolerance of it.
 */
export function packHold(g: NonNullable<Guide['gateSeal']>): PackHoldResult {
  const ph = g.packHold
  const target = ph && finite(ph.packOnlyWeight) ? ph.packOnlyWeight : null
  if (!ph || target === null) return { target, holdPressure: null, pressureUnbracketed: false, holdTime: null, timeUnbracketed: false }
  const floor = target * (1 - (g.tolerance ?? DEFAULT_SEAL_TOLERANCE) / 100)
  const lowest = <K extends string>(
    rows: ({ [k in K]: number | null } & { weight: number | null })[],
    key: K,
  ): { value: number | null; unbracketed: boolean } => {
    const pts = rows
      .filter((r) => finite(r[key]) && finite(r.weight))
      .map((r) => ({ x: r[key] as number, ok: (r.weight as number) >= floor }))
      .sort((a, b) => a.x - b.x)
    if (!pts.length || !pts.at(-1)!.ok) return { value: null, unbracketed: false }
    let i = pts.length - 1
    while (i > 0 && pts[i - 1].ok) i--
    return { value: pts[i].x, unbracketed: i === 0 }
  }
  const p = lowest(ph.pressureRows, 'pressure')
  const t = lowest(ph.timeRows, 'time')
  return { target, holdPressure: p.value, pressureUnbracketed: p.unbracketed, holdTime: t.value, timeUnbracketed: t.unbracketed }
}

// 5. Cooling time ----------------------------------------------------------------------------

export interface CoolingResult {
  /** Measured values, with `smoothed`: the monotone fit (one direction only) the rule reads. */
  points: { rowIndex: number; time: number; value: number; smoothed: number }[]
  /** Shortest cooling time from which every longer time is in spec (or stable without a spec). */
  shortest: number | null
  basis: 'spec' | 'stable' | null
  /** True when a spec is given and even the shortest cooling time tested was already inside spec. */
  unbracketed: boolean
}

/** Settled once within this fraction of the change seen over the times tested. */
export const STABLE_FRACTION = 0.05

export function coolingTime(c: NonNullable<Guide['cooling']>): CoolingResult {
  const raw = c.rows
    .flatMap((r, rowIndex) => finite(r.time) && finite(r.value) ? [{ rowIndex, time: r.time!, value: r.value! }] : [])
    .sort((a, b) => a.time - b.time)
  // A dimension moves one way as cooling time grows; smooth it in whichever direction fits best.
  const values = raw.map((p) => p.value)
  const fitted = c.smooth === false || raw.length < 3 ? values : isotonicAuto(values, values.at(-1)! >= values[0] ? 'up' : 'down').values
  const points = raw.map((p, i) => ({ ...p, smoothed: fitted[i] }))
  if (points.length < 3) return { points, shortest: null, basis: null, unbracketed: false }
  const hasSpec = c.specLow !== undefined || c.specHigh !== undefined
  const basis = hasSpec ? 'spec' : 'stable'
  const ok = hasSpec
    ? (v: number) => (c.specLow === undefined || v >= c.specLow) && (c.specHigh === undefined || v <= c.specHigh)
    : (() => {
        const range = Math.max(...fitted) - Math.min(...fitted)
        const final = fitted.at(-1)!
        return (v: number) => Math.abs(v - final) <= STABLE_FRACTION * range
      })()
  let idx = points.length
  while (idx > 0 && ok(points[idx - 1].smoothed)) idx--
  const shortest = idx < points.length ? points[idx].time : null
  return { points, shortest, basis, unbracketed: hasSpec && idx === 0 }
}

// 6. Process window --------------------------------------------------------------------------

export interface WindowResult {
  good: { rowIndex: number; temp: number; hold: number }[]
  bad: { rowIndex: number; temp: number; hold: number; outcome: string }[]
  /** Largest defect-free box of good settings: the process window, and a starting point for DOE ranges. */
  temp: [number, number] | null
  hold: [number, number] | null
  /** The box had to shrink to leave defects out. */
  trimmed: boolean
}

type Box = { temp: [number, number]; hold: [number, number] }
const inside = (p: { temp: number; hold: number }, b: Box) => p.temp >= b.temp[0] && p.temp <= b.temp[1] && p.hold >= b.hold[0] && p.hold <= b.hold[1]

export function processWindow(w: Pick<NonNullable<Guide['window']>, 'rows'>): WindowResult {
  const rows = w.rows.flatMap((r, rowIndex) =>
    finite(r.temp) && finite(r.hold) ? [{ rowIndex, temp: r.temp!, hold: r.hold!, outcome: r.outcome }] : [],
  )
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

// 7. Screw recovery (back pressure & screw speed, Kulkarni p213–215) -------------------------

export const DEFAULT_RECOVERY_RANGE = 1

/** Screw surface speed in mm/s from screw diameter (mm) and rpm: π × D × rpm ÷ 60. */
export function screwSurfaceSpeed(diameterMm: number | undefined, rpm: number | null | undefined): number | null {
  if (diameterMm === undefined || rpm === null || rpm === undefined) return null
  if (!Number.isFinite(diameterMm) || !Number.isFinite(rpm) || diameterMm <= 0 || rpm <= 0) return null
  return (Math.PI * diameterMm * rpm) / 60
}

export interface ScrewRecoveryPoint {
  rowIndex: number
  /** Back pressure as entered (press readout). */
  backPressure: number
  /** Plastic back pressure (backPressure × ratio). */
  plasticPressure: number
  times: number[]
  mean: number
  min: number
  max: number
  range: number
  ok: boolean
}

export interface ScrewRecoveryResult {
  points: ScrewRecoveryPoint[]
  maxRange: number
  /** Lowest back pressure (press readout) whose recovery-time range is under `maxRange`. */
  suggestedBackPressure: number | null
  /** Mean recovery time at the suggested back pressure (or at the highest tested step if none passed). */
  meanRecovery: number | null
  /** Slowest recovery time at that same step: the shot that has to finish before cooling ends. */
  slowestRecovery: number | null
  /** Calculated screw surface speed, mm/s (null when screw diameter or rpm is missing). */
  surfaceSpeed: number | null
  surfaceSpeedOver: boolean
  /** Cooling time minus the slowest recovery time, s (null when cooling time or recovery times are missing). */
  coolingMargin: number | null
  /** True when recovery leaves less than 1 s before the end of cooling. */
  tightCooling: boolean
}

export function screwRecovery(
  sr: NonNullable<Guide['screwRecovery']>,
  opts: { ratio?: number; screwDiameter?: number; maxSurfaceSpeed?: number; coolingTime?: number } = {},
): ScrewRecoveryResult {
  const ratio = opts.ratio && Number.isFinite(opts.ratio) && opts.ratio > 0 ? opts.ratio : 1
  const maxRange = sr.maxRange ?? DEFAULT_RECOVERY_RANGE
  const points: ScrewRecoveryPoint[] = sr.rows
    .map((r, rowIndex) => {
      if (!finite(r.backPressure)) return null
      const times = r.times.filter(finite)
      if (times.length < 2) return null
      const min = Math.min(...times)
      const max = Math.max(...times)
      const mean = times.reduce((a, b) => a + b, 0) / times.length
      const range = max - min
      return {
        rowIndex,
        backPressure: r.backPressure,
        plasticPressure: r.backPressure * ratio,
        times,
        mean,
        min,
        max,
        range,
        ok: range < maxRange - 1e-9,
      }
    })
    .filter((p): p is ScrewRecoveryPoint => p !== null)
    .sort((a, b) => a.backPressure - b.backPressure)

  const passing = points.find((p) => p.ok)
  const suggestedBackPressure = passing ? passing.backPressure : null
  const basis = passing ?? points.at(-1) ?? null
  const meanRecovery = basis ? basis.mean : null
  const slowestRecovery = basis ? basis.max : null
  const surfaceSpeed = screwSurfaceSpeed(opts.screwDiameter, sr.rpm)
  const surfaceSpeedOver = surfaceSpeed !== null && opts.maxSurfaceSpeed !== undefined && surfaceSpeed > opts.maxSurfaceSpeed + 1e-6
  const coolingMargin = opts.coolingTime !== undefined && slowestRecovery !== null ? opts.coolingTime - slowestRecovery : null
  const tightCooling = coolingMargin !== null && coolingMargin < 1 - 1e-6

  return {
    points,
    maxRange,
    suggestedBackPressure,
    meanRecovery,
    slowestRecovery,
    surfaceSpeed,
    surfaceSpeedOver,
    coolingMargin,
    tightCooling,
  }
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
    case 'screwRecovery':
      return screwRecovery(guide!.screwRecovery!).points.length >= 2 ? 'done' : 'open'
  }
}
