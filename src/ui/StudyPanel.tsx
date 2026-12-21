import { useState, type ReactNode } from 'react'
import { GUIDE_STUDIES } from '../guide/info'
import type { SectionId } from '../app/sections'
import { syncResults } from '../study/design'
import {
  cloneMachineProfile,
  hasMachineData,
  hasMaterialData,
  hasRecordedData,
  normalizedName,
  pressureReadoutText,
  pressureSetupChanged,
} from '../study/library'
import { FilePicker } from './FilePicker'
import { HandoffPanel } from './HandoffPanel'
import { checkPressSizing } from '../study/presets'
import { doeEnabled, type MachineProfile, type Material, type Study } from '../study/schema'
import type { Workspace } from '../study/useWorkspace'
import { useDialog } from './dialogContext'
import { formatValue } from './format'
import { LibraryModal, type LibraryTab } from './LibraryModal'
import { MachineFields } from './MachineFields'
import { MaterialCard } from './MaterialCard'
import { NumberField } from './NumberField'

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

function StartScreen({ ws, go, openLibrary }: { ws: Workspace; go?: (id: SectionId) => void; openLibrary: (tab: LibraryTab) => void }) {
  const [name, setName] = useState('')
  const dialog = useDialog()
  const pressCount = ws.library.machines.length
  const matCount = ws.library.materials.length
  const libraryLabel =
    pressCount + matCount > 0
      ? `Press & material library (${pressCount} ${pressCount === 1 ? 'press' : 'presses'}, ${matCount} ${matCount === 1 ? 'material' : 'materials'})`
      : 'Press & material library'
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
            go?.('study')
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
          <button className="btn" type="button" onClick={() => openLibrary('machines')}>
            {libraryLabel}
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
                      message: `Remove "${s.name}" and its revision history from this browser? Saved study files are not affected.`,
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

function StudyEditor({
  ws,
  study,
  go,
  openLibrary,
}: {
  ws: Workspace
  study: Study
  go?: (id: SectionId) => void
  openLibrary: (tab: LibraryTab) => void
}) {
  const dialog = useDialog()
  const [pressStatus, setPressStatus] = useState<string | null>(null)
  const set = (patch: Partial<Study>) => ws.update((s) => ({ ...s, ...patch }))
  const machine = study.machine

  const setMachine = (next: MachineProfile | null) => {
    setPressStatus(null)
    set({ machine: next })
  }

  const savePressToLibrary = async () => {
    if (!machine) return
    let name = machine.name.trim()
    if (!name) {
      const entered = await dialog.prompt({
        title: 'Save press to library',
        label: 'Press name',
        placeholder: 'e.g. Press 7 (Engel 200 t)',
        confirmLabel: 'Save',
      })
      if (!entered?.trim()) return
      name = entered.trim()
    }
    const existing = ws.library.machines.find((x) => normalizedName(x.profile.name) === normalizedName(name))
    if (existing) {
      const replace = await dialog.confirm({
        title: 'Replace saved press',
        message: `A press named "${existing.profile.name}" is already in your library. Replace it with these values?`,
        confirmLabel: 'Replace',
      })
      if (!replace) return
      await ws.library.saveMachine({ ...cloneMachineProfile(machine), name }, existing.id)
      setPressStatus(`Updated "${name}" in library.`)
    } else {
      await ws.library.saveMachine({ ...cloneMachineProfile(machine), name })
      setPressStatus(`Saved "${name}" to library.`)
    }
    if (name !== machine.name) ws.update((s) => (s.machine ? { ...s, machine: { ...s.machine, name } } : s))
  }

  const changeMachine = async (next: MachineProfile) => {
    const readoutToggled = (machine?.pressureDisplay ?? 'plastic') !== (next.pressureDisplay ?? 'plastic')
    if (readoutToggled && hasRecordedData(study) && pressureSetupChanged(machine, next)) {
      const ok = await dialog.confirm({
        title: 'Press pressure setup differs',
        message:
          `Pressures already entered in this study were read as ${pressureReadoutText(machine)}. ` +
          `Changing to ${pressureReadoutText(next)} will not convert those pressures, so they will be read with the new setup. Continue?`,
        confirmLabel: 'Change setup',
        danger: true,
      })
      if (!ok) return
    }
    setMachine(next)
  }

  return (
    <>
      <section className="card">
        <div className="row spread">
          <h2>Study</h2>
          <div className="row">
            {!study.handoff && <button className="btn primary" onClick={ws.saveFile}>Save study file</button>}
            <button className="btn" onClick={ws.close}>
              Close
            </button>
          </div>
        </div>
        <HandoffPanel key={study.id} ws={ws} study={study} />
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
            label="Full shot weight (parts + runner)"
            value={study.planning?.shotGrams}
            quantity="mass"
            units={study.units}
            min={0}
            onChange={(v) =>
              ws.update((s) => ({
                ...s,
                planning: { ...s.planning, shotGrams: v !== undefined && v > 0 ? v : undefined },
              }))
            }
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
          <div className="row">
            <button type="button" className="link" onClick={() => openLibrary('machines')}>
              {ws.library.machines.length > 0 ? `Library (${ws.library.machines.length})` : 'Library'}
            </button>
            {machine && (
              <button type="button" className="btn" onClick={() => void savePressToLibrary()}>
                Save to library
              </button>
            )}
            {machine ? (
              <button className="link danger" onClick={() => setMachine(null)}>
                Remove press
              </button>
            ) : (
              <button className="btn" onClick={() => setMachine({ name: '' })}>
                Add press limits
              </button>
            )}
          </div>
        </div>
        {pressStatus && <p className="library-status" role="status">{pressStatus}</p>}
        {machine ? (
          <>
            <MachineFields machine={machine} units={study.units} onChange={(next) => void changeMachine(next)} />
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
          <p className="muted">No press set. Add one or load one from your library so designs are checked against its limits.</p>
        )}
      </section>

      <MaterialCard ws={ws} study={study} onOpenLibrary={() => openLibrary('materials')} />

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
  const [libraryTab, setLibraryTab] = useState<LibraryTab | null>(null)
  const dialog = useDialog()
  const study = ws.study

  const applyMachine = async (profile: MachineProfile): Promise<boolean> => {
    if (!study) return false
    const readoutChanges = hasRecordedData(study) && pressureSetupChanged(study.machine, profile)
    if (hasMachineData(study.machine) || readoutChanges) {
      const replace = hasMachineData(study.machine)
        ? `Replace "${study.machine?.name || 'current press'}" with "${profile.name}"?`
        : `Use "${profile.name}" for this study?`
      const warning = readoutChanges
        ? ` Pressures already entered in this study were read as ${pressureReadoutText(study.machine)}. "${profile.name}" shows ${pressureReadoutText(profile)}. ` +
          'Those pressures are not converted, so they will be read with the new setup. Only continue if they were read from this press.'
        : ''
      const ok = await dialog.confirm({
        title: readoutChanges ? 'Press pressure setup differs' : 'Replace study press',
        message: replace + warning,
        confirmLabel: hasMachineData(study.machine) ? 'Replace' : 'Use press',
        danger: readoutChanges,
      })
      if (!ok) return false
    }
    ws.update((s) => ({ ...s, machine: profile }))
    return true
  }

  const applyMaterial = async (material: Material): Promise<boolean> => {
    if (!study) return false
    if (hasMaterialData(study.material)) {
      const ok = await dialog.confirm({
        title: 'Replace study material',
        message: `Replace "${study.material?.name || 'current material'}" with "${material.name}"?`,
        confirmLabel: 'Replace',
      })
      if (!ok) return false
    }
    ws.update((s) => ({ ...s, material }))
    return true
  }

  return (
    <>
      {ws.error && (
        <Banner kind="error" onClose={ws.dismissError}>
          {ws.error}
        </Banner>
      )}
      {study ? (
        <StudyEditor ws={ws} study={study} go={go} openLibrary={setLibraryTab} />
      ) : (
        <StartScreen ws={ws} go={go} openLibrary={setLibraryTab} />
      )}
      {libraryTab && (
        <LibraryModal
          library={ws.library}
          initialTab={libraryTab}
          defaultUnits={study?.units ?? 'metric'}
          onClose={() => setLibraryTab(null)}
          onApplyMachine={study ? applyMachine : undefined}
          onApplyMaterial={study ? applyMaterial : undefined}
        />
      )}
    </>
  )
}
