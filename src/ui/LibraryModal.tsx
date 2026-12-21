import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  cloneMachineProfile,
  cloneMaterial,
  machineSubtitle,
  materialSubtitle,
  type LibraryMergeSummary,
  type SavedMachine,
  type SavedMaterial,
} from '../study/library'
import type { MachineProfile, Material, Study } from '../study/schema'
import type { LibraryState } from '../study/useLibrary'
import { useDialog } from './dialogContext'
import { FilePicker } from './FilePicker'
import { MachineFields } from './MachineFields'
import { MaterialFields } from './MaterialFields'
import './library.css'

export type LibraryTab = 'machines' | 'materials'

type Editing =
  | { kind: 'machine'; id?: string; draft: MachineProfile }
  | { kind: 'material'; id?: string; draft: Material }
  | null

function mergeSummaryText(s: LibraryMergeSummary): string {
  const parts = [`${s.added} added`, `${s.updated} updated`, `${s.unchanged} unchanged`]
  const base = `Library imported: ${parts.join(', ')}.`
  if (s.nameMatches > 0) {
    return `${base} ${s.nameMatches} ${s.nameMatches === 1 ? 'name matched an existing entry; both were kept.' : 'names matched existing entries; both were kept.'}`
  }
  return base
}

export function LibraryModal({
  library,
  initialTab = 'machines',
  defaultUnits = 'metric',
  onClose,
  onApplyMachine,
  onApplyMaterial,
}: {
  library: LibraryState
  initialTab?: LibraryTab
  defaultUnits?: Study['units']
  onClose: () => void
  onApplyMachine?: (profile: MachineProfile) => Promise<boolean> | boolean
  onApplyMaterial?: (material: Material) => Promise<boolean> | boolean
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const dialog = useDialog()
  const [tab, setTab] = useState<LibraryTab>(initialTab)
  const [units, setUnits] = useState<Study['units']>(defaultUnits)
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<Editing>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    const el = dialogRef.current
    if (el && !el.open) el.showModal()
  }, [])

  const q = search.trim().toLowerCase()
  const filteredMachines = useMemo(
    () =>
      !q
        ? library.machines
        : library.machines.filter((m) => m.profile.name.toLowerCase().includes(q)),
    [library.machines, q],
  )
  const filteredMaterials = useMemo(
    () =>
      !q
        ? library.materials
        : library.materials.filter(
            (m) =>
              m.material.name.toLowerCase().includes(q) ||
              (m.material.supplier ?? '').toLowerCase().includes(q) ||
              (m.material.notes ?? '').toLowerCase().includes(q),
          ),
    [library.materials, q],
  )

  const listCount = tab === 'machines' ? library.machines.length : library.materials.length

  const startNew = () => {
    setFormError(null)
    setNotice(null)
    setEditing(
      tab === 'machines'
        ? { kind: 'machine', draft: { name: '' } }
        : { kind: 'material', draft: { name: '' } },
    )
  }

  const startEditMachine = (entry: SavedMachine) => {
    setFormError(null)
    setNotice(null)
    setEditing({ kind: 'machine', id: entry.id, draft: cloneMachineProfile(entry.profile) })
  }

  const startEditMaterial = (entry: SavedMaterial) => {
    setFormError(null)
    setNotice(null)
    setEditing({ kind: 'material', id: entry.id, draft: cloneMaterial(entry.material) })
  }

  const handleSave = async () => {
    if (!editing) return
    const trimmed = editing.draft.name.trim()
    if (!trimmed) {
      setFormError(editing.kind === 'machine' ? 'Enter a press name.' : 'Enter a resin and grade name.')
      return
    }
    try {
      if (editing.kind === 'machine') {
        await library.saveMachine({ ...editing.draft, name: trimmed }, editing.id)
        setNotice(editing.id ? `Updated "${trimmed}".` : `Saved "${trimmed}".`)
      } else {
        await library.saveMaterial({ ...editing.draft, name: trimmed }, editing.id)
        setNotice(editing.id ? `Updated "${trimmed}".` : `Saved "${trimmed}".`)
      }
      setEditing(null)
      setFormError(null)
    } catch (e) {
      setFormError(String(e instanceof Error ? e.message : e))
    }
  }

  const handleDeleteMachine = async (entry: SavedMachine) => {
    const ok = await dialog.confirm({
      title: 'Delete saved press',
      message: `Remove "${entry.profile.name}" from this browser's library? Existing studies that used it are not affected.`,
      confirmLabel: 'Delete',
      danger: true,
    })
    if (ok) {
      await library.removeMachine(entry.id)
      setNotice(`Removed "${entry.profile.name}".`)
    }
  }

  const handleDeleteMaterial = async (entry: SavedMaterial) => {
    const ok = await dialog.confirm({
      title: 'Delete saved material',
      message: `Remove "${entry.material.name}" from this browser's library? Existing studies that used it are not affected.`,
      confirmLabel: 'Delete',
      danger: true,
    })
    if (ok) {
      await library.removeMaterial(entry.id)
      setNotice(`Removed "${entry.material.name}".`)
    }
  }

  const handleImport = async (file: File) => {
    const summary = await library.importPack(file)
    if (summary) setNotice(mergeSummaryText(summary))
  }

  const handleRestoreDefaults = async () => {
    const result = await library.restoreDefaultMaterials(({ missing, modified }) => {
      const parts = [
        missing > 0 ? `restore ${missing} missing` : '',
        `reset ${modified} edited`,
      ].filter(Boolean)
      return dialog.confirm({
        title: 'Restore default materials',
        message: `This will ${parts.join(' and ')} default material${missing + modified === 1 ? '' : 's'} to the generic default values. Your custom materials will not be affected.`,
        confirmLabel: 'Restore defaults',
      })
    })
    if (!result) return
    if (result.restored === 0 && result.reset === 0) {
      setNotice('All 26 default materials are already up to date.')
    } else {
      const parts = [
        result.restored > 0 ? `${result.restored} restored` : '',
        result.reset > 0 ? `${result.reset} reset` : '',
      ].filter(Boolean)
      setNotice(`Default materials updated: ${parts.join(', ')}.`)
    }
  }

  return (
    <dialog ref={dialogRef} className="modal library-modal" aria-labelledby={titleId} onClose={onClose}>
      <div className="row spread">
        <h2 id={titleId}>Press &amp; material library</h2>
        <div className="segmented" aria-label="Display units">
          {(['metric', 'imperial'] as const).map((u) => (
            <button
              key={u}
              type="button"
              className={units === u ? 'active' : ''}
              aria-pressed={units === u}
              onClick={() => setUnits(u)}
            >
              {u === 'metric' ? 'Metric' : 'Imperial'}
            </button>
          ))}
        </div>
      </div>

      {!library.persistent && (
        <p className="library-note">
          This browser is not keeping local storage, so export your library JSON before closing the tab.
        </p>
      )}

      {library.error && (
        <div className="banner error" role="alert">
          <div>{library.error}</div>
          <button type="button" className="link" onClick={library.dismissError} aria-label="Dismiss">
            ✕
          </button>
        </div>
      )}

      {notice && (
        <div className="banner info" role="status">
          <div>{notice}</div>
          <button type="button" className="link" onClick={() => setNotice(null)} aria-label="Dismiss">
            ✕
          </button>
        </div>
      )}

      {editing ? (
        <>
          <h3>
            {editing.id ? 'Edit' : 'New'} {editing.kind === 'machine' ? 'press' : 'material'}
          </h3>
          {formError && (
            <div className="banner error" role="alert">
              <div>{formError}</div>
            </div>
          )}
          <div className="library-editor">
            {editing.kind === 'machine' ? (
              <MachineFields
                machine={editing.draft}
                units={units}
                nameRequired
                onChange={(draft) => setEditing({ ...editing, draft })}
              />
            ) : (
              <MaterialFields
                material={editing.draft}
                units={units}
                nameRequired
                onChange={(draft) => setEditing({ ...editing, draft })}
              />
            )}
          </div>
          <div className="library-footer">
            <span className="library-note">Saved in this browser. Existing studies keep their own copy.</span>
            <div className="row">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setEditing(null)
                  setFormError(null)
                }}
              >
                Cancel
              </button>
              <button type="button" className="btn primary" onClick={() => void handleSave()}>
                {editing.id ? 'Save changes' : 'Add to library'}
              </button>
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="library-toolbar">
            <div className="segmented" role="tablist" aria-label="Library category">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'machines'}
                className={tab === 'machines' ? 'active' : ''}
                onClick={() => {
                  setTab('machines')
                  setSearch('')
                  setNotice(null)
                }}
              >
                Presses ({library.machines.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'materials'}
                className={tab === 'materials' ? 'active' : ''}
                onClick={() => {
                  setTab('materials')
                  setSearch('')
                  setNotice(null)
                }}
              >
                Materials ({library.materials.length})
              </button>
            </div>
            <button type="button" className="btn primary" onClick={startNew}>
              {tab === 'machines' ? '+ New press' : '+ New material'}
            </button>
          </div>

          {listCount > 4 && (
            <label className="field library-search">
              <span className="sr-only">Filter library</span>
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={tab === 'machines' ? 'Filter presses…' : 'Filter materials…'}
              />
            </label>
          )}

          {tab === 'machines' ? (
            filteredMachines.length === 0 ? (
              <p className="muted">
                {library.machines.length === 0
                  ? 'No saved presses yet. Add one here, save a press from Study setup, or import a library JSON file.'
                  : 'No presses match your filter.'}
              </p>
            ) : (
              <ul className="library-list">
                {filteredMachines.map((entry) => (
                  <li key={entry.id}>
                    <div className="library-item-info">
                      <strong>{entry.profile.name}</strong>
                      <span className="muted small">{machineSubtitle(entry.profile, units)}</span>
                    </div>
                    <div className="library-item-actions">
                      {onApplyMachine && (
                        <button
                          type="button"
                          className="btn primary"
                          onClick={async () => {
                            const applied = await onApplyMachine(cloneMachineProfile(entry.profile))
                            if (applied) dialogRef.current?.close()
                          }}
                        >
                          Use
                        </button>
                      )}
                      <button type="button" className="btn" onClick={() => startEditMachine(entry)}>
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => void library.duplicateMachine(entry)}
                      >
                        Duplicate
                      </button>
                      <button
                        type="button"
                        className="link danger"
                        onClick={() => void handleDeleteMachine(entry)}
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )
          ) : filteredMaterials.length === 0 ? (
            <p className="muted">
              {library.materials.length === 0
                ? 'No saved materials yet. Add one here, save a resin datasheet from Study setup, import a library JSON file, or click Restore defaults.'
                : 'No materials match your filter.'}
            </p>
          ) : (
            <ul className="library-list">
              {filteredMaterials.map((entry) => (
                <li key={entry.id}>
                  <div className="library-item-info">
                    <strong>{entry.material.name}</strong>
                    <span className="muted small">{materialSubtitle(entry.material, units)}</span>
                  </div>
                  <div className="library-item-actions">
                    {onApplyMaterial && (
                      <button
                        type="button"
                        className="btn primary"
                        onClick={async () => {
                          const applied = await onApplyMaterial(cloneMaterial(entry.material))
                          if (applied) dialogRef.current?.close()
                        }}
                      >
                        Use
                      </button>
                    )}
                    <button type="button" className="btn" onClick={() => startEditMaterial(entry)}>
                      Edit
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => void library.duplicateMaterial(entry)}
                    >
                      Duplicate
                    </button>
                    <button
                      type="button"
                      className="link danger"
                      onClick={() => void handleDeleteMaterial(entry)}
                    >
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <div className="library-footer">
            <div className="row">
              <FilePicker label="Import JSON…" onFile={(file) => void handleImport(file)} />
              <button
                type="button"
                className="btn"
                disabled={library.machines.length === 0 && library.materials.length === 0}
                onClick={library.exportPack}
              >
                Export JSON
              </button>
              {tab === 'materials' && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => void handleRestoreDefaults()}
                >
                  Restore defaults
                </button>
              )}
            </div>
            <button type="button" className="btn" onClick={() => dialogRef.current?.close()}>
              Close
            </button>
          </div>
        </>
      )}
    </dialog>
  )
}
