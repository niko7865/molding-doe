import { GUIDE_STUDIES, maxPressure, pressRatio, statusOf } from '../guide/info'
import {
  balanceVerdict, cavityBalance, coolingTime, gateSeal, pressureDrop, processWindow,
  PRESSURE_LIMIT_FRACTION, screwRecovery, viscosityCurve, type GuideKey,
} from '../guide/studies'
import { goalsInUse } from '../study/analysis'
import { guideChecks, runChecks } from './measurementChecks'
import { designIsStale } from '../study/design'
import { checkMaterial } from '../study/material'
import { checkPressSizing } from '../study/presets'
import { evaluateTempMap } from '../study/qualification'
import { doeEnabled, plasticPressureFactor, type Study } from '../study/schema'
import { formatValue } from './format'
import { materialCheckText } from './materialText'

interface Setting {
  label: string
  value: string
  source: GuideKey
}

interface Notice {
  runId?: string
  message: string
  target: 'press' | 'material' | 'design' | 'qualification' | 'run' | GuideKey
}

const needed: Record<GuideKey, string> = {
  viscosity: 'Record speed, fill time and peak pressure',
  balance: 'Weigh parts from at least two cavities',
  pressureDrop: 'Record peak pressures by flow segment',
  window: 'Record temperatures, pressures and part quality',
  gateSeal: 'Weigh parts at each hold time',
  cooling: 'Measure a dimension at each cooling time',
  screwRecovery: 'Record recovery times at each back pressure',
}

/** Summarize existing study calculations without changing any recorded setting. */
export function dashboardData(study: Study) {
  const settings: Setting[] = []
  const notices: Notice[] = []
  const warn = (target: Notice['target'], message: string) => notices.push({ target, message })
  const g = study.guide
  const ratio = pressRatio(study)
  const maximum = maxPressure(study)
  const hydraulic = study.machine?.pressureDisplay === 'hydraulic'
  const missingRatio = plasticPressureFactor(study.machine) === null
  const sizing = checkPressSizing(study)
  if (missingRatio) warn('press', 'Enter the press intensification ratio to check hydraulic readings.')
  if (sizing.shot && sizing.shot.verdict !== 'ok') warn('press', `Shot volume uses ${Math.round(100 * sizing.shot.usage)}% of barrel capacity.`)
  if (sizing.clamp && sizing.clamp.verdict !== 'ok') warn('press', `Estimated clamp force uses ${Math.round(100 * sizing.clamp.usage)}% of press capacity.`)
  if (sizing.residence?.verdict === 'over') warn('press', 'Estimated residence time exceeds the material limit.')
  for (const check of checkMaterial(study)) warn('material', materialCheckText(check, study))
  const map = evaluateTempMap(study)
  if (map.flaggedCount) warn('qualification', `Mold temperature readings outside the allowed spread: ${map.flaggedCount}.`)

  function result(key: GuideKey): string {
    // statusOf only returns done for an existing, non-skipped set of measurements.
    switch (key) {
      case 'viscosity': {
        const r = viscosityCurve(g!.viscosity!, maximum, ratio)
        const limited = r.points.filter((p) => p.pressureLimited).length
        if (limited) warn(key, `Peak pressure reached at least ${PRESSURE_LIMIT_FRACTION * 100}% of the press maximum at ${limited} of ${r.points.length} speeds.`)
        if (r.method === 'wr' && !r.wideRange) warn(key, 'The viscosity curve covers a narrow speed range.')
        if (r.flatSpeed === null) warn(key, 'No level-off point found in the tested range.')
        else if (!missingRatio && r.points.length - limited >= 3) {
          settings.push({ source: key, label: 'Injection speed', value: formatValue(r.flatSpeed, 'speed', study) })
        }
        return `${r.points.length} speeds measured`
      }
      case 'balance': {
        const b = g!.balance!
        const spread = cavityBalance(b, study.cavities).imbalance!
        if (balanceVerdict(spread, b.allowable) !== 'good') warn(key, 'Cavity spread exceeds the allowable imbalance.')
        return `${spread.toFixed(1)}% spread between cavities`
      }
      case 'pressureDrop': {
        const r = pressureDrop(g!.pressureDrop!, maximum, ratio)
        if (r.nonIncreasing) warn(key, 'Review the order of cumulative pressure readings.')
        if (r.usage === null && !missingRatio) warn('press', 'Add maximum injection pressure to check headroom.')
        if (r.verdict === 'limited' || r.verdict === 'tight') warn(key, 'Review the available injection pressure margin.')
        return r.usage === null ? `${r.segments.length} segments measured` : `${Math.round(r.usage * 100)}% of press maximum`
      }
      case 'window': {
        const w = g!.window!
        const r = processWindow(w)
        if (r.temp && r.hold) {
          const range = ([lo, hi]: [number, number], q: 'temperature' | 'pressure') =>
            `${formatValue(lo, q, study, false)}–${formatValue(hi, q, study)}`
          settings.push({ source: key, label: w.temperature === 'melt' ? 'Melt temperature' : 'Mold temperature', value: range(r.temp, 'temperature') })
          settings.push({ source: key, label: hydraulic ? 'Hydraulic hold pressure' : 'Hold pressure', value: range(r.hold, 'pressure') })
        } else warn(key, 'The good settings do not define a process window yet.')
        return `${r.good.length} of ${r.good.length + r.bad.length} settings produced good parts`
      }
      case 'gateSeal': {
        const r = gateSeal(g!.gateSeal!, study.cavities)
        if (r.suggested !== null) settings.push({ source: key, label: 'Hold time', value: formatValue(r.suggested, 'time', study) })
        else warn(key, 'Part weight is still rising at the longest hold time.')
        return r.sealTime === null ? 'Seal time undetermined' : `Gate seals at ${formatValue(r.sealTime, 'time', study)}`
      }
      case 'cooling': {
        const c = g!.cooling!
        const r = coolingTime(c)
        if (c.specLow !== undefined && c.specHigh !== undefined && c.specLow > c.specHigh) warn(key, 'Cooling specification limits are reversed.')
        else if (r.shortest === null) warn(key, 'No acceptable cooling time found.')
        else if (r.unbracketed) warn(key, 'All tested times are in spec. The lower cooling limit is unknown.')
        else settings.push({ source: key, label: 'Cooling time', value: formatValue(r.shortest, 'time', study) })
        return `${r.points.length} cooling times measured`
      }
      case 'screwRecovery': {
        const r = screwRecovery(g!.screwRecovery!, {
          ratio, screwDiameter: study.machine?.screwDiameter, maxSurfaceSpeed: study.material?.maxSurfaceSpeed,
          coolingTime: g?.cooling && !g.cooling.skipped ? coolingTime(g.cooling).shortest ?? undefined : undefined,
        })
        if (r.suggestedBackPressure !== null) {
          settings.push({ source: key, label: hydraulic ? 'Hydraulic back pressure' : 'Back pressure', value: formatValue(r.suggestedBackPressure, 'pressure', study) })
        } else warn(key, 'Recovery time varies too much at every tested pressure.')
        if (r.surfaceSpeedOver) warn(key, 'Screw surface speed exceeds the material limit.')
        if (r.tightCooling) warn(key, 'Recovery leaves little cooling margin.')
        return `${r.points.length} back pressures measured`
      }
    }
  }

  const studies = GUIDE_STUDIES.map(({ key, title }) => {
    const status = statusOf(study, key)
    const count = guideChecks(study, key).length
    if (count) warn(key, `${title} · ${count} ${count === 1 ? 'reading' : 'readings'} to check`)
    const hint = key === 'balance' && study.cavities === 1 ? 'Single cavity · open to skip or update setup' : needed[key]
    const detail = status === 'done' ? result(key) : status === 'skipped' ? 'Excluded from suggestions' : hint
    return { key, title, status, detail }
  })
  const done = studies.filter((s) => s.status === 'done').length
  const skipped = studies.filter((s) => s.status === 'skipped').length
  const nextStudy = studies.find((s) => s.status === 'open')
  const doe = doeEnabled(study)
  const runs = doe ? study.runs.filter((r) => !r.archived) : []
  const completed = runs.filter((r) => r.status === 'done')
  const finished = completed.length
  for (const run of runs) {
    const count = runChecks(study, run).length
    if (count) notices.push({
      target: 'run', runId: run.id, message: `Run ${run.order} · ${count} ${count === 1 ? 'reading' : 'readings'} to check`,
    })
  }
  const confirm = study.analysis?.confirmation
  const goals = doe && confirm ? goalsInUse(study) : []
  const confirmed = !!confirm && goals.length > 0 && goals.every(({ series }) => {
    const values = confirm.values[series.key]
    return values && values.length >= confirm.runs && values.slice(0, confirm.runs).every((v) => v !== null)
  })
  const pending = runs.filter((r) => r.status === 'pending').sort((a, b) => a.order - b.order)[0]
  const stale = doe && designIsStale(study)
  if (stale) warn('design', 'The factors have changed since runs were generated.')
  const checklist = study.qualification?.checklist ?? []
  const checked = checklist.filter((item) => item.done).length
  const signOff = study.qualification?.signOff
  const signed = !!(signOff?.approvedBy?.trim() && signOff.date?.trim())
  if (signed && checked < checklist.length) warn('qualification', 'The sign-off has open checklist items.')
  return { studies, settings, notices, done, skipped, nextStudy, doe, runs, finished, pending, stale, confirmed, checklist, checked, signed }
}
