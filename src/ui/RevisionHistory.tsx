import { useEffect, useRef, useState } from 'react'
import { GUIDE_STUDIES } from '../guide/info'
import { HISTORY_LIMIT, readRevision, type Revision } from '../study/history'
import { sameJson } from '../study/merge'
import type { Study } from '../study/schema'
import { downloadStudy, type Workspace } from '../study/useWorkspace'
import './history.css'

interface Selection {
  point: Revision
  version: Study
  changes: string[]
}

function changesBetween(current: Study, version: Study) {
  const labels: string[] = []
  const setup = (s: Study) => [s.name, s.goal, s.units, s.cavities, s.shotVolume, s.hotRunnerVolume, s.projectedArea, s.cycleTime, s.planning, s.machine, s.material]
  if (!sameJson(setup(current), setup(version))) labels.push('Study setup')
  if (!sameJson(current.handoff, version.handoff)) labels.push('Technician assignment')
  for (const { key, title } of GUIDE_STUDIES) {
    if (!sameJson(current.guide?.[key], version.guide?.[key])) labels.push(title)
  }
  const design = (s: Study) => [s.doe, s.factors, s.responses, s.design, s.baseline]
  if (!sameJson(design(current), design(version))) labels.push('DOE design')
  if (!sameJson(current.runs, version.runs)) labels.push('DOE runs')
  if (!sameJson(current.analysis, version.analysis)) labels.push('Analysis')
  if (!sameJson(current.qualification, version.qualification)) labels.push('Qualification')
  return labels
}

function Comparison({ current, selected }: { current: Study; selected: Selection }) {
  const { point, version, changes } = selected
  const done = (s: Study) => s.runs.filter((r) => !r.archived && r.status === 'done').length
  return (
    <>
      <div>
        <strong>{point.label}</strong>
        <p className="small muted">{new Date(point.createdAt).toLocaleString()}</p>
      </div>
      <table aria-label="Version comparison">
        <thead><tr><th>Study</th><th>Current</th><th>Selected</th></tr></thead>
        <tbody>
          <tr><th>Name</th><td>{current.name || 'Untitled'}</td><td>{version.name || 'Untitled'}</td></tr>
          <tr><th>Cavities</th><td>{current.cavities}</td><td>{version.cavities}</td></tr>
          <tr><th>Runs done</th><td>{done(current)}</td><td>{done(version)}</td></tr>
        </tbody>
      </table>
      {changes.length ? (
        <>
          <p className="small"><strong>Changed areas</strong> · {changes.join(' · ')}</p>
          <p className="revision-info small">Restoring replaces the whole working copy. Your current work will be saved as “Before restore” so you can undo this change.</p>
        </>
      ) : <p role="status">This version matches your working copy.</p>}
    </>
  )
}

export function RevisionHistory({ ws, study, onRestore }: { ws: Workspace; study: Study; onRestore: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal()
  }, [open])
  const [points, setPoints] = useState<Revision[]>([])
  const [selected, setSelected] = useState<Selection>()
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function refresh(message = '') {
    setBusy(true)
    try {
      setPoints(await ws.history(study.id))
      setNotice(message)
    } catch (e) {
      setError(`Could not load revision history. ${String(e)}`)
    } finally {
      setBusy(false)
    }
  }

  function inspect(point: Revision) {
    setError('')
    setNotice('')
    try {
      const version = readRevision(study.id, point)
      setSelected({ point, version, changes: changesBetween(study, version) })
    } catch (e) {
      setError(String(e))
    }
  }

  async function save(restore?: Revision) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await ws.checkpoint(study, label, restore)
      setLabel('')
      setSelected(undefined)
      if (restore) onRestore()
      await refresh(restore ? 'Version restored. Your previous work is saved below.' : 'Checkpoint saved.')
    } catch (e) {
      setError(`${restore ? 'Restore failed. Your working copy is unchanged.' : 'Could not save checkpoint.'} ${String(e)}`)
      setBusy(false)
    }
  }

  return (
    <>
      <button className="link history-trigger" aria-haspopup="dialog" onClick={() => {
        setError('')
        setNotice('')
        setSelected(undefined)
        setPoints([])
        setLabel('')
        setOpen(true)
        void refresh()
      }}>
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 4v6h6M3.5 10a9 9 0 1 1 1.6 7M12 7v5l3 2" />
        </svg>
        Revision history
      </button>
      {open && <dialog className="modal revisions" ref={dialog} aria-labelledby="history-heading"
        onCancel={(event) => { if (busy) event.preventDefault() }}
        onClose={() => { setOpen(false); setPoints([]); setSelected(undefined) }}>
        <div className="row spread">
          <h2 id="history-heading">Revision history</h2>
          <button className="link" autoFocus disabled={busy} onClick={() => dialog.current?.close()}>Close history</button>
        </div>
        {error && <p className="warn" role="alert">{error}</p>}
        {notice && <p className="revision-info small" role="status">{notice}</p>}
        {selected ? (
          <>
            <Comparison current={study} selected={selected} />
            <div className="row revision-actions">
              <button className="btn" disabled={busy} onClick={() => { setSelected(undefined); setError('') }}>Back</button>
              <button className="btn" disabled={busy} onClick={() => downloadStudy(selected.version, 'backup')}>Download version</button>
              <button className="btn primary" disabled={busy || !selected.changes.length} onClick={() => save(selected.point)}>Restore this version</button>
            </div>
          </>
        ) : (
          <>
            <p className="small muted">{ws.persistent ? `This browser keeps the latest ${HISTORY_LIMIT} versions for this study.` : 'History lasts only until you reload this page.'} Study files exclude revision history.</p>
            <form onSubmit={(e) => { e.preventDefault(); if (!busy) void save() }}>
              <label className="field grow">
                <span>Checkpoint name (optional)</span>
                <input value={label} maxLength={100} placeholder="e.g. First trial complete" onChange={(e) => setLabel(e.target.value)} />
              </label>
              <button className="btn primary" disabled={busy}>Save checkpoint</button>
            </form>
            {busy ? <p role="status">Updating history…</p> : points.length ? (
              <ol className="revision-list" aria-label="Saved versions">
                {points.map((point, index) => (
                  <li key={index}>
                    <button onClick={() => inspect(point)}>
                      <span><strong>{point.label}</strong><span className="small muted">{new Date(point.createdAt).toLocaleString()} · {point.manual ? 'Manual' : 'Automatic'}</span></span>
                      <span className="small">Review <span aria-hidden="true">→</span></span>
                    </button>
                  </li>
                ))}
              </ol>
            ) : !error && <p className="revision-info small">No versions yet. A recovery point is saved before your first edit and before major changes such as merging results.</p>}
          </>
        )}
      </dialog>}
    </>
  )
}
