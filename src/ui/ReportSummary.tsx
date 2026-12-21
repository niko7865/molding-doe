import type { Study } from '../study/schema'
import { decode } from '../study/analysis'
import type { confirmationStatus } from '../study/qualification'
import type { dashboardData } from './dashboard'
import { formatValue } from './format'
import { ReportChart } from './GuidePanel'

interface Props {
  study: Study
  data: ReturnType<typeof dashboardData>
  confirmation: ReturnType<typeof confirmationStatus>
  printed: string
}

export function ReportSummary({ study, data, confirmation, printed }: Props) {
  const { studies, settings, done, skipped, doe, runs, finished, checked, checklist, signed, notices } = data
  const open = studies.filter((s) => s.status === 'open')
  const sign = study.qualification?.signOff
  const charts = (['viscosity', 'window', 'gateSeal', 'cooling'] as const)
    .filter((key) => studies.some((s) => s.key === key && s.status === 'done')).slice(0, 2)
  const optimum = study.analysis?.optimum
  const chosen = doe && !data.stale && finished > 0 && optimum && study.design?.factorIds.length === optimum.length
    ? decode(study, optimum) : null
  const flaggedRuns = new Set(notices.filter((n) => n.target === 'run').map((n) => n.runId))
  const checks = notices.filter((n) => n.target !== 'run').map((n) => {
    const source = studies.find((s) => s.key === n.target)
    return source && !n.message.startsWith(source.title) ? `${source.title} · ${n.message}` : n.message
  })
  if (flaggedRuns.size) {
    const orders = runs.filter((r) => flaggedRuns.has(r.id)).map((r) => r.order).sort((a, b) => a - b)
    checks.push(`Check readings in DOE ${orders.length === 1 ? 'run' : 'runs'} ${orders.join(', ')}.`)
  }
  const awaiting = checklist.length - checked
  const status = signed ? (awaiting ? 'Signed with open items' : 'Sign-off recorded') : 'Sign-off pending'
  return (
    <section className="report-summary" aria-label="Executive summary">
      <header className="summary-header">
        <div className="summary-meta">
          <span>Process development{study.handoff ? ' · Press copy' : ''}</span>
          <span>{printed} · {study.units === 'metric' ? 'Metric' : 'Imperial'} part units · psi / °F</span>
        </div>
        <h1>{study.name.trim() || 'Untitled study'}</h1>
        <p className="summary-setup">
          {[study.machine?.name || 'Press unspecified', study.material?.name || 'Material unspecified',
            study.cavities === 1 ? '1 cavity' : `${study.cavities} cavities`,
            study.cycleTime ? `${formatValue(study.cycleTime, 'time', study)} cycle` : null].filter(Boolean).join(' · ')}
        </p>
        {study.goal && <p className="summary-goal">{study.goal}</p>}
      </header>
      <div className="summary-section">
        <h2>Executive summary</h2>
        <dl className="summary-metrics">
          <div><dt>Molding studies</dt><dd>{done} of {studies.length} done</dd></div>
          {doe && <div><dt>Active DOE runs</dt><dd>{runs.length ? `${finished} of ${runs.length} done` : 'No runs'}</dd></div>}
          <div><dt>Checklist</dt><dd>{checklist.length ? `${checked} of ${checklist.length} done` : 'Not recorded'}</dd></div>
          <div><dt>Qualification</dt><dd className={signed && !awaiting ? 'recorded' : 'pending'}>{status}</dd></div>
        </dl>
        {signed && <p>Signed by {sign?.approvedBy} on {sign?.date}.</p>}
        {open.length > 0 && <p><strong>Unfinished</strong> · {open.map((s) => s.title).join(', ')}</p>}
        {skipped > 0 && <p><strong>Skipped</strong> · {studies.filter((s) => s.status === 'skipped').map((s) => s.title).join(', ')}</p>}
        {doe && <p><strong>DOE confirmation</strong> · {confirmation.detail}</p>}
      </div>
      <div className="summary-section">
        <h2>Process recommendations</h2>
        {settings.length ? (
          <table aria-label="Process recommendations">
            <thead><tr><th>Parameter</th><th>Study suggestion</th><th>Source</th></tr></thead>
            <tbody>
              {settings.map((s) => (
                <tr key={s.label}><td>{s.label}</td><td><strong>{s.value}</strong></td><td>{studies.find((item) => item.key === s.source)?.title}</td></tr>
              ))}
            </tbody>
          </table>
        ) : <p className="muted">No settings can be recommended from the completed measurements yet.</p>}
        {chosen && <p><strong>Selected DOE setpoint</strong> · {study.factors.map((f) => `${f.name} ${formatValue(chosen[f.id], f.quantity, study)}`).join(' · ')}</p>}
      </div>
      {charts.length > 0 && (
        <div className="summary-plots">
          {charts.map((key) => <ReportChart key={key} study={study} k={key} />)}
        </div>
      )}
      {checks.length > 0 && (
        <div className="summary-checks">
          <h3>Needs review</h3>
          <ul>{checks.map((message, i) => <li key={i}>{message}</li>)}</ul>
        </div>
      )}
    </section>
  )
}
