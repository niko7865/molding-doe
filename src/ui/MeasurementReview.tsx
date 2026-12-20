import type { ReactNode } from 'react'
import { ReviewContext } from './readingContext'
import { useDialog } from './dialogContext'
import type { MeasurementCheck } from './measurementChecks'
import './measurementReview.css'

function goToReading(id: string) {
  const field = document.getElementById(id)
  if (!field) return
  const target = field.querySelector('button') ?? field
  target.focus({ preventScroll: true })
  target.scrollIntoView({ block: 'center', inline: 'center' })
}

export function MeasurementReview({ checks, notes, onNotes, children }: {
  checks: MeasurementCheck[]
  notes: string
  onNotes?: (notes: string) => void
  children: ReactNode
}) {
  const dialog = useDialog()
  const notePrefix = (check: MeasurementCheck) => `${check.location} · ${check.value} — `
  async function annotate(check: MeasurementCheck) {
    const text = await dialog.prompt({
      title: 'Keep reading with a note',
      message: `${check.location} · ${check.value}. ${check.reason}`,
      label: 'Reason for keeping this reading',
      confirmLabel: 'Add to notes',
    })
    if (text?.trim()) onNotes?.([notes, notePrefix(check) + text.trim()].filter(Boolean).join('\n'))
  }
  return (
    <ReviewContext.Provider value={new Map(checks.map((check) => [check.id, check]))}>
      {checks.length > 0 && (
        <details className="reading-review">
          <summary>
            <strong>{checks.length} {checks.length === 1 ? 'reading' : 'readings'} to check</strong>
            <span className="small">{checks[0].location} · {checks[0].reason}</span>
          </summary>
          <ul>
            {checks.map((check) => (
              <li key={check.id}>
                <div>
                  <strong>{check.location}{check.value && ` · ${check.value}`}</strong>
                  <p id={`${check.id}-reason`} className="small">{check.reason}</p>
                  {check.value && notes.includes(notePrefix(check)) && <span className="small muted" role="status">Saved in notes</span>}
                </div>
                <div className="row">
                  {onNotes && check.value && <button className="btn" onClick={() => annotate(check)}>Add note</button>}
                  <button className="btn" onClick={() => goToReading(check.id)}>Show reading</button>
                </div>
              </li>
            ))}
          </ul>
          {onNotes && <p className="small">You can keep a reading and explain it in the notes. The check stays visible.</p>}
        </details>
      )}
      {children}
    </ReviewContext.Provider>
  )
}
