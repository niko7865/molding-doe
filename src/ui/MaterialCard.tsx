import { useState } from 'react'
import { cloneMaterial, normalizedName } from '../study/library'
import { checkMaterial } from '../study/material'
import type { Material, Study } from '../study/schema'
import type { Workspace } from '../study/useWorkspace'
import { useDialog } from './dialogContext'
import { MaterialFields } from './MaterialFields'
import { materialCheckText } from './materialText'

export function MaterialChecks({ study }: { study: Study }) {
  const checks = checkMaterial(study)
  if (!checks.length) return null
  return (
    <div className="banner info" role="status">
      <div>
        {checks.map((c, i) => (
          <p key={i}>{materialCheckText(c, study)}</p>
        ))}
      </div>
    </div>
  )
}

export function MaterialCard({
  ws,
  study,
  onOpenLibrary,
}: {
  ws: Workspace
  study: Study
  onOpenLibrary?: () => void
}) {
  const m = study.material
  const dialog = useDialog()
  const [status, setStatus] = useState<string | null>(null)
  const set = (material: Material | undefined) => {
    setStatus(null)
    ws.update((s) => ({ ...s, material }))
  }

  const saveToLibrary = async () => {
    if (!m) return
    let name = m.name.trim()
    if (!name) {
      const entered = await dialog.prompt({
        title: 'Save material to library',
        label: 'Resin and grade name',
        placeholder: 'e.g. ABS, general purpose',
        confirmLabel: 'Save',
      })
      if (!entered?.trim()) return
      name = entered.trim()
    }
    const existing = ws.library.materials.find((x) => normalizedName(x.material.name) === normalizedName(name))
    if (existing) {
      const replace = await dialog.confirm({
        title: 'Replace saved material',
        message: `A material named "${existing.material.name}" is already in your library. Replace it with these values?`,
        confirmLabel: 'Replace',
      })
      if (!replace) return
      await ws.library.saveMaterial({ ...cloneMaterial(m), name }, existing.id)
      setStatus(`Updated "${name}" in library.`)
    } else {
      await ws.library.saveMaterial({ ...cloneMaterial(m), name })
      setStatus(`Saved "${name}" to library.`)
    }
    if (name !== m.name) ws.update((s) => (s.material ? { ...s, material: { ...s.material, name } } : s))
  }

  return (
    <section className="card">
      <div className="row spread">
        <h2 id="setup-material" tabIndex={-1}>Material</h2>
        <div className="row">
          {onOpenLibrary && (
            <button type="button" className="link" onClick={onOpenLibrary}>
              {ws.library.materials.length > 0 ? `Library (${ws.library.materials.length})` : 'Library'}
            </button>
          )}
          {m && (
            <button type="button" className="btn" onClick={() => void saveToLibrary()}>
              Save to library
            </button>
          )}
          {m ? (
            <button
              type="button"
              className="link danger"
              onClick={async () => {
                const ok = await dialog.confirm({
                  title: 'Remove material data',
                  message: 'Remove the material data from this study?',
                  confirmLabel: 'Remove',
                  danger: true,
                })
                if (ok) set(undefined)
              }}
            >
              Remove material
            </button>
          ) : (
            <button type="button" className="btn" onClick={() => set({ name: '' })}>
              Add material data
            </button>
          )}
        </div>
      </div>
      {status && <p className="library-status" role="status">{status}</p>}
      {m ? (
        <>
          <MaterialFields material={m} units={study.units} onChange={(next) => set(next)} />
          <p className="muted small">
            Copy these from the resin datasheet and leave anything it doesn't give blank. The DOE factors and the process window study are
            checked against the melt and mold temperature ranges.
          </p>
          <MaterialChecks study={study} />
        </>
      ) : (
        <p className="muted">
          No material set. Add the datasheet's processing values{onOpenLibrary ? ' or load one from your library' : ''} to keep them with the study and the report.
        </p>
      )}
    </section>
  )
}
