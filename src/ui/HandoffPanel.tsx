import { useMemo, useState } from 'react'
import { GUIDE_STUDIES, statusOf } from '../guide/info'
import { designIsStale } from '../study/design'
import { parseStudy } from '../study/file'
import { applyMerge, preparePressCopy, previewMerge, type Assignment, type Choice } from '../study/handoff'
import { sameJson, type MergeResult } from '../study/merge'
import { doeEnabled, type Study } from '../study/schema'
import { downloadStudy, type Workspace } from '../study/useWorkspace'
import { FilePicker } from './FilePicker'
import { conflictLabel, conflictValue } from './mergeText'
import './handoff.css'

interface Review {
  file: string
  master: Study
  incoming: Study
  preview: MergeResult
}

function assignmentLabel(start: Assignment['start']) {
  if (start === 'run') return 'DOE runs'
  return GUIDE_STUDIES.find((s) => s.key === start)?.title ?? 'Next unfinished task'
}

function PressCopy({ study }: { study: Study }) {
  const handoff = study.handoff!
  const [downloaded, setDownloaded] = useState(false)
  const active = study.runs.filter((r) => !r.archived)
  const finished = active.filter((r) => r.status === 'done').length
  const completed = GUIDE_STUDIES.filter((s) => statusOf(study, s.key) === 'done').length
  return (
    <section className="handoff press-copy no-print">
      <div className="row spread">
        <div>
          <h3>Press copy{handoff.technician && ` · ${handoff.technician}`}</h3>
          <p className="small muted">Start with {assignmentLabel(handoff.start)} · Prepared {new Date(handoff.preparedAt).toLocaleString()}</p>
        </div>
        <button className="btn primary" onClick={() => { downloadStudy(study); setDownloaded(true) }}>Download results</button>
      </div>
      {handoff.instructions && <p className="handoff-notes">{handoff.instructions}</p>}
      <p className="small">
        {completed} of {GUIDE_STUDIES.length} studies done{doeEnabled(study) && ` · ${finished} of ${active.length} runs done`}.
        {' '}Return the results file to the engineer for review. It includes work in progress.
      </p>
      {downloaded && <p role="status">Download requested. Download again after any further edits.</p>}
    </section>
  )
}

function summarizeUpdates(master: Study, merged: Study) {
  const labels = GUIDE_STUDIES.filter(({ key }) => !sameJson(merged.guide?.[key], master.guide?.[key])).map((s) => s.title)
  const runs = merged.runs.filter((run, i) => !sameJson(run, master.runs[i]))
  if (runs.length) labels.push(`${runs.length === 1 ? 'Run' : 'Runs'} ${runs.map((run) => run.order).join(', ')}`)
  if (!sameJson(master.responses, merged.responses)) labels.push('Response settings')
  if (!sameJson(master.baseline, merged.baseline)) labels.push('Baseline shots')
  if (!sameJson(master.analysis, merged.analysis)) labels.push('Confirmation runs')
  if (!sameJson(master.qualification, merged.qualification)) labels.push('Qualification')
  return labels
}

function MergeReview({ review, study, cancel, apply }: {
  review: Review
  study: Study
  cancel: () => void
  apply: (s: Study) => void
}) {
  const { file, master, incoming, preview } = review
  const [choices, setChoices] = useState<(Choice | undefined)[]>([])
  const remaining = preview.conflicts.length - choices.filter(Boolean).length
  const stale = master !== study
  const updates = useMemo(() => summarizeUpdates(master, preview.merged), [master, preview])
  const hasWork = updates.length > 0 || preview.conflicts.length > 0
  const statuses = preview.merged.runs.filter((run, i) => run.status !== master.runs[i].status).length
  return (
    <div className="handoff-body">
      <div>
        <h3>Review returned results</h3>
        <p>{file}</p>
        <p className="small muted">{incoming.handoff?.technician && `${incoming.handoff.technician} · `}Last edited {new Date(incoming.updatedAt).toLocaleString()}</p>
      </div>
      {stale ? <p role="alert" className="warn">The master changed during review. Cancel and select the file again.</p> : !hasWork ? (
        <p role="status">No new results or differences to merge.</p>
      ) : (
        <>
          <div className="handoff-summary">
            <span><strong>{preview.filled}</strong> additions</span>
            <span><strong>{statuses}</strong> run status changes</span>
            <span><strong>{remaining}</strong> decisions left</span>
          </div>
          {updates.length > 0 && <p className="small"><strong>Ready to merge</strong> · {updates.join(' · ')}</p>}
          <p className="small">The master stays unchanged until you apply the merge. {incoming.handoff
            ? 'Only molding study data and DOE results can transfer. Design, response specifications and qualification stay with the master.'
            : 'This is a standard study file. Its results, specifications and qualification data are included in the review.'}</p>
          {preview.conflicts.map((conflict, i) => (
            <fieldset key={i} className="merge-choice">
              <legend>{conflictLabel(conflict, master)}</legend>
              {conflict.field === 'guide' && ['rows', 'series', 'packHold'].includes(conflict.part) && (
                <p className="small muted">Your choice replaces this entire table or group.</p>
              )}
              <div>
                {(['mine', 'theirs'] as const).map((side) => (
                  <label key={side}>
                    <input type="radio" name={`decision-${i}`} checked={choices[i] === side} onChange={() => {
                      const next = [...choices]
                      next[i] = side
                      setChoices(next)
                    }} />
                    <span><strong>{side === 'mine' ? 'Keep master' : 'Use file'}</strong>{conflictValue(conflict, side, master)}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </>
      )}
      <div className="row">
        {hasWork && !stale && (
          <>
            <button className="btn primary" disabled={remaining > 0} onClick={() => apply(applyMerge(preview, choices))}>Apply merge</button>
            <button className="btn" onClick={() => downloadStudy(master, 'backup')}>Download master backup</button>
          </>
        )}
        <button className="btn" onClick={cancel}>{hasWork ? 'Cancel' : 'Done'}</button>
      </div>
    </div>
  )
}

export function HandoffPanel({ ws, study }: { ws: Workspace; study: Study }) {
  const [preparing, setPreparing] = useState(false)
  const [assignment, setAssignment] = useState<Assignment>({ technician: '', instructions: '', start: 'auto' })
  const [review, setReview] = useState<Review>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  if (study.handoff) return <PressCopy study={study} />
  const hasRuns = doeEnabled(study) && !designIsStale(study) && !!study.responses.length && study.runs.some((r) => !r.archived)
  const effectiveStart: Assignment['start'] = !hasRuns && assignment.start === 'run' ? 'auto' : assignment.start
  const readFile = async (file: File) => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const incoming = parseStudy(await file.text())
      setReview({ file: file.name, master: study, incoming, preview: previewMerge(study, incoming) })
    } catch (reason) {
      setError(`${file.name} · ${reason instanceof Error ? reason.message : String(reason)}`)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="handoff no-print" aria-label="Technician handoff">
      <div className="row spread">
        <h3>Technician handoff</h3>
        {!preparing && !review && !busy && (
          <div className="row">
            <button className="btn" onClick={() => { setPreparing(true); setNotice(''); setError('') }}>Prepare press copy</button>
            <FilePicker label="Merge results from file…" onFile={readFile} />
          </div>
        )}
      </div>
      {busy && <p role="status">Checking the results file…</p>}
      {error && <p className="warn" role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {preparing && (
        <form className="handoff-body" onSubmit={(event) => {
          event.preventDefault()
          downloadStudy(preparePressCopy(study, { ...assignment, start: effectiveStart }), 'press')
          setNotice('Press copy prepared. Transfer the file to the tablet and choose Open study file there.')
          setPreparing(false)
        }}>
          <p className="small">This downloads the full study as a separate working copy. Keep this master here to review returned results.</p>
          <div className="grid">
            <label className="field">
              <span>Technician or shift (optional)</span>
              <input value={assignment.technician} onChange={(e) => setAssignment({ ...assignment, technician: e.target.value })} />
            </label>
            <label className="field">
              <span>Start in press mode with</span>
              <select value={effectiveStart} onChange={(e) => setAssignment({ ...assignment, start: e.target.value as Assignment['start'] })}>
                <option value="auto">Next unfinished task</option>
                {GUIDE_STUDIES.map((g) => <option key={g.key} value={g.key}>{g.title}</option>)}
                {hasRuns && <option value="run">DOE runs</option>}
              </select>
            </label>
          </div>
          <label className="field">
            <span>Instructions (optional)</span>
            <textarea rows={2} value={assignment.instructions} onChange={(e) => setAssignment({ ...assignment, instructions: e.target.value })} />
          </label>
          <div className="row">
            <button className="btn primary" type="submit" disabled={effectiveStart === 'run' && !hasRuns}>Download press copy</button>
            <button className="btn" type="button" onClick={() => setPreparing(false)}>Cancel</button>
          </div>
        </form>
      )}
      {review && <MergeReview review={review} study={study} cancel={() => setReview(undefined)} apply={(merged) => {
        if (review.master !== study) return
        if (sameJson(study, merged)) {
          setNotice('Review complete. You kept the master unchanged.')
        } else {
          ws.update(() => merged, 'Before results merge')
          setNotice(`Review complete. Merged ${review.file} into this master.`)
        }
        setReview(undefined)
      }} />}
    </section>
  )
}
