import { balanceVerdict, coolingTime, cavityBalance, DEFAULT_ALLOWABLE_IMBALANCE, DEFAULT_FLAT_THRESHOLD, gateSeal, packHold, packHoldSignals, pressureDrop, processWindow, screwRecovery, viscosityCurve, type GuideKey } from '../guide/studies'
import { maxPressure, pressRatio } from '../guide/info'
import type { Study } from '../study/schema'
import { fmt } from './chartUtils'
import { formatValue } from './format'

const pressureText = (v: number, study: Study) => formatValue(v, 'pressure', study)

/** One line per study for the report. */
export function guideSummary(study: Study, key: GuideKey): string {
  const g = study.guide
  switch (key) {
    case 'viscosity': {
      const r = viscosityCurve(g!.viscosity!, maxPressure(study), pressRatio(study))
      const byShear = r.xAxis === 'shear'
      const stepDesc = `${r.method === 'wr' ? 'Wareham & Ratzlaff rule' : `steps under ${g!.viscosity!.threshold ?? DEFAULT_FLAT_THRESHOLD}%`}${r.smooth ? ', smoothed readings' : ''}`
      const where =
        r.flatFrom === null
          ? ''
          : byShear
            ? `${fmt(r.flatFrom)} 1/s${r.flatSpeed !== null ? ` (about ${formatValue(r.flatSpeed, 'speed', study)})` : ''}`
            : formatValue(r.flatFrom, 'speed', study)
      return r.flatFrom !== null
        ? `Viscosity levels off from ${where} (${stepDesc}).`
        : `Viscosity had not leveled off at the ${byShear ? 'shear rates' : 'speeds'} tested.`
    }
    case 'balance': {
      const r = cavityBalance(g!.balance!, study.cavities)
      const allowable = g!.balance!.allowable ?? DEFAULT_ALLOWABLE_IMBALANCE
      const verdict = balanceVerdict(r.imbalance!, allowable)
      const note =
        verdict === 'good'
          ? `within the allowable ${allowable}%`
          : verdict === 'watch'
            ? `workable — over ${allowable}%, analyze cavities separately`
            : `poor — over ${2 * allowable}%, fix balance first`
      return `Cavity spread ${r.imbalance!.toFixed(1)}% of average, worst cavity ${r.maxVariation!.toFixed(1)}% from average (${note}).`
    }
    case 'pressureDrop': {
      const r = pressureDrop(g!.pressureDrop!, maxPressure(study), pressRatio(study))
      if (r.usage === null) return 'Press maximum not entered.'
      const suffix = r.verdict === 'limited' ? ': pressure-limited' : r.verdict === 'tight' ? ': tight headroom' : ''
      return `Fill uses ${(r.usage * 100).toFixed(0)}% of the press maximum${suffix}.`
    }
    case 'gateSeal': {
      const r = gateSeal(g!.gateSeal!, study.cavities)
      const details = [
        r.cavities.length > 1 ? `cavity ${r.cavities[r.governing].cavity + 1}, the last to seal` : null,
        g!.gateSeal!.smooth === false ? null : 'smoothed readings',
      ].filter(Boolean)
      const note = details.length ? ` (${details.join(', ')})` : ''
      const ph = packHold(g!.gateSeal!)
      const phs = g!.gateSeal!.packHold
      const p = (v: number | null | undefined) => (v === null || v === undefined ? '–' : formatValue(v, 'pressure', study))
      const t = (v: number | null | undefined) => (v === null || v === undefined ? '–' : `${fmt(v)} s`)
      const packText = phs && ph.target !== null ? ` Pack and hold set separately: pack ${p(phs.packPressure)} for ${t(phs.packTime)}, hold ${p(ph.holdPressure)} for ${t(ph.holdTime)}.` : ''
      const signals = r.points.length >= 3 ? packHoldSignals(g!.gateSeal!, r, study.material?.name) : null
      const flag = !packText && signals && signals.gate !== 'valve' && (signals.neverLevels || signals.creep || signals.lateJump !== null) ? ' Weight did not settle cleanly; consider separating pack and hold.' : ''
      if (r.sealTime !== null) return `Gate seals at about ${fmt(r.sealTime)} s${note}; suggested hold time ${fmt(r.suggested!)} s.${packText}${flag}`
      return `Gate had not sealed at the hold times tested.${packText}${flag}`
    }
    case 'cooling': {
      const c = g!.cooling!
      if (c.specLow !== undefined && c.specHigh !== undefined && c.specLow > c.specHigh) {
        return 'Spec limits are inverted (spec low is above spec high).'
      }
      const r = coolingTime(c)
      const note = c.smooth === false ? '' : ' (smoothed readings)'
      if (r.shortest !== null) {
        return r.unbracketed
          ? `Every tested cooling time from ${fmt(r.shortest)} s was already in spec${note}; test shorter times or check stability.`
          : `Shortest acceptable cooling time about ${fmt(r.shortest)} s${note}.`
      }
      return 'No acceptable cooling time found in the range tested.'
    }
    case 'window': {
      const r = processWindow(g!.window!)
      return r.temp && r.hold
        ? `Good parts from ${formatValue(r.temp[0], 'temperature', study)} to ${formatValue(r.temp[1], 'temperature', study)} ${g!.window!.temperature} temperature and ${pressureText(r.hold[0], study)} to ${pressureText(r.hold[1], study)} hold pressure.`
        : 'Not enough good settings to define a window.'
    }
    case 'screwRecovery': {
      const c = g!.cooling && !g!.cooling.skipped ? coolingTime(g!.cooling).shortest ?? undefined : undefined
      const r = screwRecovery(g!.screwRecovery!, {
        ratio: pressRatio(study),
        screwDiameter: study.machine?.screwDiameter,
        maxSurfaceSpeed: study.material?.maxSurfaceSpeed,
        coolingTime: c,
      })
      const parts: string[] = []
      if (r.suggestedBackPressure !== null) parts.push(`Back pressure ${pressureText(r.suggestedBackPressure, study)} (range < ${fmt(r.maxRange)} s).`)
      else parts.push(`No tested back pressure kept recovery-time range under ${fmt(r.maxRange)} s.`)
      if (r.surfaceSpeed !== null) parts.push(`Surface speed ${formatValue(r.surfaceSpeed, 'speed', study)}${r.surfaceSpeedOver ? ' (over limit)' : ''}.`)
      if (r.tightCooling) parts.push(`Tight cooling margin (${fmt(r.coolingMargin!)} s).`)
      return parts.join(' ')
    }
  }
}
