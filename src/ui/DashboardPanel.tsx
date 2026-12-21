import { useMemo } from 'react'
import type { SectionId } from '../app/sections'
import type { GuideKey } from '../guide/studies'
import type { Workspace } from '../study/useWorkspace'
import { HandoffPanel } from './HandoffPanel'
import { MaterialPlan } from './MaterialPlan'
import type { Study } from '../study/schema'
import type { AnalysisView } from './AnalyzePanel'
import { dashboardData } from './dashboard'
import { formatValue } from './format'

interface Props {
  ws: Workspace
  study: Study
  go: (section: SectionId, view?: AnalysisView) => void
  openGuide: (key: GuideKey, press?: boolean) => void
  openRun: (id: string, press?: boolean) => void
  openSetup: (section: 'press' | 'material') => void
}

const labels = { done: 'Done', open: 'Open', skipped: 'Skipped' }

export function DashboardPanel({ ws, study, go, openGuide, openRun, openSetup }: Props) {
  const data = useMemo(() => dashboardData(study), [study])
  const { studies, settings, notices, done, skipped, nextStudy, doe, runs, finished, pending, stale, confirmed, checklist, checked, signed } = data
  const needsSetup = study.createdAt === study.updatedAt && !study.guide && !study.goal.trim() && !study.machine && !study.material && !doe
  function nextAction() {
    if (needsSetup) return { label: 'Study setup', action: () => go('study') }
    if (nextStudy) return { label: nextStudy.title, action: () => openGuide(nextStudy.key) }
    if (doe) {
      if (stale || !study.design || !runs.length || !study.responses.length) return { label: 'Experiment design', action: () => go('design') }
      if (pending) return { label: `Run ${pending.order}`, action: () => openRun(pending.id) }
      if (!confirmed) return { label: 'Analysis and confirmation', action: () => go('analyze', study.analysis?.optimum ? 'confirm' : 'model') }
    }
    if (!signed || checked < checklist.length) return { label: 'Qualification', action: () => go('qualification') }
    return { label: null, action: () => go('report') }
  }
  function startPress() {
    const run = pending ?? runs[0]
    const assigned = study.handoff?.start ?? 'auto'
    if (assigned !== 'auto' && assigned !== 'run') openGuide(assigned, true)
    else if ((assigned === 'run' || !nextStudy) && run && !stale && study.responses.length) openRun(run.id, true)
    else openGuide((nextStudy ?? studies[0]).key, true)
  }
  const next = nextAction()
  const count = studies.length
  const cavities = `${study.cavities} ${study.cavities === 1 ? 'cavity' : 'cavities'}`

  return (
    <div className="dashboard">
      <section className="card dash-header" aria-label="Study overview">
        <div className="dash-title">
          <div>
            <p className="dash-kicker">Study dashboard</p>
            <h2>{study.name || 'Untitled study'}</h2>
            {study.goal && <p className="muted">{study.goal}</p>}
          </div>
          <div className="dash-next">
            {!study.handoff && (
              <>
                <button className="btn primary" onClick={next.action}>
                  {next.label ? 'Continue development' : 'View report'} <span aria-hidden="true">→</span>
                </button>
                {next.label && <span className="small muted">Next · {next.label}</span>}
              </>
            )}
            <button className={study.handoff ? 'btn primary' : 'btn'} onClick={startPress}>Press mode</button>
          </div>
        </div>
        <div className="dash-setup">
          <dl>
            <div><dt>Mold</dt><dd>{cavities}{study.shotVolume ? ` · ${formatValue(study.shotVolume, 'volume', study)} shot` : ''}</dd></div>
            <div><dt>Press</dt><dd>{study.machine?.name.trim() || 'Not specified'}</dd></div>
            <div><dt>Material</dt><dd>{study.material?.name.trim() || 'Not specified'}</dd></div>
            <div><dt>Cycle time</dt><dd>{study.cycleTime ? formatValue(study.cycleTime, 'time', study) : 'Not recorded'}</dd></div>
          </dl>
          <button className="link" onClick={() => go('study')}>Edit setup</button>
        </div>
      </section>

      <HandoffPanel key={study.id} ws={ws} study={study} />
      <div className="dash-body">
        <section className="card dash-studies">
          <div className="row spread">
            <h2>Molding studies</h2>
            <span className="small muted">{done} of {count} done{skipped > 0 && ` · ${skipped} skipped`}</span>
          </div>
          <div className="dash-progress" aria-hidden="true">
            {studies.map((s) => <span key={s.key} className={s.status} />)}
          </div>
          <ol>
            {studies.map((s, i) => (
              <li key={s.key}>
                <button className={`dash-row ${s.status}`} onClick={() => openGuide(s.key)}>
                  <span className="dash-index" aria-hidden="true">{i + 1}</span>
                  <span><strong>{s.title}</strong><span className="small muted">{s.detail}</span></span>
                  <span className={`status-tag ${s.status}`}>{labels[s.status]}</span>
                  <span aria-hidden="true" className="dash-arrow">›</span>
                </button>
              </li>
            ))}
          </ol>
          <div className="dash-stages">
            {doe && (
              <button onClick={() => go(runs.length ? 'run' : 'design')}>
                <strong>DOE runs</strong>
                <span className="small muted">{runs.length ? `${finished} of ${runs.length} active runs done` : 'Design experiment'}</span>
              </button>
            )}
            <button onClick={() => go('qualification')}>
              <strong>Qualification</strong>
              <span className="small muted">
                {checklist.length ? `${checked} of ${checklist.length} checked · ` : ''}
                {signed ? 'Signed off' : 'Sign-off pending'}
              </span>
            </button>
          </div>
        </section>

        <aside className="dash-side">
          {notices.length > 0 && (
            <section className="card dash-alerts">
              <h2>Needs attention <span>({notices.length})</span></h2>
              <ul>
                {notices.map(({ message, target, runId }, i) => (
                  <li key={i}>
                    <button onClick={() => {
                      if (runId) openRun(runId)
                      else if (target === 'press' || target === 'material') openSetup(target)
                      else if (target === 'design' || target === 'qualification' || target === 'run') go(target)
                      else openGuide(target)
                    }}>
                      <span>{message}</span><span aria-hidden="true">›</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {(!study.machine || !study.material) && (
            <section className="card dash-settings">
              <h2>Setup details</h2>
              <ul>
                {!study.machine && (
                  <li>
                    <button onClick={() => openSetup('press')}>
                      <span>Add press limits<span className="small muted">Check pressure, shot capacity and clamp force.</span></span>
                      <span aria-hidden="true">›</span>
                    </button>
                  </li>
                )}
                {!study.material && (
                  <li>
                    <button onClick={() => openSetup('material')}>
                      <span>Add material data<span className="small muted">Compare temperatures with the resin datasheet.</span></span>
                      <span aria-hidden="true">›</span>
                    </button>
                  </li>
                )}
              </ul>
            </section>
          )}
          <section className="card dash-settings">
            <h2>Suggested settings</h2>
            {settings.length ? (
              <>
                <p className="small muted">Select a value to review its source study.</p>
                <ul>
                  {settings.map(({ label, value, source }) => (
                    <li key={label}>
                      <button onClick={() => openGuide(source)}>
                        <span>{label}<span className="muted small">From {studies.find((s) => s.key === source)?.title}</span></span>
                        <strong>{value}</strong>
                      </button>
                    </li>
                  ))}
                </ul>
                <p className="muted small">These estimates come from the molding studies. See Qualification for the recorded process sheet.</p>
              </>
            ) : (
              <p className="small muted">As measurements establish a setting or range, it appears here with a link to the source study.</p>
            )}
          </section>
        </aside>
      </div>
      <MaterialPlan key={`plan-${study.id}`} study={study} ws={ws} />
      <div className="dash-footer">
        <button className="link" onClick={() => go('intro')}>Introduction and help</button>
        <button className="link" onClick={() => go('report')}>Open report</button>
      </div>
    </div>
  )
}
