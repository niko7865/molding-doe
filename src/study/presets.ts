import { doeEnabled, newId, plasticPressureFactor, type Factor, type MachineLimit, type MachineProfile, type Study } from './schema'
import type { Quantity } from './units'

export interface FactorPreset {
  key: string
  name: string
  quantity: Quantity
  /** Typical starting range, metric. The user always adjusts this to the material and mold. */
  low: number
  high: number
  hardToChange: boolean
  /** The machine limit this factor is checked against, if any. */
  limit?: MachineLimit
}

export const FACTOR_PRESETS: FactorPreset[] = [
  { key: 'melt_temp', name: 'Melt temperature', quantity: 'temperature', low: 220, high: 250, hardToChange: false },
  { key: 'mold_temp', name: 'Mold temperature', quantity: 'temperature', low: 40, high: 70, hardToChange: true },
  { key: 'injection_speed', name: 'Injection speed', quantity: 'speed', low: 50, high: 120, hardToChange: false, limit: 'maxInjectionSpeed' },
  { key: 'hold_pressure', name: 'Hold pressure', quantity: 'pressure', low: 400, high: 700, hardToChange: false, limit: 'maxInjectionPressure' },
  { key: 'hold_time', name: 'Hold time', quantity: 'time', low: 3, high: 8, hardToChange: false },
  { key: 'cooling_time', name: 'Cooling time', quantity: 'time', low: 10, high: 25, hardToChange: false },
  { key: 'back_pressure', name: 'Back pressure', quantity: 'pressure', low: 50, high: 150, hardToChange: false, limit: 'maxInjectionPressure' },
  { key: 'screw_rpm', name: 'Screw speed', quantity: 'rotation', low: 60, high: 120, hardToChange: false, limit: 'maxScrewRpm' },
]

export function factorFromPreset(key: string): Factor {
  const p = FACTOR_PRESETS.find((f) => f.key === key)
  if (!p) throw new Error(`Unknown factor preset: ${key}`)
  return {
    id: newId(),
    name: p.name,
    preset: p.key,
    quantity: p.quantity,
    low: p.low,
    high: p.high,
    hardToChange: p.hardToChange,
  }
}

export interface LimitViolation {
  factorId: string
  factorName: string
  value: number
  limit: number
  limitName: MachineLimit
}

/** 1 bar = 10 N/cm² = 0.01 kN/cm². */
export function clampForceRequired(projectedAreaCm2: number, pressureBar: number): number {
  return projectedAreaCm2 * pressureBar * 0.01
}

/**
 * Setpoints that exceed the press's limits. Factors without a preset limit are not checked.
 * Pressure setpoints are compared with the max pressure as the press shows them; the clamp check
 * converts hold pressure to plastic pressure first and is skipped on a hydraulic press with no ratio.
 */
export function checkMachineLimits(
  factors: Factor[],
  settings: Record<string, number>,
  machine: MachineProfile | null,
  projectedArea?: number,
): LimitViolation[] {
  if (!machine) return []
  const out: LimitViolation[] = []
  for (const f of factors) {
    const limitName = FACTOR_PRESETS.find((p) => p.key === f.preset)?.limit
    const limit = limitName && machine[limitName]
    const value = settings[f.id]
    if (limitName && limit !== undefined && value !== undefined && value > limit) {
      out.push({ factorId: f.id, factorName: f.name, value, limit, limitName })
    }
    const toPlastic = plasticPressureFactor(machine)
    if (f.preset === 'hold_pressure' && projectedArea && machine.clampForce !== undefined && value !== undefined && toPlastic !== null) {
      const needed = clampForceRequired(projectedArea, value * toPlastic)
      if (needed > machine.clampForce) {
        out.push({ factorId: f.id, factorName: f.name, value: needed, limit: machine.clampForce, limitName: 'clampForce' })
      }
    }
  }
  return out
}

export type ShotVerdict = 'low' | 'ok' | 'high' | 'over'
export type ClampVerdict = 'ok' | 'tight' | 'over'

export interface PressSizingResult {
  shot?: {
    shotVolume: number
    maxShotVolume: number
    usage: number
    shotsInBarrel: number
    verdict: ShotVerdict
  }
  residence?: {
    shotsInBarrel: number
    cycleTime: number
    minutes: number
    maxMinutes?: number
    verdict: 'ok' | 'over'
  }
  clamp?: {
    projectedArea: number
    /** Plastic pressure used for the estimate, bar. */
    pressure: number
    /** The hold pressure as the press shows it, when that differs from plastic pressure. */
    displayedPressure?: number
    pressureSource: 'max DOE hold pressure' | 'max process window hold pressure' | 'recorded hold pressure' | 'typical 5,000 psi cavity pressure'
    requiredForce: number
    clampForce: number
    usage: number
    verdict: ClampVerdict
  }
  /** The press shows hydraulic pressure but has no intensification ratio, so clamp force can't be estimated. */
  needsRatio?: boolean
}

/** Nominal 5,000 psi (~345 bar) cavity pressure used when no hold pressure has been set yet. */
const DEFAULT_CAVITY_PRESSURE_BAR = 345

/** Peak hold pressure as the press shows it (the default is already a plastic pressure; see `plastic`). */
function peakHoldPressure(study: Study): { pressure: number; plastic?: boolean; source: NonNullable<PressSizingResult['clamp']>['pressureSource'] } {
  if (doeEnabled(study)) {
    const holdFactors = study.factors.filter((f) => f.preset === 'hold_pressure')
    if (holdFactors.length) {
      const activeRuns = study.runs.filter((r) => !r.archived)
      const vals = activeRuns.length
        ? activeRuns.flatMap((r) => holdFactors.flatMap((f) => (r.settings[f.id] !== undefined ? [r.settings[f.id]] : [])))
        : holdFactors.map((f) => f.high)
      const maxDoe = Math.max(0, ...vals)
      if (maxDoe > 0) return { pressure: maxDoe, source: 'max DOE hold pressure' }
    }
  }

  const w = study.guide?.window
  if (w && !w.skipped) {
    const holds = w.rows.map((r) => r.hold).filter((v): v is number => v !== null && Number.isFinite(v) && v > 0)
    if (holds.length) return { pressure: Math.max(...holds), source: 'max process window hold pressure' }
  }

  const recorded = Object.values(study.guide ?? {})
    .filter((g) => g && !g.skipped)
    .map((g) => g?.settings?.hold)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0)
  if (recorded.length) return { pressure: Math.max(...recorded), source: 'recorded hold pressure' }

  return { pressure: DEFAULT_CAVITY_PRESSURE_BAR, plastic: true, source: 'typical 5,000 psi cavity pressure' }
}

/** Number of shots held in the barrel (max shot volume ÷ shot volume), or undefined when either is missing/invalid. */
export function shotsInBarrel(shotVolume: number | undefined, maxShotVolume: number | undefined): number | undefined {
  if (shotVolume === undefined || maxShotVolume === undefined) return undefined
  if (!Number.isFinite(shotVolume) || !Number.isFinite(maxShotVolume) || shotVolume <= 0 || maxShotVolume <= 0) return undefined
  return maxShotVolume / shotVolume
}

/** Checks shot volume (20–80% barrel capacity), melt residence time, and clamp tonnage (projected area × peak pressure) against the press. */
export function checkPressSizing(study: Study): PressSizingResult {
  const m = study.machine
  if (!m) return {}
  const out: PressSizingResult = {}
  const shots = shotsInBarrel(study.shotVolume, m.maxShotVolume)
  if (study.shotVolume && m.maxShotVolume && shots !== undefined) {
    const usage = study.shotVolume / m.maxShotVolume
    const verdict: ShotVerdict = usage > 1 ? 'over' : usage > 0.8 ? 'high' : usage < 0.2 ? 'low' : 'ok'
    out.shot = { shotVolume: study.shotVolume, maxShotVolume: m.maxShotVolume, usage, shotsInBarrel: shots, verdict }
    if (study.cycleTime !== undefined && Number.isFinite(study.cycleTime) && study.cycleTime > 0) {
      const minutes = (shots * study.cycleTime) / 60
      const maxMinutes = study.material?.maxResidence
      const residenceVerdict: 'ok' | 'over' = maxMinutes !== undefined && minutes > maxMinutes + 1e-6 ? 'over' : 'ok'
      out.residence = {
        shotsInBarrel: shots,
        cycleTime: study.cycleTime,
        minutes,
        ...(maxMinutes !== undefined ? { maxMinutes } : {}),
        verdict: residenceVerdict,
      }
    }
  }
  if (study.projectedArea && m.clampForce) {
    const peak = peakHoldPressure(study)
    const factor = peak.plastic ? 1 : plasticPressureFactor(m)
    if (factor === null) {
      out.needsRatio = true
      return out
    }
    const pressure = peak.pressure * factor
    const source = peak.source
    const requiredForce = clampForceRequired(study.projectedArea, pressure)
    const usage = requiredForce / m.clampForce
    const verdict: ClampVerdict = usage > 1 ? 'over' : usage >= 0.85 ? 'tight' : 'ok'
    out.clamp = {
      projectedArea: study.projectedArea,
      pressure,
      ...(factor !== 1 ? { displayedPressure: peak.pressure } : {}),
      pressureSource: source,
      requiredForce,
      clampForce: m.clampForce,
      usage,
      verdict,
    }
  }
  return out
}
