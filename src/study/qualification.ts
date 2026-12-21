import type { SectionId } from '../app/sections'
import { GUIDE_STUDIES, statusOf } from '../guide/info'
import { confirmStudy, goalsInUse, type ConfirmationOutcome } from './analysis'
import { designIsStale } from './design'
import { baselineCapability } from '../stats'
import { doeEnabled, newId, type QualificationChecklistItem, type Study } from './schema'
import { GUIDE_ORDER, SETTINGS, type SettingKey } from './settings'
import { computeProcessTolerances, type ProcessTolerancesResult } from './tolerances'
import { toDisplay } from './units'

/** Litres per minute in one US gallon per minute. */
const LPM_PER_GPM = 3.785411784

/** Water flow is stored in L/min and shown in L/min (metric) or US gpm (imperial), like other volumes. */
export function flowUnit(units: Study['units']): string {
  return units === 'imperial' ? 'gpm' : 'L/min'
}

export function flowToDisplay(lpm: number, units: Study['units']): number {
  return units === 'imperial' ? lpm / LPM_PER_GPM : lpm
}

export function flowFromDisplay(value: number, units: Study['units']): number {
  return units === 'imperial' ? value * LPM_PER_GPM : value
}

/** Default allowable mold surface temperature spread around setpoint: ±10 °F in °C. */
export const DEFAULT_TEMP_SPREAD_C = (10 * 5) / 9

/** Kulkarni Ch. 10 (p269–277) starting qualification checklist. */
export function defaultChecklist(): QualificationChecklistItem[] {
  const labels = [
    'Material dried and moisture verified per datasheet',
    'Press shot capacity, clamp force, and residence time verified',
    'Molding studies completed (viscosity, balance, pressure drop, window, gate seal, cooling)',
    'Screw recovery / back pressure and surface speed verified',
    'Water-line routing and flow rates documented',
    'Mold surface temperature map within allowed spread',
    'DOE and confirmation runs completed (if applicable)',
    'Process tolerances and press alarm limits entered',
    'Capability baseline (30 pieces) reviewed against specs',
    'Master process sheet signed and released to production',
  ]
  return labels.map((label) => ({ id: newId(), label, done: false }))
}

export interface QualificationStep {
  id: 'studies' | 'doe' | 'tolerances' | 'capability' | 'signoff'
  label: string
  status: 'done' | 'in-progress' | 'open'
  detail: string
  target: SectionId
}

/** A recorded value alone does not establish that every goal was confirmed. */
export function confirmationStatus(study: Study) {
  const outcomes: ConfirmationOutcome[] = []
  const pending = (detail: string) => ({ detail, outcomes, ok: false })
  if (!doeEnabled(study)) return pending('DOE stage off.')
  if (designIsStale(study)) return pending('Review the changed design before confirming results.')
  const { confirmation, optimum } = study.analysis ?? {}
  if (!study.design || !optimum || optimum.length !== study.design.factorIds.length) return pending('No valid setpoint selected.')
  if (!confirmation) return pending('Confirmation pending.')
  const goals = goalsInUse(study)
  if (!goals.length) return pending('No response goals selected.')
  const required = goals.length * confirmation.runs
  const recorded = goals.reduce((n, { series }) =>
    n + (confirmation.values[series.key] ?? []).slice(0, confirmation.runs).filter((v) => v !== null).length, 0)
  if (!recorded) return pending('Confirmation pending.')
  try {
    outcomes.push(...confirmStudy(study))
  } catch {
    return pending('Confirmation could not be evaluated with the current model.')
  }
  const incomplete = recorded < required ? `Only ${recorded} of ${required} confirmation readings recorded.` : ''
  const outside = outcomes.filter((c) => c.check && !c.check.inside)
  if (outside.length) return pending([`Outside expected range for ${outside.map((c) => c.series.label).join(', ')}.`, incomplete].filter(Boolean).join(' '))
  if (incomplete) return pending(incomplete)
  if (outcomes.some((c) => !c.check)) return pending('An expected range could not be calculated for every response.')
  return { detail: 'All confirmation averages are within their expected ranges.', outcomes, ok: true }
}

export function qualificationFlow(study: Study): QualificationStep[] {
  const studyStatuses = GUIDE_STUDIES.map((g) => statusOf(study, g.key))
  const doneStudies = studyStatuses.filter((s) => s === 'done').length
  const totalStudies = GUIDE_STUDIES.length
  const studiesStatus: QualificationStep['status'] =
    doneStudies === totalStudies ? 'done' : doneStudies > 0 || studyStatuses.some((s) => s === 'skipped') ? 'in-progress' : 'open'

  const doeOn = doeEnabled(study)
  const active = study.runs.filter((r) => !r.archived)
  const doneRuns = active.filter((r) => r.status === 'done').length
  const pendingRuns = active.filter((r) => r.status === 'pending').length
  const confirmation = confirmationStatus(study)
  const doeStatus: QualificationStep['status'] = !doeOn || (confirmation.ok && doneRuns > 0 && pendingRuns === 0)
    ? 'done' : doneRuns > 0 ? 'in-progress' : 'open'
  const doeDetail = doeOn ? `${doneRuns} of ${active.length} active runs done. ${confirmation.detail}` : 'DOE stage off (not required).'

  let tolStatus: QualificationStep['status'] = 'open'
  let tolDetail = 'DOE stage off.'
  if (!doeOn) {
    tolStatus = 'done'
  } else if (designIsStale(study)) {
    tolDetail = 'Review the changed design.'
  } else if (study.design && doneRuns >= 3) {
    try {
      const tol = computeProcessTolerances(study)
      if (tol.specResponses.length === 0) {
        tolDetail = 'Add spec limits on a continuous response.'
      } else if (tol.setpointOk && tol.constraintWarnings.length === 0) {
        tolStatus = 'done'
        tolDetail = `${tol.factors.length} factor tolerances set (${tol.basis}).`
      } else {
        tolStatus = 'in-progress'
        tolDetail = tol.constraintWarnings[0] ?? `No margin at ${tol.basis} for ${tol.failingAtSetpoint.join(', ')}.`
      }
    } catch {
      tolDetail = 'Finish more DOE runs to fit tolerances.'
    }
  } else {
    tolDetail = 'Requires finished DOE runs.'
  }

  const baselineEntries = Object.entries(study.baseline ?? {}).filter(([, arr]) => arr.length >= 2)
  let capStatus: QualificationStep['status'] = 'open'
  let capDetail = 'No baseline measurements entered yet.'
  if (baselineEntries.length > 0) {
    const [respId, values] = baselineEntries[0]
    const resp = study.responses.find((r) => r.id === respId)
    const cap = resp
      ? baselineCapability(
          values.map((v) => toDisplay(v, resp.quantity, study.units)),
          {
            low: resp.specLow !== undefined ? toDisplay(resp.specLow, resp.quantity, study.units) : undefined,
            high: resp.specHigh !== undefined ? toDisplay(resp.specHigh, resp.quantity, study.units) : undefined,
          },
        )
      : baselineCapability(values)
    if (cap) {
      capStatus = cap.n >= 30 && (cap.cpk === null || cap.cpk >= 1.33) ? 'done' : 'in-progress'
      capDetail = `${resp?.name ?? respId}: n = ${cap.n}${cap.cpk !== null ? `, Cpk = ${cap.cpk.toFixed(2)}` : ''}${cap.ppk !== null ? `, Ppk = ${cap.ppk.toFixed(2)}` : ''}.`
    }
  }

  const signOff = study.qualification?.signOff
  const checklist = study.qualification?.checklist ?? []
  const checkedCount = checklist.filter((i) => i.done).length
  const signed = Boolean(signOff?.approvedBy?.trim() && signOff?.date?.trim())
  const signStatus: QualificationStep['status'] = signed && checkedCount === checklist.length ? 'done' : signed || checkedCount > 0 ? 'in-progress' : 'open'
  const signDetail = signed ? `Signed by ${signOff!.approvedBy!.trim()} on ${signOff!.date!.trim()}. ${checklist.length ? `${checkedCount} of ${checklist.length} checklist items done.` : 'No checklist recorded.'}` : checklist.length ? `${checkedCount} of ${checklist.length} checklist items done.` : 'Checklist not started.'

  return [
    { id: 'studies', label: 'Molding studies', status: studiesStatus, detail: `${doneStudies} of ${totalStudies} complete.`, target: 'guide' },
    { id: 'doe', label: 'DOE & confirmation', status: doeStatus, detail: doeDetail, target: doeOn ? 'analyze' : 'guide' },
    { id: 'tolerances', label: 'Process tolerances', status: tolStatus, detail: tolDetail, target: doeOn ? 'analyze' : 'qualification' },
    { id: 'capability', label: 'Capability baseline', status: capStatus, detail: capDetail, target: 'design' },
    { id: 'signoff', label: 'Checklist & sign-off', status: signStatus, detail: signDetail, target: 'qualification' },
  ]
}

export interface ProcessSheetData {
  sourceStudy: string | null
  settings: { key: SettingKey; label: string; quantity: 'temperature' | 'pressure'; value: number }[]
  tolerances: ProcessTolerancesResult | null
}

/** Collects final process settings from the latest non-skipped molding study plus DOE tolerances. */
export function finalProcessSheet(study: Study): ProcessSheetData {
  const latestKey = [...GUIDE_ORDER].reverse().find((k) => {
    const g = study.guide?.[k]
    return g && !g.skipped && g.settings && Object.keys(g.settings).length > 0
  })
  const settingsMap: Record<string, number> = {}
  for (const k of GUIDE_ORDER) {
    const g = study.guide?.[k]
    if (!g || g.skipped || !g.settings) continue
    Object.assign(settingsMap, g.settings)
  }
  const settings = SETTINGS.flatMap((s) => (settingsMap[s.key] !== undefined ? [{ ...s, value: settingsMap[s.key] }] : []))
  let tolerances: ProcessTolerancesResult | null = null
  if (doeEnabled(study) && study.design && !designIsStale(study) && study.runs.some((r) => !r.archived && r.status === 'done')) {
    try {
      const res = computeProcessTolerances(study)
      if (res.specResponses.length > 0) tolerances = res
    } catch {
      tolerances = null
    }
  }
  return {
    sourceStudy: latestKey ? (GUIDE_STUDIES.find((g) => g.key === latestKey)?.title ?? latestKey) : null,
    settings,
    tolerances,
  }
}

export interface TempMapRow {
  id: string
  half: 'moving' | 'stationary'
  location: string
  measured: number | null
  delta: number | null
  outOfSpec: boolean
}

export interface TempMapEvaluation {
  setpoint: number | null
  spread: number
  rows: TempMapRow[]
  flaggedCount: number
}

/** Evaluates mold surface temperature measurements against setpoint ± spread (all °C). */
export function evaluateTempMap(study: Study): TempMapEvaluation {
  const q = study.qualification
  const spread = q?.tempSpread ?? DEFAULT_TEMP_SPREAD_C
  let setpoint = q?.tempSetpoint ?? null
  if (setpoint === null) {
    for (const k of [...GUIDE_ORDER].reverse()) {
      const s = study.guide?.[k]?.settings
      if (!s || study.guide?.[k]?.skipped) continue
      const candidate = s.moldMoving ?? s.moldFixed
      if (candidate !== undefined) {
        setpoint = candidate
        break
      }
    }
  }
  const rows: TempMapRow[] = (q?.tempPoints ?? []).map((pt) => {
    const delta = setpoint !== null && pt.measured !== null ? pt.measured - setpoint : null
    const outOfSpec = delta !== null && Math.abs(delta) > spread + 1e-6
    return { id: pt.id, half: pt.half, location: pt.location, measured: pt.measured, delta, outOfSpec }
  })
  return { setpoint, spread, rows, flaggedCount: rows.filter((r) => r.outOfSpec).length }
}

/** Estimates decoded byte size of a base64 data URL. */
export function dataUrlBytes(dataUrl: string): number {
  const idx = dataUrl.indexOf(',')
  if (idx < 0) return dataUrl.length
  return Math.floor(((dataUrl.length - idx - 1) * 3) / 4)
}

/**
 * Downscales and JPEG-compresses an image file client-side so water-line diagrams stay compact
 * inside `.doe.json` files and IndexedDB.
 */
export async function compressImageToDataUrl(file: File, maxDim = 1400, quality = 0.8, maxBytes = 350_000): Promise<string> {
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read image'))
    reader.readAsDataURL(file)
  })
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image()
    el.onload = () => resolve(el)
    el.onerror = () => reject(new Error('Could not decode image'))
    el.src = rawUrl
  })
  const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round((img.width || 1) * scale))
  canvas.height = Math.max(1, Math.round((img.height || 1) * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) return rawUrl
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)

  let q = quality
  let out = canvas.toDataURL('image/jpeg', q)
  while (dataUrlBytes(out) > maxBytes && q > 0.35) {
    q = Math.max(0.3, q - 0.12)
    out = canvas.toDataURL('image/jpeg', q)
  }
  return out
}
