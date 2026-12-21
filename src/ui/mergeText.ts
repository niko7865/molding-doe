import { sameJson } from '../study/merge'
import type { Guide, Study } from '../study/schema'
import type { Conflict, QualificationSettingKey } from '../study/merge'
import { flowToDisplay, flowUnit } from '../study/qualification'
import { SETTINGS } from '../study/settings'
import { deltaToDisplay, toDisplay, unitLabel, type Quantity } from '../study/units'
import { fmt } from './chartUtils'
import { formatValue } from './format'
import { studyTitle } from './settingsText'

export function conflictLabel(c: Conflict, study: Study): string {
  if (c.field === 'guide') {
    const title = studyTitle(c.studyKey)
    switch (c.part) {
      case 'setting':
        return `Molding study: ${title} — ${SETTINGS.find((s) => s.key === c.settingKey)?.label ?? c.settingKey}`
      case 'rows':
        return `Molding study: ${title} — measurements`
      case 'series':
        return `Molding study: ${title} — short-shot series`
      case 'packHold':
        return `Molding study: ${title} — pack and hold`
      case 'notes':
        return `Molding study: ${title} — notes`
      case 'skipped':
        return `Molding study: ${title} — skipped status`
      case 'customSettings':
        return `Molding study: ${title} — custom settings`
      case 'options':
        return `Molding study: ${title} — options`
    }
  }
  if (c.field === 'confirmation') {
    const [respId, stat] = c.seriesKey.split(':')
    const resp = study.responses.find((r) => r.id === respId)?.name ?? c.seriesKey
    const suffix = stat === 'mean' ? ' (cavity mean)' : stat === 'sd' ? ' (cavity SD)' : stat?.startsWith('c') ? ` (cavity ${stat.slice(1)})` : ''
    return `Confirmation run ${c.runIndex + 1}, ${resp}${suffix}`
  }
  if (c.field === 'spec') {
    const response = study.responses.find((r) => r.id === c.responseId)?.name ?? c.responseId
    return `${response} — ${c.key === 'specLow' ? 'spec low' : c.key === 'specHigh' ? 'spec high' : 'target'}`
  }
  if (c.field === 'baseline') {
    return `${study.responses.find((r) => r.id === c.responseId)?.name ?? c.responseId} — baseline shots`
  }
  if (c.field === 'qualification') {
    switch (c.part) {
      case 'checklist':
        return `Qualification checklist — ${c.mine.label}`
      case 'waterLine':
        return `Water line ${c.mine.circuit || c.id}`
      case 'tempPoint':
        return `Mold temperature — ${c.mine.location || c.id}`
      case 'setting':
        return `Qualification — ${QUALIFICATION_SETTING_LABEL[c.id]}`
    }
  }
  const run = `Run ${c.runOrder}`
  if (c.field === 'result') {
    const resp = study.responses.find((r) => r.id === c.responseId)
    const response = resp?.name ?? c.responseId
    const cavity = resp?.perCavity && study.cavities > 1 ? `, cavity ${c.cavity + 1}` : ''
    return `${run}, ${response}${cavity}`
  }
  if (c.field === 'shotValue') {
    const resp = study.responses.find((r) => r.id === c.responseId)
    const response = resp?.name ?? c.responseId
    const cavity = resp?.perCavity && study.cavities > 1 ? `, cavity ${c.cavity + 1}` : ''
    return `${run}, ${response}, shot ${c.shot + 1}${cavity}`
  }
  return `${run}, ${c.field}`
}

function guideOptionSummary(entry: Record<string, unknown>, study: Study): string {
  const parts: string[] = []
  if (entry.threshold !== undefined) parts.push(`threshold ${entry.threshold}%`)
  if (entry.xAxis !== undefined) parts.push(`x-axis ${entry.xAxis}`)
  if (entry.method !== undefined) parts.push(`method ${entry.method === 'wr' ? 'Wareham & Ratzlaff' : String(entry.method)}`)
  if (entry.smooth !== undefined) parts.push(`smoothing ${entry.smooth ? 'on' : 'off'}`)
  if (entry.gate !== undefined) parts.push(`${String(entry.gate)} gate`)
  if (entry.allowable !== undefined) parts.push(`allowable ${entry.allowable}%`)
  if (entry.tolerance !== undefined) parts.push(`tolerance ${entry.tolerance}%`)
  if (entry.temperature !== undefined) parts.push(`${entry.temperature} temp`)
  if (entry.label !== undefined) parts.push(String(entry.label))
  const q = (entry.quantity as Quantity | undefined) ?? 'none'
  if (typeof entry.specLow === 'number') parts.push(`low ${formatValue(entry.specLow, q, study)}`)
  if (typeof entry.specHigh === 'number') parts.push(`high ${formatValue(entry.specHigh, q, study)}`)
  if (typeof entry.rpm === 'number') parts.push(`${entry.rpm} rpm`)
  if (typeof entry.maxRange === 'number') parts.push(`max range ${entry.maxRange} s`)
  return parts.join(', ') || 'defaults'
}

type GuideEntry = NonNullable<Guide[keyof Guide]>

function guideRows(entry: GuideEntry, part: 'rows' | 'series', study: Study) {
  const show = (value: number | null, quantity: Quantity) => value == null ? '—' : formatValue(value, quantity, study)
  const weights = (values: (number | null)[]) => values.map((w, i) => `C${i + 1} ${show(w, 'mass')}`).join(' · ')
  if (part === 'series') {
    return 'series' in entry ? (entry.series ?? []).map((r) => `${r.fill ?? '—'}% · ${weights(r.weights)}`) : []
  }
  return entry.rows.map((row) => {
    if (Array.isArray(row)) return weights(row)
    if ('speed' in row) return [show(row.speed, 'speed'), show(row.fillTime, 'time'), show(row.pressure, 'pressure')].join(' · ')
    if ('segment' in row) return `${row.segment} · ${show(row.pressure, 'pressure')}`
    if ('weight' in row) return `${show(row.time, 'time')} · ${weights([row.weight, ...(row.others ?? [])])}`
    if ('value' in row) return `${show(row.time, 'time')} · ${show(row.value, 'quantity' in entry ? entry.quantity : 'none')}`
    if ('temp' in row) return `${show(row.temp, 'temperature')} · ${show(row.hold, 'pressure')} · ${row.outcome}`
    return [show(row.backPressure, 'pressure'), ...row.times.map((v) => show(v, 'time'))].join(' · ')
  })
}

function rowDifferences(c: Extract<Conflict, { field: 'guide' }>, side: 'mine' | 'theirs', study: Study) {
  const part = c.part === 'series' ? 'series' : 'rows'
  const a = guideRows(c[side], part, study)
  const b = guideRows(side === 'mine' ? c.theirs : c.mine, part, study)
  const rows = (entry: GuideEntry) => part === 'rows' ? entry.rows : 'series' in entry ? entry.series ?? [] : []
  const master = rows(c.mine)
  const file = rows(c.theirs)
  return Array.from({ length: Math.max(a.length, b.length) }, (_, i) =>
    sameJson(master[i], file[i]) ? '' : `Row ${i + 1} · ${a[i] ?? '(absent)'}`,
  ).filter(Boolean).join('\n')
}

const QUALIFICATION_SETTING_LABEL: Record<QualificationSettingKey, string> = {
  waterDiagram: 'water-line diagram',
  tempSetpoint: 'mold temperature target',
  tempSpread: 'allowed temperature spread',
  signOff: 'sign-off',
}

export function conflictValue(c: Conflict, side: 'mine' | 'theirs', study: Study): string {
  if (c.field === 'spec') {
    const q = study.responses.find((r) => r.id === c.responseId)?.quantity ?? 'none'
    return formatValue(c[side], q, study)
  }
  if (c.field === 'baseline') {
    const vals = c[side]
    const mean = vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length)
    const q = study.responses.find((r) => r.id === c.responseId)?.quantity ?? 'none'
    return `${vals.length} shots, mean ${formatValue(mean, q, study)}`
  }
  if (c.field === 'qualification') {
    switch (c.part) {
      case 'checklist': {
        const it = c[side]
        return it.done ? `done${it.date ? ` ${it.date}` : ''}${it.initials ? ` (${it.initials})` : ''}` : 'not done'
      }
      case 'waterLine': {
        const w = c[side]
        const flow = w.flowRate !== undefined ? `${fmt(flowToDisplay(w.flowRate, study.units))} ${flowUnit(study.units)}` : 'no flow'
        return `${w.portIn || '?'} → ${w.portOut || '?'}, ${flow}${w.supplyTemp !== undefined ? `, ${formatValue(w.supplyTemp, 'temperature', study)}` : ''}`
      }
      case 'tempPoint': {
        const p = c[side]
        return p.measured !== null ? formatValue(p.measured, 'temperature', study) : '(blank)'
      }
      case 'setting': {
        const v = c[side]
        if (v === undefined) return '(blank)'
        if (c.id === 'tempSetpoint') return formatValue(v as number, 'temperature', study)
        if (c.id === 'tempSpread') return `± ${fmt(deltaToDisplay(v as number, 'temperature', study.units))} ${unitLabel('temperature', study.units)}`
        if (c.id === 'waterDiagram') return 'image'
        const so = v as { approvedBy?: string; date?: string }
        return [so.approvedBy, so.date].filter(Boolean).join(', ') || '(empty)'
      }
    }
  }
  if (c.field === 'guide') {
    const entry = c[side]
    switch (c.part) {
      case 'skipped':
        return entry.skipped ? 'skipped' : 'not skipped'
      case 'notes': {
        const txt = entry.notes?.trim() ?? ''
        return txt || '(empty)'
      }
      case 'setting': {
        const v = entry.settings?.[c.settingKey!]
        if (v === undefined) return '(blank)'
        const q = SETTINGS.find((s) => s.key === c.settingKey)?.quantity ?? 'temperature'
        return formatValue(v, q, study)
      }
      case 'customSettings': {
        const list = (entry.customSettings ?? []).filter((x) => x.value !== undefined)
        return list.map((x) => `${x.name || 'Custom'}: ${formatValue(x.value!, x.quantity, study)}`).join(', ') || '(none)'
      }
      case 'options':
        return guideOptionSummary(entry as Record<string, unknown>, study)
      case 'rows':
      case 'series':
        return rowDifferences(c, side, study)
      case 'packHold': {
        const ph = 'packHold' in entry ? entry.packHold : undefined
        if (!ph) return '(empty)'
        const show = (value: number | null | undefined, q: Quantity) => value == null ? '—' : formatValue(value, q, study)
        return [
          `Pack · ${show(ph.packPressure, 'pressure')} · ${show(ph.packTime, 'time')} · ${show(ph.packOnlyWeight, 'mass')}`,
          ...ph.pressureRows.map((r) => `${show(r.pressure, 'pressure')} · ${show(r.weight, 'mass')}`),
          ...ph.timeRows.map((r) => `${show(r.time, 'time')} · ${show(r.weight, 'mass')}`),
        ].join('\n')
      }
    }
  }
  if (c.field === 'confirmation') {
    const [respId] = c.seriesKey.split(':')
    const resp = study.responses.find((r) => r.id === respId)
    const q = resp?.kind === 'continuous' ? resp.quantity : 'none'
    const unit = unitLabel(q, study.units)
    return `${Number(toDisplay(c[side], q, study.units).toPrecision(6))}${unit ? ' ' + unit : ''}`
  }
  if (c.field === 'status') {
    const reason = side === 'mine'
      ? study.runs.find((r) => r.id === c.runId)?.abortReason
      : c.theirsAbortReason
    return reason?.trim() ? `${c[side]} — ${reason.trim()}` : c[side]
  }
  const v = c[side]
  if ((c.field !== 'result' && c.field !== 'shotValue') || typeof v !== 'number') return String(v) || '(empty)'
  const q = study.responses.find((r) => r.id === c.responseId)?.quantity ?? 'none'
  const unit = unitLabel(q, study.units)
  return `${Number(toDisplay(v, q, study.units).toPrecision(6))}${unit ? ' ' + unit : ''}`
}
