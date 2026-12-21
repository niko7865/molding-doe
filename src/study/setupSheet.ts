import { maxPressure, pressRatio } from '../guide/info'
import {
  cavityBalance,
  coolingTime,
  DEFAULT_ALLOWABLE_IMBALANCE,
  gateSeal,
  pressureDrop,
  processWindow,
  screwRecovery,
  viscosityCurve,
} from '../guide/studies'
import { decode, goalsInUse } from './analysis'
import { designIsStale } from './design'
import { evaluateTempMap, flowToDisplay, flowUnit } from './qualification'
import { doeEnabled, type Study, type WaterLine } from './schema'
import { GUIDE_ORDER, type SettingKey } from './settings'
import { computeProcessTolerances, type FactorTolerance, type ProcessTolerancesResult } from './tolerances'
import { deltaToDisplay, toDisplay, unitLabel, type Quantity } from './units'

export type SetupGroupKey = 'temps' | 'fill' | 'hold' | 'recovery' | 'other'

export interface SetupRow {
  id: string
  group: SetupGroupKey
  label: string
  sublabel?: string
  target: string
  limit: string
  limitNote?: string
  alarm: string
  source: string
  sourceKind: 'doe' | 'study' | 'setting'
  shifted?: boolean
  note?: string
}

export interface SetupBenchmark {
  label: string
  value: string
  note: string
}

export interface SetupSpecRow {
  label: string
  target: string
  spec: string
}

export interface SetupSheetData {
  title: string
  cavitiesLabel: string
  shotVolume?: string
  cycleTime?: string
  partUnitsLabel: string
  pressReadoutLabel: string
  pressureBasis: 'plastic' | 'hydraulic'
  intensificationRatio?: number
  pressName: string
  updatedDate: string
  status: 'released' | 'draft'
  draftReasons: string[]
  material?: {
    name: string
    supplier?: string
    meltFlow?: string
    shrinkage?: string
    maxRegrind?: string
    dryTemp?: string
    dryTime?: string
    maxMoisture?: string
    maxResidence?: string
    meltRange?: string
    moldRange?: string
    notes?: string
  }
  toleranceSummary?: string
  groups: { key: SetupGroupKey; title: string; rows: SetupRow[] }[]
  notes: string[]
  specs: SetupSpecRow[]
  benchmarks: SetupBenchmark[]
  signOff: {
    approvedBy?: string
    date?: string
    notes?: string
  } | null
  waterLines: {
    id: string
    half: WaterLine['half']
    circuit: string
    portIn: string
    portOut: string
    flow: string
    supplyTemp: string
  }[]
  waterDiagram?: string
  tempMapTarget?: string
  hasBackPage: boolean
}

const GROUP_TITLE: Record<SetupGroupKey, string> = {
  temps: 'Temperatures (Barrel, Melt & Mold)',
  fill: 'Fill & Transfer',
  hold: 'Pack, Hold & Cooling',
  recovery: 'Screw Recovery',
  other: 'Additional Parameters',
}

const GROUP_ORDER: SetupGroupKey[] = ['temps', 'fill', 'hold', 'recovery', 'other']

function fmtVal(value: number, quantity: Quantity, study: Study, withUnit = true): string {
  const display = toDisplay(value, quantity, study.units)
  const rounded =
    quantity === 'temperature'
      ? Math.abs(display - Math.round(display)) < 0.05 ? String(Math.round(display)) : display.toFixed(1)
      : quantity === 'pressure'
        ? study.units === 'imperial' || unitLabel(quantity, study.units) === 'psi'
          ? Math.round(display).toLocaleString('en-US')
          : Number(display.toPrecision(4)).toString()
        : quantity === 'time'
          ? display < 10 && Math.abs(display - Math.round(display)) >= 0.05
            ? display.toFixed(1)
            : Number(display.toPrecision(3)).toString()
          : quantity === 'length'
            ? display.toFixed(2)
            : quantity === 'mass'
              ? display.toFixed(2)
              : Number(display.toPrecision(4)).toString()
  if (!withUnit) return rounded
  const u = unitLabel(quantity, study.units)
  return u ? `${rounded} ${u}` : rounded
}

function fmtRange(low: number, high: number, quantity: Quantity, study: Study): string {
  return `${fmtVal(low, quantity, study, false)}–${fmtVal(high, quantity, study)}`
}

function numClose(a: number, b: number, quantity: Quantity): boolean {
  const tol = quantity === 'temperature' ? 0.5 : quantity === 'pressure' ? 1 : 0.05
  return Math.abs(a - b) <= tol
}

function interpolateFillTime(points: { speed: number; fillTime: number; pressureLimited?: boolean }[], speed: number): number | null {
  const valid = points.filter((p) => !p.pressureLimited && Number.isFinite(p.speed) && Number.isFinite(p.fillTime)).sort((a, b) => a.speed - b.speed)
  if (!valid.length) return null
  const exact = valid.find((p) => Math.abs(p.speed - speed) < 1e-6)
  if (exact) return exact.fillTime
  if (speed <= valid[0].speed) return valid[0].fillTime
  if (speed >= valid[valid.length - 1].speed) return valid[valid.length - 1].fillTime
  for (let i = 1; i < valid.length; i++) {
    const a = valid[i - 1]
    const b = valid[i]
    if (speed >= a.speed && speed <= b.speed && b.speed !== a.speed) {
      const t = (speed - a.speed) / (b.speed - a.speed)
      return a.fillTime + t * (b.fillTime - a.fillTime)
    }
  }
  return null
}

function latestSettingMap(study: Study): Record<string, number> {
  const out: Record<string, number> = {}
  for (const k of GUIDE_ORDER) {
    const g = study.guide?.[k]
    if (!g || g.skipped || !g.settings) continue
    Object.assign(out, g.settings)
  }
  return out
}

function latestCustomSettings(study: Study): { key: string; name: string; quantity: Quantity; value: number; source: string }[] {
  const byKey = new Map<string, { key: string; name: string; quantity: Quantity; value: number; source: string }>()
  const names: Record<string, string> = {
    viscosity: 'Viscosity curve',
    balance: 'Cavity balance',
    pressureDrop: 'Pressure drop',
    window: 'Process window',
    gateSeal: 'Gate seal',
    cooling: 'Cooling study',
    screwRecovery: 'Screw recovery',
  }
  for (const k of GUIDE_ORDER) {
    const g = study.guide?.[k]
    if (!g || g.skipped || !g.customSettings?.length) continue
    for (const c of g.customSettings) {
      if (c.value === undefined) continue
      const label = c.name.trim() || 'Custom setting'
      const key = `${c.quantity}:${label.toLowerCase()}`
      byKey.set(key, { key, name: label, quantity: c.quantity, value: c.value, source: names[k] ?? k })
    }
  }
  return [...byKey.values()]
}

function presetGroup(preset: string | undefined, quantity: Quantity): SetupGroupKey {
  switch (preset) {
    case 'melt_temp':
    case 'mold_temp':
      return 'temps'
    case 'injection_speed':
    case 'transfer_position':
      return 'fill'
    case 'hold_pressure':
    case 'hold_time':
    case 'cooling_time':
    case 'pack_pressure':
    case 'pack_time':
      return 'hold'
    case 'back_pressure':
    case 'screw_rpm':
      return 'recovery'
    default:
      if (quantity === 'temperature') return 'temps'
      if (quantity === 'speed') return 'fill'
      if (quantity === 'rotation') return 'recovery'
      return 'other'
  }
}

export function buildSetupSheet(study: Study): SetupSheetData {
  const ratio = pressRatio(study)
  const maximum = maxPressure(study)
  const pressureBasis = study.machine?.pressureDisplay === 'hydraulic' ? 'hydraulic' : 'plastic'
  const pTag = pressureBasis === 'hydraulic' ? 'hydraulic' : 'plastic'
  const g = study.guide
  const sheetSettings = latestSettingMap(study)
  const customSettings = latestCustomSettings(study)
  const doeOn = doeEnabled(study)
  const stale = doeOn && designIsStale(study)
  const activeRuns = doeOn ? study.runs.filter((r) => !r.archived && r.status === 'done') : []
  const validOptimum =
    doeOn && !stale && activeRuns.length > 0 && study.design && study.analysis?.optimum && study.analysis.optimum.length === study.design.factorIds.length
      ? decode(study, study.analysis.optimum)
      : null

  let tolerances: ProcessTolerancesResult | null = null
  if (doeOn && !stale && study.design && activeRuns.length > 0) {
    try {
      const res = computeProcessTolerances(study)
      if (res.specResponses.length > 0) tolerances = res
    } catch {
      tolerances = null
    }
  }
  const tolByFactorId = new Map<string, FactorTolerance>()
  for (const ft of tolerances?.factors ?? []) tolByFactorId.set(ft.factor.id, ft)

  // Compute study results once (skipping any skipped study).
  const vc = g?.viscosity && !g.viscosity.skipped ? viscosityCurve(g.viscosity, maximum, ratio) : null
  const bal = g?.balance && !g.balance.skipped && study.cavities > 1 ? cavityBalance(g.balance, study.cavities) : null
  const pd = g?.pressureDrop && !g.pressureDrop.skipped ? pressureDrop(g.pressureDrop, maximum, ratio) : null
  const pw = g?.window && !g.window.skipped ? processWindow(g.window) : null
  const gs = g?.gateSeal && !g.gateSeal.skipped ? gateSeal(g.gateSeal, study.cavities) : null
  const cl = g?.cooling && !g.cooling.skipped ? coolingTime(g.cooling) : null
  const sr =
    g?.screwRecovery && !g.screwRecovery.skipped
      ? screwRecovery(g.screwRecovery, {
          ratio,
          screwDiameter: study.machine?.screwDiameter,
          maxSurfaceSpeed: study.material?.maxSurfaceSpeed,
          coolingTime: cl?.shortest ?? undefined,
        })
      : null
  const tempMap = evaluateTempMap(study)

  const usedFactorIds = new Set<string>()
  const rows: SetupRow[] = []

  const factorForPreset = (preset: string) => {
    if (!validOptimum || !study.design) return null
    const id = study.design.factorIds.find((fid) => study.factors.find((f) => f.id === fid)?.preset === preset)
    if (!id) return null
    const factor = study.factors.find((f) => f.id === id)
    if (!factor) return null
    return { factor, setpoint: validOptimum[id], tol: tolByFactorId.get(id) }
  }

  const pushDoeRow = (
    id: string,
    group: SetupGroupKey,
    label: string,
    sublabel: string | undefined,
    f: NonNullable<ReturnType<typeof factorForPreset>>,
    studyNote?: string,
    shifted = false,
  ) => {
    usedFactorIds.add(f.factor.id)
    const tol = f.tol
    const minStudy = tol?.limitingLow && !['Part ', 'Boss ', 'Dimension'].some((p) => tol.limitingLow!.startsWith(p)) && /study|step|curve|window/i.test(tol.limitingLow)
      ? `min: ${tol.limitingLow.replace(/ study$/i, '').toLowerCase()}`
      : undefined
    rows.push({
      id,
      group,
      label,
      sublabel,
      target: fmtVal(f.setpoint, f.factor.quantity, study),
      limit: tol ? fmtRange(tol.low, tol.high, f.factor.quantity, study) : '—',
      limitNote: minStudy,
      alarm: tol ? fmtRange(tol.alarmLow, tol.alarmHigh, f.factor.quantity, study) : '—',
      source: tol?.limitingLow && /gate seal/i.test(tol.limitingLow) ? 'DOE + Gate seal' : 'DOE',
      sourceKind: 'doe',
      shifted,
      note: studyNote,
    })
  }

  const settingRow = (key: SettingKey, group: SetupGroupKey, label: string, sublabel?: string) => {
    const val = sheetSettings[key]
    if (val === undefined) return
    const q: Quantity = key === 'injectionLimit' || key === 'hold' || key === 'back' ? 'pressure' : 'temperature'
    rows.push({
      id: `setting-${key}`,
      group,
      label,
      sublabel,
      target: fmtVal(val, q, study),
      limit: '—',
      alarm: '—',
      source: 'Study setting',
      sourceKind: 'setting',
    })
  }

  // ---- Temperatures ----
  const meltDoe = factorForPreset('melt_temp')
  if (meltDoe) {
    const studyMelt = sheetSettings.melt
    const winTemp = g?.window && !g.window.skipped && g.window.temperature === 'melt' && pw?.temp ? pw.temp : null
    const shifted = studyMelt !== undefined && !numClose(meltDoe.setpoint, studyMelt, 'temperature')
    const parts: string[] = []
    if (studyMelt !== undefined && shifted) parts.push(`Studies: ${fmtVal(studyMelt, 'temperature', study)}`)
    if (winTemp) parts.push(`window ${fmtRange(winTemp[0], winTemp[1], 'temperature', study)}`)
    pushDoeRow('melt', 'temps', 'Melt temperature', '(air shot)', meltDoe, parts.length ? parts.join(' · ') : undefined, shifted)
  } else if (sheetSettings.melt !== undefined) {
    const winTemp = g?.window && !g.window.skipped && g.window.temperature === 'melt' && pw?.temp ? pw.temp : null
    rows.push({
      id: 'melt',
      group: 'temps',
      label: 'Melt temperature',
      sublabel: '(air shot)',
      target: fmtVal(sheetSettings.melt, 'temperature', study),
      limit: winTemp ? fmtRange(winTemp[0], winTemp[1], 'temperature', study) : '—',
      alarm: '—',
      source: winTemp ? 'Process window' : 'Study setting',
      sourceKind: winTemp ? 'study' : 'setting',
    })
  } else if (g?.window && !g.window.skipped && g.window.temperature === 'melt' && pw?.temp) {
    rows.push({
      id: 'melt',
      group: 'temps',
      label: 'Melt temperature',
      sublabel: '(air shot)',
      target: fmtRange(pw.temp[0], pw.temp[1], 'temperature', study),
      limit: fmtRange(pw.temp[0], pw.temp[1], 'temperature', study),
      alarm: '—',
      source: 'Process window',
      sourceKind: 'study',
    })
  }

  settingRow('nozzle', 'temps', 'Nozzle setpoint')
  settingRow('barrelFront', 'temps', 'Barrel front zone')
  settingRow('barrelRear', 'temps', 'Barrel rear zone')
  for (const c of customSettings.filter((x) => x.quantity === 'temperature')) {
    rows.push({
      id: `custom-${c.key}`,
      group: 'temps',
      label: c.name,
      sublabel: '(custom)',
      target: fmtVal(c.value, c.quantity, study),
      limit: '—',
      alarm: '—',
      source: c.source,
      sourceKind: 'setting',
    })
  }

  const moldDoe = factorForPreset('mold_temp')
  if (moldDoe) {
    const studyMold = sheetSettings.moldMoving ?? sheetSettings.moldFixed
    const shifted = studyMold !== undefined && !numClose(moldDoe.setpoint, studyMold, 'temperature')
    const hasWaterAtDifferent = (study.qualification?.waterLines ?? []).some(
      (w) => w.supplyTemp !== undefined && !numClose(w.supplyTemp, moldDoe.setpoint, 'temperature'),
    )
    const note =
      studyMold !== undefined && shifted
        ? `Studies${hasWaterAtDifferent ? ' / water' : ''}: ${fmtVal(studyMold, 'temperature', study)}`
        : undefined
    pushDoeRow('mold', 'temps', 'Mold temperature', '(both halves)', moldDoe, note, shifted)
  } else {
    const mm = sheetSettings.moldMoving
    const mf = sheetSettings.moldFixed
    const winMold = g?.window && !g.window.skipped && g.window.temperature === 'mold' && pw?.temp ? pw.temp : null
    if (mm !== undefined && mf !== undefined && numClose(mm, mf, 'temperature')) {
      rows.push({
        id: 'mold',
        group: 'temps',
        label: 'Mold temperature',
        sublabel: '(both halves)',
        target: fmtVal(mm, 'temperature', study),
        limit: winMold ? fmtRange(winMold[0], winMold[1], 'temperature', study) : '—',
        alarm: '—',
        source: winMold ? 'Process window' : 'Study setting',
        sourceKind: winMold ? 'study' : 'setting',
      })
    } else {
      settingRow('moldMoving', 'temps', 'Mold, moving half')
      settingRow('moldFixed', 'temps', 'Mold, stationary half')
    }
  }

  // ---- Fill & Transfer ----
  const speedDoe = factorForPreset('injection_speed')
  if (speedDoe) {
    const shifted = vc?.flatSpeed != null && !numClose(speedDoe.setpoint, vc.flatSpeed, 'speed')
    pushDoeRow(
      'speed',
      'fill',
      'Injection speed',
      undefined,
      speedDoe,
      vc?.flatSpeed != null && shifted ? `Viscosity knee: ${fmtVal(vc.flatSpeed, 'speed', study)}` : undefined,
      shifted,
    )
  } else if (vc?.flatSpeed != null) {
    rows.push({
      id: 'speed',
      group: 'fill',
      label: 'Injection speed',
      target: fmtVal(vc.flatSpeed, 'speed', study),
      limit: `≥ ${fmtVal(vc.flatSpeed, 'speed', study)}`,
      alarm: '—',
      source: 'Viscosity curve',
      sourceKind: 'study',
    })
  }

  if (sheetSettings.injectionLimit !== undefined) {
    rows.push({
      id: 'inj-limit',
      group: 'fill',
      label: 'Injection pressure limit',
      sublabel: `(${pTag})`,
      target: fmtVal(sheetSettings.injectionLimit, 'pressure', study),
      limit: pd?.usage !== null && pd?.usage !== undefined ? `${Math.round(pd.usage * 100)}% used at transfer` : '—',
      alarm: '—',
      source: pd ? 'Pressure drop' : 'Study setting',
      sourceKind: pd ? 'study' : 'setting',
    })
  }

  // ---- Pack, Hold & Cooling ----
  const holdDoe = factorForPreset('hold_pressure')
  if (holdDoe) {
    const studyHold = sheetSettings.hold
    const shifted = studyHold !== undefined && !numClose(holdDoe.setpoint, studyHold, 'pressure')
    const parts: string[] = []
    if (studyHold !== undefined && shifted) parts.push(`Studies: ${fmtVal(studyHold, 'pressure', study)}`)
    if (pw?.hold) parts.push(`win ${fmtRange(pw.hold[0], pw.hold[1], 'pressure', study)}`)
    pushDoeRow('hold-pressure', 'hold', 'Hold pressure', `(${pTag})`, holdDoe, parts.length ? parts.join(' · ') : undefined, shifted)
  } else if (sheetSettings.hold !== undefined || pw?.hold) {
    const target = sheetSettings.hold !== undefined ? fmtVal(sheetSettings.hold, 'pressure', study) : fmtRange(pw!.hold![0], pw!.hold![1], 'pressure', study)
    rows.push({
      id: 'hold-pressure',
      group: 'hold',
      label: 'Hold pressure',
      sublabel: `(${pTag})`,
      target,
      limit: pw?.hold ? fmtRange(pw.hold[0], pw.hold[1], 'pressure', study) : '—',
      alarm: '—',
      source: pw?.hold ? 'Process window' : 'Study setting',
      sourceKind: pw?.hold ? 'study' : 'setting',
    })
  }

  const holdTimeDoe = factorForPreset('hold_time')
  if (holdTimeDoe) {
    const shifted = gs?.suggested != null && holdTimeDoe.setpoint < gs.suggested - 0.05
    pushDoeRow(
      'hold-time',
      'hold',
      'Hold time',
      undefined,
      holdTimeDoe,
      gs?.suggested != null && shifted ? `Gate seal min: ${fmtVal(gs.suggested, 'time', study)}` : undefined,
      shifted,
    )
  } else if (gs?.suggested != null) {
    rows.push({
      id: 'hold-time',
      group: 'hold',
      label: 'Hold time',
      target: fmtVal(gs.suggested, 'time', study),
      limit: `≥ ${fmtVal(gs.suggested, 'time', study)}`,
      alarm: '—',
      source: 'Gate seal',
      sourceKind: 'study',
    })
  }

  const coolDoe = factorForPreset('cooling_time')
  if (coolDoe) {
    const shifted = cl?.shortest != null && !cl.unbracketed && coolDoe.setpoint < cl.shortest - 0.05
    pushDoeRow(
      'cooling-time',
      'hold',
      'Cooling time',
      undefined,
      coolDoe,
      cl?.shortest != null && shifted ? `Cooling min: ${fmtVal(cl.shortest, 'time', study)}` : undefined,
      shifted,
    )
  } else if (cl?.shortest != null && !cl.unbracketed) {
    rows.push({
      id: 'cooling-time',
      group: 'hold',
      label: 'Cooling time',
      target: fmtVal(cl.shortest, 'time', study),
      limit: `≥ ${fmtVal(cl.shortest, 'time', study)}`,
      alarm: '—',
      source: 'Cooling study',
      sourceKind: 'study',
    })
  }

  if (study.cycleTime !== undefined) {
    rows.push({
      id: 'cycle-time',
      group: 'hold',
      label: 'Cycle time',
      sublabel: '(reference)',
      target: fmtVal(study.cycleTime, 'time', study),
      limit: '—',
      alarm: '—',
      source: 'Study setup',
      sourceKind: 'setting',
    })
  }

  // ---- Screw Recovery ----
  const backDoe = factorForPreset('back_pressure')
  if (backDoe) {
    const shifted = sr?.suggestedBackPressure != null && !numClose(backDoe.setpoint, sr.suggestedBackPressure, 'pressure')
    pushDoeRow(
      'back-pressure',
      'recovery',
      'Back pressure',
      `(${pTag})`,
      backDoe,
      sr?.suggestedBackPressure != null && shifted ? `Screw recovery: ${fmtVal(sr.suggestedBackPressure, 'pressure', study)}` : undefined,
      shifted,
    )
  } else if (sr?.suggestedBackPressure != null) {
    const prevBack = sheetSettings.back
    const shifted = prevBack !== undefined && !numClose(sr.suggestedBackPressure, prevBack, 'pressure')
    rows.push({
      id: 'back-pressure',
      group: 'recovery',
      label: 'Back pressure',
      sublabel: `(${pTag})`,
      target: fmtVal(sr.suggestedBackPressure, 'pressure', study),
      limit: `≥ ${fmtVal(sr.suggestedBackPressure, 'pressure', study)}`,
      alarm: '—',
      source: 'Screw recovery',
      sourceKind: 'study',
      shifted,
      note: shifted ? `Earlier setting: ${fmtVal(prevBack!, 'pressure', study)}` : undefined,
    })
  } else {
    settingRow('back', 'recovery', 'Back pressure', `(${pTag})`)
  }

  const rpm = g?.screwRecovery && !g.screwRecovery.skipped ? g.screwRecovery.rpm : undefined
  if (rpm !== undefined) {
    rows.push({
      id: 'screw-rpm',
      group: 'recovery',
      label: 'Screw speed',
      target: `${rpm} rpm`,
      limit: study.material?.maxSurfaceSpeed ? `≤ ${Math.round(study.material.maxSurfaceSpeed)} mm/s surf.` : '—',
      alarm: '—',
      source: 'Screw recovery',
      sourceKind: 'study',
    })
  }

  // ---- Any remaining DOE factors & custom non-temperature settings ----
  if (validOptimum && study.design) {
    for (const fid of study.design.factorIds) {
      if (usedFactorIds.has(fid)) continue
      const factor = study.factors.find((f) => f.id === fid)
      if (!factor) continue
      pushDoeRow(`factor-${fid}`, presetGroup(factor.preset, factor.quantity), factor.name, undefined, {
        factor,
        setpoint: validOptimum[fid],
        tol: tolByFactorId.get(fid),
      })
    }
  }
  for (const c of customSettings.filter((x) => x.quantity !== 'temperature')) {
    rows.push({
      id: `custom-${c.key}`,
      group: 'other',
      label: c.name,
      sublabel: '(custom)',
      target: fmtVal(c.value, c.quantity, study),
      limit: '—',
      alarm: '—',
      source: c.source,
      sourceKind: 'setting',
    })
  }

  const groups = GROUP_ORDER.map((key) => ({
    key,
    title: GROUP_TITLE[key],
    rows: rows.filter((r) => r.group === key),
  })).filter((grp) => grp.rows.length > 0)

  // ---- Non-redundant notes ----
  const notes: string[] = []
  if (moldDoe) {
    const waterSupply = (study.qualification?.waterLines ?? []).find((w) => w.supplyTemp !== undefined)?.supplyTemp
    const refTemp = waterSupply ?? tempMap.setpoint
    if (refTemp !== null && Math.abs(moldDoe.setpoint - refTemp) > 5) {
      notes.push(
        `Check mold temp target mismatch: DOE optimum is ${fmtVal(moldDoe.setpoint, 'temperature', study)}, while water-line supply / temp map were recorded at ${fmtVal(refTemp, 'temperature', study)}.`,
      )
    }
  }
  if (gs?.sealTime != null && gs.suggested != null) {
    notes.push(`Gate seal: seals at ${fmtVal(gs.sealTime, 'time', study)} → minimum hold time ${fmtVal(gs.suggested, 'time', study)}.`)
  }
  if (sr?.surfaceSpeed != null && rpm !== undefined) {
    const diam = study.machine?.screwDiameter
    const limit = study.material?.maxSurfaceSpeed
    notes.push(
      `Screw surface speed: ${Math.round(sr.surfaceSpeed)} mm/s at ${rpm} rpm${diam ? ` (${diam} mm ref. screw)` : ''}${limit ? ` — limit ${Math.round(limit)} mm/s${sr.surfaceSpeedOver ? ' (OVER LIMIT)' : ''}` : ''}.`,
    )
  }
  if (pd?.verdict === 'limited' || pd?.verdict === 'tight') {
    notes.push(`Pressure margin is ${pd.verdict} (${Math.round((pd.usage ?? 0) * 100)}% of reference press maximum).`)
  }
  for (const w of tolerances?.constraintWarnings ?? []) notes.push(w)
  if (stale) notes.push('DOE design changed since runs were generated — DOE targets withheld until updated.')

  // ---- Part acceptance targets ----
  const specs: SetupSpecRow[] = []
  const goalMap = new Map(goalsInUse(study).map((entry) => [entry.series.responseId, entry.goal.goal]))
  for (const r of study.responses) {
    if (r.kind === 'continuous' && (r.specLow !== undefined || r.specHigh !== undefined || r.target !== undefined)) {
      specs.push({
        label: r.name,
        target: r.target !== undefined ? fmtVal(r.target, r.quantity, study) : '—',
        spec:
          r.specLow !== undefined && r.specHigh !== undefined
            ? fmtRange(r.specLow, r.specHigh, r.quantity, study)
            : r.specLow !== undefined
              ? `≥ ${fmtVal(r.specLow, r.quantity, study)}`
              : `≤ ${fmtVal(r.specHigh!, r.quantity, study)}`,
      })
    } else if (r.kind === 'rating') {
      const goal = goalMap.get(r.id)
      if (goal && goal.kind !== 'none') {
        specs.push({
          label: `${r.name} (rating 1–5)`,
          target: goal.kind === 'minimize' ? 'Minimize' : goal.kind === 'maximize' ? 'Maximize' : `Target ${goal.target}`,
          spec: goal.kind === 'minimize' && goal.high !== undefined ? `≤ ${goal.high} (goal)` : goal.kind === 'maximize' && goal.low !== undefined ? `≥ ${goal.low} (goal)` : '—',
        })
      }
    }
  }

  // ---- Transfer benchmarks (Option C) ----
  const benchmarks: SetupBenchmark[] = []
  if (vc?.flatSpeed != null) {
    const fill = interpolateFillTime(vc.points, vc.flatSpeed)
    if (fill !== null) {
      benchmarks.push({ label: 'Target fill time', value: `~${fill.toFixed(2)} s`, note: `at ${fmtVal(vc.flatSpeed, 'speed', study)} knee` })
    }
  }
  if (gs?.sealTime != null) {
    benchmarks.push({
      label: 'Gate seal time',
      value: `${gs.sealTime.toFixed(1)} s`,
      note: gs.suggested != null ? `hold ≥ ${gs.suggested.toFixed(1)} s` : '',
    })
  }
  if (bal?.imbalance != null) {
    const allow = g?.balance?.allowable ?? DEFAULT_ALLOWABLE_IMBALANCE
    benchmarks.push({ label: 'Cavity balance', value: `${bal.imbalance.toFixed(1)}%`, note: `spread (limit ${allow}%)` })
  }
  if (sr?.meanRecovery != null) {
    const activePt =
      sr.suggestedBackPressure != null
        ? sr.points.find((p) => Math.abs(p.backPressure - sr.suggestedBackPressure!) < 1e-6)
        : sr.points.at(-1)
    const parts: string[] = []
    if (activePt) parts.push(`${activePt.range.toFixed(1)} s range`)
    if (sr.coolingMargin !== null) parts.push(`${sr.coolingMargin.toFixed(1)} s margin`)
    benchmarks.push({ label: 'Recovery time', value: `${sr.meanRecovery.toFixed(1)} s`, note: parts.join(' · ') })
  }
  if (study.planning?.shotGrams !== undefined) {
    benchmarks.push({ label: 'Full shot weight', value: fmtVal(study.planning.shotGrams, 'mass', study), note: 'parts + runner' })
  }

  // ---- Release status ----
  const q = study.qualification
  const signOff = q?.signOff
  const checklist = q?.checklist ?? []
  const openItems = checklist.filter((i) => !i.done).length
  const signed = Boolean(signOff?.approvedBy?.trim() && signOff?.date?.trim())
  const draftReasons: string[] = []
  if (!signed) draftReasons.push('Unsigned')
  if (openItems > 0) draftReasons.push(`${openItems} checklist ${openItems === 1 ? 'item' : 'items'} open`)
  if (stale) draftReasons.push('Design changed')
  const status: SetupSheetData['status'] = draftReasons.length === 0 ? 'released' : 'draft'

  // ---- Material summary ----
  const mat = study.material
  const material = mat
    ? {
        name: mat.name,
        supplier: mat.supplier,
        meltFlow: mat.meltFlow !== undefined ? `${mat.meltFlow} g/10 min` : undefined,
        shrinkage: mat.shrinkage?.low !== undefined && mat.shrinkage?.high !== undefined ? `${mat.shrinkage.low}–${mat.shrinkage.high}%` : undefined,
        maxRegrind: mat.maxRegrind !== undefined ? `${mat.maxRegrind}%` : undefined,
        dryTemp: mat.dryTemp !== undefined ? fmtVal(mat.dryTemp, 'temperature', study) : undefined,
        dryTime:
          mat.dryTime?.low !== undefined && mat.dryTime?.high !== undefined
            ? `${mat.dryTime.low}–${mat.dryTime.high} h`
            : mat.dryTime?.low !== undefined
              ? `≥ ${mat.dryTime.low} h`
              : undefined,
        maxMoisture: mat.maxMoisture !== undefined ? `${mat.maxMoisture.toFixed(2)}%` : undefined,
        maxResidence: mat.maxResidence !== undefined ? `${mat.maxResidence} min` : undefined,
        meltRange: mat.melt?.low !== undefined && mat.melt?.high !== undefined ? fmtRange(mat.melt.low, mat.melt.high, 'temperature', study) : undefined,
        moldRange: mat.mold?.low !== undefined && mat.mold?.high !== undefined ? fmtRange(mat.mold.low, mat.mold.high, 'temperature', study) : undefined,
        notes: mat.notes,
      }
    : undefined

  // ---- Water lines (Page 2 only) ----
  const fUnit = flowUnit(study.units)
  const waterLines = (q?.waterLines ?? []).map((w) => ({
    id: w.id,
    half: w.half,
    circuit: w.circuit,
    portIn: w.portIn,
    portOut: w.portOut,
    flow: w.flowRate !== undefined ? `${Number(flowToDisplay(w.flowRate, study.units).toFixed(1))} ${fUnit}` : '–',
    supplyTemp: w.supplyTemp !== undefined ? fmtVal(w.supplyTemp, 'temperature', study) : '–',
  }))

  const tUnit = unitLabel('temperature', study.units)
  const tempMapTarget =
    tempMap.setpoint !== null
      ? `${fmtVal(tempMap.setpoint, 'temperature', study)} ± ${Math.round(deltaToDisplay(tempMap.spread, 'temperature', study.units))} ${tUnit}`
      : undefined

  const basisLabel = tolerances?.basis === 'pi90' ? '90% PI' : tolerances?.basis === 'mean' ? 'Mean' : '95% PI'
  const toleranceSummary = tolerances
    ? `${basisLabel} · Alarms at ${Math.round(tolerances.alarmFraction * 100)}% of tolerance band`
    : undefined

  return {
    title: study.name.trim() || 'Untitled study',
    cavitiesLabel: study.cavities === 1 ? '1 cavity' : `${study.cavities} cavities`,
    shotVolume: study.shotVolume !== undefined ? fmtVal(study.shotVolume, 'volume', study) : undefined,
    cycleTime: study.cycleTime !== undefined ? fmtVal(study.cycleTime, 'time', study) : undefined,
    partUnitsLabel: study.units === 'metric' ? 'Metric (g, mm)' : 'Imperial (oz, in)',
    pressReadoutLabel: `psi / °F (${pressureBasis})`,
    pressureBasis,
    intensificationRatio: study.machine?.intensificationRatio,
    pressName: study.machine?.name.trim() || 'Unspecified',
    updatedDate: (signOff?.date?.trim() || study.updatedAt.slice(0, 10)),
    status,
    draftReasons,
    material,
    toleranceSummary,
    groups,
    notes,
    specs,
    benchmarks,
    signOff: signed ? { approvedBy: signOff!.approvedBy!.trim(), date: signOff!.date!.trim(), notes: signOff?.notes?.trim() } : null,
    waterLines,
    waterDiagram: q?.waterDiagram,
    tempMapTarget,
    hasBackPage: waterLines.length > 0 || Boolean(q?.waterDiagram),
  }
}
