import { useRef, useState, type ReactNode } from 'react'
import { GUIDE_STUDIES } from '../guide/info'
import type { SectionId } from '../app/sections'
import { syncResults } from '../study/design'
import { FILE_EXTENSION } from '../study/file'
import type { Conflict, QualificationSettingKey } from '../study/merge'
import { checkPressSizing } from '../study/presets'
import { flowToDisplay, flowUnit } from '../study/qualification'
import { doeEnabled, type MachineLimit, type Study } from '../study/schema'
import { SETTINGS } from '../study/settings'
import { deltaToDisplay, toDisplay, unitLabel, type Quantity } from '../study/units'
import type { Workspace } from '../study/useWorkspace'
import { fmt } from './chartUtils'
import { useDialog } from './dialogContext'
import { formatValue } from './format'
import { MaterialCard } from './MaterialCard'
import { NumberField } from './NumberField'
import { studyTitle } from './settingsText'

const ACCEPT = `${FILE_EXTENSION},.json,application/json`

function FilePicker({ label, onFile, primary }: { label: string; onFile: (f: File) => void; primary?: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <button className={primary ? 'btn primary' : 'btn'} onClick={() => input.current?.click()}>
        {label}
      </button>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) onFile(f)
          e.target.value = ''
        }}
      />
    </>
  )
}

function Banner({ kind, children, onClose }: { kind: 'error' | 'info'; children: ReactNode; onClose: () => void }) {
  return (
    <div className={`banner ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <div>{children}</div>
      <button className="link" onClick={onClose} aria-label="Dismiss">
        ✕
      </button>
    </div>
  )
}

function StartScreen({ ws, go }: { ws: Workspace; go?: (id: SectionId) => void }) {
  const [name, setName] = useState('')
  const dialog = useDialog()
  return (
    <>
      <section className="card">
        <h2>Start a study</h2>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault()
            if (!name.trim()) return
            ws.create(name.trim())
            go?.('dashboard')
          }}
        >
          <label className="field grow">
            <span>Study name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Housing 4471 hold pressure window" />
          </label>
          <button className="btn primary" type="submit" disabled={!name.trim()}>
            New study
          </button>
        </form>
        <div className="row">
          <FilePicker label="Open study file…" onFile={async (file) => { if (await ws.openFile(file)) go?.('dashboard') }} />
          <button className="btn" type="button" onClick={() => { ws.openDemo(); go?.('dashboard') }}>
            Open the demo study
          </button>
        </div>
        <p className="muted small">The demo includes all {GUIDE_STUDIES.length} molding studies, a three-stage DOE and confirmation runs for a two-cavity housing.</p>
      </section>

      <section className="card">
        <h2>In this browser</h2>
        {!ws.persistent && <p className="muted">This browser isn't keeping working copies, so save your study to a file before closing the tab.</p>}
        {ws.recent.length === 0 ? (
          <p className="muted">No studies yet. Studies you create or open are kept here automatically.</p>
        ) : (
          <ul className="list">
            {ws.recent.map((s) => (
              <li key={s.id}>
                <button className="link" onClick={async () => { if (await ws.openRecent(s.id)) go?.('dashboard') }}>
                  {s.name}
                </button>
                <span className="muted">
                  {s.runs} runs · edited {new Date(s.updatedAt).toLocaleString()}
                </span>
                <button
                  className="link danger"
                  onClick={async () => {
                    const ok = await dialog.confirm({
                      title: 'Remove study from browser',
                      message: `Remove "${s.name}" from this browser? Saved study files are not affected.`,
                      confirmLabel: 'Remove',
                      danger: true,
                    })
                    if (ok) ws.removeRecent(s.id)
                  }}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  )
}

const MACHINE_FIELDS: { key: MachineLimit; label: string; quantity: Quantity }[] = [
  { key: 'maxInjectionPressure', label: 'Max injection pressure', quantity: 'pressure' },
  { key: 'maxInjectionSpeed', label: 'Max injection speed', quantity: 'speed' },
  { key: 'maxShotVolume', label: 'Max shot volume', quantity: 'volume' },
  { key: 'clampForce', label: 'Clamp force', quantity: 'force' },
  { key: 'maxScrewRpm', label: 'Max screw speed', quantity: 'rotation' },
]

function conflictLabel(c: Conflict, study: Study): string {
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
    const response = study.responses.find((r) => r.id === c.responseId)?.name ?? c.responseId
    const cavity = study.cavities > 1 ? `, cavity ${c.cavity + 1}` : ''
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

function guideRowPreview(studyKey: string, rows: unknown[], study: Study): string {
  const nonEmpty = rows.filter((r) => {
    if (Array.isArray(r)) return r.some((v) => v !== null && v !== undefined)
    if (typeof r !== 'object' || r === null) return false
    if ('weight' in r) return r.weight !== null
    if ('value' in r) return r.value !== null
    if ('pressure' in r) return r.pressure !== null
    if ('temp' in r) return r.temp !== null || (r as { hold?: unknown }).hold !== null
    if ('backPressure' in r) return r.backPressure !== null || (Array.isArray((r as { times?: unknown }).times) && ((r as { times?: unknown[] }).times ?? []).some((v) => v !== null))
    return false
  })
  const count = `${nonEmpty.length} row${nonEmpty.length === 1 ? '' : 's'}`
  const first = nonEmpty[0]
  if (!first) return count
  if (studyKey === 'viscosity' && typeof first === 'object' && first !== null) {
    const r = first as { speed: number | null; fillTime: number | null; pressure: number | null }
    const bits = [
      r.speed !== null ? formatValue(r.speed, 'speed', study) : null,
      r.fillTime !== null ? `${r.fillTime} s` : null,
      r.pressure !== null ? formatValue(r.pressure, 'pressure', study) : null,
    ].filter(Boolean)
    return bits.length ? `${count} (${bits.join(', ')}…)` : count
  }
  if (studyKey === 'gateSeal' && typeof first === 'object' && first !== null) {
    const r = first as { time: number | null; weight: number | null }
    return `${count} (${r.time ?? '?'} s: ${r.weight !== null ? formatValue(r.weight, 'mass', study) : '?'}…)`
  }
  if (studyKey === 'cooling' && typeof first === 'object' && first !== null) {
    const r = first as { time: number | null; value: number | null }
    return `${count} (${r.time ?? '?'} s: ${r.value ?? '?'}…)`
  }
  if (studyKey === 'pressureDrop' && typeof first === 'object' && first !== null) {
    const r = first as { segment: string; pressure: number | null }
    return `${count} (${r.segment || 'Segment'}: ${r.pressure !== null ? formatValue(r.pressure, 'pressure', study) : '?'}…)`
  }
  if (studyKey === 'window' && typeof first === 'object' && first !== null) {
    const r = first as { temp: number | null; hold: number | null; outcome: string }
    return `${count} (${r.temp !== null ? formatValue(r.temp, 'temperature', study) : '?'}, ${r.hold !== null ? formatValue(r.hold, 'pressure', study) : '?'}: ${r.outcome}…)`
  }
  if (studyKey === 'screwRecovery' && typeof first === 'object' && first !== null) {
    const r = first as { backPressure: number | null }
    return `${count} (${r.backPressure !== null ? formatValue(r.backPressure, 'pressure', study) : '?'}…)`
  }
  return count
}

function guideSeriesPreview(rows: unknown[]): string {
  const nonEmpty = rows.filter((r) => {
    if (typeof r !== 'object' || r === null) return false
    const sr = r as { fill?: unknown; weights?: unknown }
    return (typeof sr.fill === 'number' && Number.isFinite(sr.fill)) || (Array.isArray(sr.weights) && sr.weights.some((v) => v !== null && v !== undefined))
  })
  const count = `${nonEmpty.length} row${nonEmpty.length === 1 ? '' : 's'}`
  const first = nonEmpty[0] as { fill?: number | null } | undefined
  if (!first) return count
  return first.fill !== null && first.fill !== undefined ? `${count} (${first.fill}% fill…)` : count
}

const QUALIFICATION_SETTING_LABEL: Record<QualificationSettingKey, string> = {
  waterDiagram: 'water-line diagram',
  tempSetpoint: 'mold temperature target',
  tempSpread: 'allowed temperature spread',
  signOff: 'sign-off',
}

function conflictValue(c: Conflict, side: 'mine' | 'theirs', study: Study): string {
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
        return txt.length > 60 ? `${txt.slice(0, 57)}…` : txt || '(empty)'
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
        return guideRowPreview(c.studyKey, 'rows' in entry && Array.isArray(entry.rows) ? entry.rows : [], study)
      case 'series':
        return guideSeriesPreview('series' in entry && Array.isArray(entry.series) ? entry.series : [])
      case 'packHold': {
        const ph = 'packHold' in entry ? (entry.packHold as { packTime?: number | null; pressureRows?: unknown[]; timeRows?: unknown[] } | undefined) : undefined
        if (!ph) return '(empty)'
        const n = (ph.pressureRows ?? []).length + (ph.timeRows ?? []).length
        return `${ph.packTime !== null && ph.packTime !== undefined ? `pack ${ph.packTime} s, ` : ''}${n} row${n === 1 ? '' : 's'}`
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
  const v = c[side]
  if ((c.field !== 'result' && c.field !== 'shotValue') || typeof v !== 'number') return String(v) || '(empty)'
  const q = study.responses.find((r) => r.id === c.responseId)?.quantity ?? 'none'
  const unit = unitLabel(q, study.units)
  return `${Number(toDisplay(v, q, study.units).toPrecision(6))}${unit ? ' ' + unit : ''}`
}

export function PressSizingChecks({ study }: { study: Study }) {
  const sizing = checkPressSizing(study)
  if (!sizing.shot && !sizing.residence && !sizing.clamp && !sizing.needsRatio) return null
  const from = sizing.clamp
    ? `${sizing.clamp.pressureSource} ${sizing.clamp.displayedPressure !== undefined ? `${formatValue(sizing.clamp.displayedPressure, 'pressure', study)} hydraulic, ${formatValue(sizing.clamp.pressure, 'pressure', study)} plastic` : formatValue(sizing.clamp.pressure, 'pressure', study)}`
    : ''
  const shotWarn = sizing.shot && sizing.shot.verdict !== 'ok'
  const residenceWarn = sizing.residence && sizing.residence.verdict === 'over'
  const clampWarn = sizing.clamp && sizing.clamp.verdict !== 'ok'
  return (
    <div className="banner info" role="status">
      <div>
        {sizing.shot && (
          <p className={shotWarn ? 'warn' : undefined}>
            {sizing.shot.verdict === 'over'
              ? `Shot volume (${formatValue(sizing.shot.shotVolume, 'volume', study)}) exceeds the press max shot volume of ${formatValue(sizing.shot.maxShotVolume, 'volume', study)} (${(sizing.shot.usage * 100).toFixed(0)}%).`
              : sizing.shot.verdict === 'high'
                ? `Shot volume uses ${(sizing.shot.usage * 100).toFixed(0)}% of barrel capacity (above the typical 20–80% window; watch cushion and shot-to-shot consistency).`
                : sizing.shot.verdict === 'low'
                  ? `Shot volume uses ${(sizing.shot.usage * 100).toFixed(0)}% of barrel capacity (below the typical 20–80% window; watch residence time and degradation).`
                  : `Shot volume uses ${(sizing.shot.usage * 100).toFixed(0)}% of barrel capacity (within the typical 20–80% window).`}
          </p>
        )}
        {sizing.residence && (
          <p className={residenceWarn ? 'warn' : undefined}>
            {sizing.residence.verdict === 'over'
              ? `Estimated melt residence time ${sizing.residence.minutes.toFixed(1)} min (${sizing.residence.shotsInBarrel.toFixed(1)} shots in barrel × ${formatValue(sizing.residence.cycleTime, 'time', study)} cycle) exceeds the material max of ${sizing.residence.maxMinutes} min. Use a smaller barrel or press, or shorten the cycle.`
              : sizing.residence.maxMinutes !== undefined
                ? `Estimated melt residence time ${sizing.residence.minutes.toFixed(1)} min (${sizing.residence.shotsInBarrel.toFixed(1)} shots in barrel × ${formatValue(sizing.residence.cycleTime, 'time', study)} cycle; within the material max of ${sizing.residence.maxMinutes} min).`
                : `Estimated melt residence time ${sizing.residence.minutes.toFixed(1)} min (${sizing.residence.shotsInBarrel.toFixed(1)} shots in barrel × ${formatValue(sizing.residence.cycleTime, 'time', study)} cycle).`}
          </p>
        )}
        {sizing.clamp && (
          <p className={clampWarn ? 'warn' : undefined}>
            {sizing.clamp.verdict === 'over'
              ? `Estimated clamp force ${formatValue(sizing.clamp.requiredForce, 'force', study)} (from ${from}) exceeds the press ${formatValue(sizing.clamp.clampForce, 'force', study)} (${(sizing.clamp.usage * 100).toFixed(0)}%).`
              : sizing.clamp.verdict === 'tight'
                ? `Estimated clamp force ${formatValue(sizing.clamp.requiredForce, 'force', study)} uses ${(sizing.clamp.usage * 100).toFixed(0)}% of the press ${formatValue(sizing.clamp.clampForce, 'force', study)} (from ${from}); little margin against flash.`
                : `Estimated clamp force ${formatValue(sizing.clamp.requiredForce, 'force', study)} uses ${(sizing.clamp.usage * 100).toFixed(0)}% of the press ${formatValue(sizing.clamp.clampForce, 'force', study)} (from ${from}).`}
          </p>
        )}
        {sizing.needsRatio && <p className="warn">The press shows hydraulic pressure but has no intensification ratio, so clamp force can't be estimated. Enter the ratio above.</p>}
      </div>
    </div>
  )
}

function StudyEditor({ ws, study, go }: { ws: Workspace; study: Study; go?: (id: SectionId) => void }) {
  const set = (patch: Partial<Study>) => ws.update((s) => ({ ...s, ...patch }))
  const machine = study.machine

  return (
    <>
      <section className="card">
        <div className="row spread">
          <h2>Study</h2>
          <div className="row">
            <button className="btn primary" onClick={ws.saveFile}>
              Save study file
            </button>
            <FilePicker label="Merge results from file…" onFile={ws.mergeFile} />
            <button className="btn" onClick={ws.close}>
              Close
            </button>
          </div>
        </div>
        <label className="field">
          <span>Name</span>
          <input value={study.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="field">
          <span>Goal</span>
          <textarea
            rows={2}
            value={study.goal}
            onChange={(e) => set({ goal: e.target.value })}
            placeholder="What decision will this study support? e.g. find a hold pressure and time that hold the 12.40 mm bore without flash."
          />
        </label>
        <div className="grid">
          <NumberField
            label="Cavities in the mold"
            value={study.cavities}
            quantity="none"
            units="metric"
            min={1}
            integer
            onChange={(v) => v !== undefined && v >= 1 && Number.isInteger(v) && ws.update((s) => syncResults({ ...s, cavities: v }))}
          />
          <fieldset className="field">
            <legend>Units</legend>
            <div className="segmented">
              {(['metric', 'imperial'] as const).map((u) => (
                <button key={u} className={study.units === u ? 'active' : ''} aria-pressed={study.units === u} onClick={() => set({ units: u })}>
                  {u === 'metric' ? 'Metric' : 'Imperial'}
                </button>
              ))}
            </div>
          </fieldset>
          <NumberField
            label="Shot volume (parts + runner)"
            value={study.shotVolume}
            quantity="volume"
            units={study.units}
            min={0}
            onChange={(v) => set({ shotVolume: v !== undefined && v > 0 ? v : undefined })}
          />
          <NumberField
            label={study.guide?.gateSeal?.gate === 'hot' ? 'Hot runner volume (hot runner gate)' : 'Hot runner volume (optional)'}
            value={study.hotRunnerVolume}
            quantity="volume"
            units={study.units}
            min={0}
            onChange={(v) => set({ hotRunnerVolume: v !== undefined && v > 0 ? v : undefined })}
          />
          <NumberField
            label="Projected area (cavities + runner)"
            value={study.projectedArea}
            quantity="area"
            units={study.units}
            min={0}
            onChange={(v) => set({ projectedArea: v !== undefined && v > 0 ? v : undefined })}
          />
          <NumberField
            label="Cycle time"
            value={study.cycleTime}
            quantity="time"
            units={study.units}
            min={0}
            onChange={(v) => set({ cycleTime: v !== undefined && v > 0 ? v : undefined })}
          />
        </div>
        <p className="muted small">
          Pressures show in psi, clamp force in US tons and temperatures in °F either way, as the presses show them. Metric shows part weights and
          dimensions, speeds and volumes in g, mm, mm/s and cm³; imperial in oz, in, in/s and in³. Switching only changes how values are shown.
        </p>
      </section>

      <section className="card">
        <h2>DOE stage</h2>
        <label className="check">
          <input type="checkbox" checked={doeEnabled(study)} onChange={(e) => set({ doe: e.target.checked })} />
          Add a designed experiment (DOE) after the molding studies
        </label>
        <p className="muted small">
          This adds Design, Run and Analyze to the workflow and includes DOE results in the report. Switching it off hides them without deleting any runs or analysis.
        </p>
      </section>

      <section className="card">
        <div className="row spread">
          <h2 id="setup-press" tabIndex={-1}>Press</h2>
          {machine ? (
            <button className="link danger" onClick={() => set({ machine: null })}>
              Remove press
            </button>
          ) : (
            <button className="btn" onClick={() => set({ machine: { name: '' } })}>
              Add press limits
            </button>
          )}
        </div>
        {machine ? (
          <>
            <label className="field">
              <span>Press name</span>
              <input value={machine.name} onChange={(e) => set({ machine: { ...machine, name: e.target.value } })} placeholder="e.g. Press 7 (Engel 200 t)" />
            </label>
            <div className="grid">
              <label className="field">
                <span>Pressure readout</span>
                <select
                  value={machine.pressureDisplay ?? 'plastic'}
                  onChange={(e) => set({ machine: { ...machine, pressureDisplay: e.target.value === 'hydraulic' ? 'hydraulic' : undefined } })}
                >
                  <option value="plastic">Plastic (melt) pressure</option>
                  <option value="hydraulic">Hydraulic pressure</option>
                </select>
              </label>
              {machine.pressureDisplay === 'hydraulic' && (
                <NumberField
                  label="Intensification ratio"
                  value={machine.intensificationRatio}
                  quantity="none"
                  units={study.units}
                  min={1}
                  onChange={(v) => set({ machine: { ...machine, intensificationRatio: v !== undefined && v > 0 ? v : undefined } })}
                />
              )}
              {MACHINE_FIELDS.map((f) => (
                <NumberField
                  key={f.key}
                  label={f.label}
                  value={machine[f.key]}
                  quantity={f.quantity}
                  units={study.units}
                  min={0}
                  onChange={(v) => set({ machine: { ...machine, [f.key]: v !== undefined && v > 0 ? v : undefined } })}
                />
              ))}
              <NumberField
                label="Screw diameter"
                value={machine.screwDiameter}
                quantity="length"
                units={study.units}
                min={0}
                onChange={(v) => set({ machine: { ...machine, screwDiameter: v !== undefined && v > 0 ? v : undefined } })}
              />
            </div>
            <p className="muted small">
              Enter every pressure in this study as the press shows it, including the max injection pressure.{' '}
              {machine.pressureDisplay === 'hydraulic'
                ? `On this press, hydraulic readings are multiplied by the intensification ratio (plastic ÷ hydraulic, often about 10; it's on the press or screw data plate) to get plastic pressure for the clamp force estimate and the viscosity and pressure drop studies.${machine.intensificationRatio === undefined ? ' Enter the ratio to turn those checks on.' : ''}`
                : 'If the press shows hydraulic pressure instead, change the readout so the app converts it.'}{' '}
              Leave a limit blank to skip it. The design builder warns when a run asks for more than the press can do.
            </p>
            <PressSizingChecks study={study} />
          </>
        ) : (
          <p className="muted">No press set. Add one so designs are checked against its limits.</p>
        )}
      </section>

      <MaterialCard ws={ws} study={study} />

      {ws.mergeReport && (
        <section className="card">
          <div className="row spread">
            <h2>Merged {ws.mergeReport.fileName}</h2>
            {ws.mergeReport.conflicts.length === 0 && (
              <button className="link" onClick={ws.dismissMergeReport}>
                Done
              </button>
            )}
          </div>
          <p>
            {ws.mergeReport.filled} value{ws.mergeReport.filled === 1 ? '' : 's'} copied in.{' '}
            {ws.mergeReport.conflicts.length > 0
              ? `${ws.mergeReport.conflicts.length} differ between the two copies. Pick which to keep:`
              : 'Nothing conflicted.'}
          </p>
          {ws.mergeReport.conflicts.length > 0 && (
            <ul className="list">
              {ws.mergeReport.conflicts.map((c, i) => (
                <li key={i}>
                  <span className="grow">{conflictLabel(c, study)}</span>
                  <button className="btn" onClick={() => ws.resolve(c, 'mine')}>
                    Keep mine: {conflictValue(c, 'mine', study)}
                  </button>
                  <button className="btn" onClick={() => ws.resolve(c, 'theirs')}>
                    Use file: {conflictValue(c, 'theirs', study)}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {go && (
        <div className="row">
          <button className="btn primary" onClick={() => go('guide')}>
            Next: Molding studies →
          </button>
        </div>
      )}
    </>
  )
}

export function StudyPanel({ ws, go }: { ws: Workspace; go?: (id: SectionId) => void }) {
  return (
    <>
      {ws.error && (
        <Banner kind="error" onClose={ws.dismissError}>
          {ws.error}
        </Banner>
      )}
      {ws.study ? <StudyEditor ws={ws} study={ws.study} go={go} /> : <StartScreen ws={ws} go={go} />}
    </>
  )
}
