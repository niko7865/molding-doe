import { useLayoutEffect, useState } from 'react'
import { SECTIONS, visibleSections, type SectionId } from './app/sections'
import type { GuideKey } from './guide/studies'
import { doeEnabled } from './study/schema'
import { useWorkspace } from './study/useWorkspace'
import { AnalyzePanel, type AnalysisView } from './ui/AnalyzePanel'
import { DashboardPanel } from './ui/DashboardPanel'
import { DialogProvider } from './ui/DialogProvider'
import { DoeOffPanel } from './ui/DoeOffPanel'
import { GuidePanel } from './ui/GuidePanel'
import { DesignPanel } from './ui/DesignPanel'
import { IntroPanel } from './ui/IntroPanel'
import { QualificationPanel } from './ui/QualificationPanel'
import { RevisionHistory } from './ui/RevisionHistory'
import { ReportPanel, type ReportMode } from './ui/ReportPanel'
import { RunPanel } from './ui/RunPanel'
import { StudyPanel } from './ui/StudyPanel'
import './ui/press.css'

function App() {
  const ws = useWorkspace()
  const [restores, setRestores] = useState(0)
  const [page, setPage] = useState<{
    active?: SectionId
    view?: AnalysisView
    reportMode?: ReportMode
    guide?: GuideKey
    run?: string
    press?: boolean
    setup?: 'press' | 'material'
  }>({})
  const press = {
    active: !!page.press,
    toggle: () => setPage((current) => ({ ...current, press: !current.press })),
  }
  const home = ws.study ? 'dashboard' : 'intro'
  const active = page.active ?? home
  const homeLabel = ws.study ? 'Dashboard' : 'Introduction'
  function go(active: SectionId, view?: AnalysisView) {
    setPage({ active, view })
    window.scrollTo(0, 0)
  }
  useLayoutEffect(() => {
    if (!page.setup) return
    const heading = document.getElementById(`setup-${page.setup}`)
    heading?.focus({ preventScroll: true })
    heading?.scrollIntoView({ block: 'start' })
  }, [page.setup])
  const section = SECTIONS.find((s) => s.id === active)!
  const doe = !!ws.study && doeEnabled(ws.study)
  const steps = visibleSections(doe)
  const optional = !doe && section.doe
  const failed = ws.saveFailure
  const currentFailed = failed && failed.study.id === ws.study?.id

  return (
    <DialogProvider>
      <div className={press.active ? 'shell press' : 'shell'}>
        <header className="topbar no-print">
          <h1>{press.active ? 'Press mode' : 'Molding process development'}</h1>
          {ws.study && (
            <>
              {active !== 'dashboard' && <span className="study-name muted">{ws.study.name || 'Untitled study'}</span>}
              {press.active && ws.study.handoff && <button className="btn" onClick={ws.saveFile}>Download results</button>}
              <span className={`save-status small ${currentFailed ? 'failed' : ws.saved ? 'saved' : ''}`} role="status">
                {currentFailed ? 'Save failed' : !ws.persistent ? 'Session only' : ws.saved ? 'Saved in this browser' : 'Saving…'}
              </span>
              {!press.active && <RevisionHistory key={ws.study.id} study={ws.study} ws={ws} onRestore={() => {
                setRestores((n) => n + 1)
                go('dashboard')
              }} />}
            </>
          )}
        </header>
        {(failed || (ws.study && !ws.persistent)) && (
          <div className="banner error save-warning no-print" role="alert">
            <div>
              {failed ? <>Auto-save failed for “{failed.study.name}”. {failed.message}</> : 'This browser cannot keep a working copy.'}
              {' '}Save a file before leaving.
            </div>
            <button className="btn" onClick={ws.saveBackup}>
              {failed && !currentFailed ? 'Save previous study file' : 'Save study file'}
            </button>
          </div>
        )}
        <nav hidden={press.active} className="steps no-print" aria-label="Workflow">
          <label className="compact-step">
            <span className="sr-only">Workflow step</span>
            <select value={optional ? 'design' : active} onChange={(e) => go(e.target.value as SectionId)}>
              <option value={home}>{homeLabel}</option>
              {ws.study && <option value="intro">Introduction</option>}
              {steps.map((s, i) => <option key={s.id} value={s.id}>{i + 1}. {s.label}</option>)}
              {!doe && <option value="design">+ DOE (optional)</option>}
            </select>
          </label>
          <button className={active === home ? 'step active' : 'step'} aria-current={active === home ? 'page' : undefined} onClick={() => go(home)}>
            {homeLabel}
          </button>
          {steps.map((s, i) => (
            <button
              key={s.id}
              className={s.id === active ? 'step active' : 'step'}
              aria-current={s.id === active ? 'page' : undefined}
              onClick={() => go(s.id)}
            >
              <span className="num">{i + 1}</span>
              {s.label}
            </button>
          ))}
          {!doe && (
            <button className={optional ? 'step optional active' : 'step optional'} aria-current={optional ? 'page' : undefined} onClick={() => go('design')}>
              + DOE (optional)
            </button>
          )}
        </nav>
        <main key={restores}>
          {active === 'intro' ? (
            <IntroPanel ws={ws} go={go} />
          ) : active === 'study' ? (
            <StudyPanel ws={ws} go={go} />
          ) : !ws.study ? (
            <section className="card">
              <h2>{optional ? 'DOE (optional)' : section.label}</h2>
              <p>{optional ? 'Design, run and analyze an experiment after the molding studies.' : section.summary}</p>
              <div className="row">
                <button className="btn primary" onClick={() => go('study')}>Start or open a study</button>
              </div>
            </section>
          ) : active === 'dashboard' ? (
            <DashboardPanel
              ws={ws}
              study={ws.study}
              go={go}
              openGuide={(guide, press) => setPage({ active: 'guide', guide, press })}
              openRun={(run, press) => setPage({ active: 'run', run, press })}
              openSetup={(setup) => setPage({ active: 'study', setup })}
            />
          ) : section.doe && !doe ? (
            <DoeOffPanel ws={ws} />
          ) : active === 'guide' ? (
            <GuidePanel press={press} initialStudy={page.guide} key={ws.study.id} ws={ws} study={ws.study} go={go} />
          ) : active === 'design' ? (
            <DesignPanel ws={ws} study={ws.study} go={go} />
          ) : active === 'run' ? (
            <RunPanel press={press} initialRun={page.run} ws={ws} study={ws.study} go={go} />
          ) : active === 'analyze' ? (
            <AnalyzePanel initialView={page.view} ws={ws} study={ws.study} />
          ) : active === 'qualification' ? (
            <QualificationPanel ws={ws} study={ws.study} go={go} openSetupSheet={() => { setPage({ active: 'report', reportMode: 'setup' }); window.scrollTo(0, 0) }} />
          ) : (
            <ReportPanel key={page.reportMode ?? 'full'} study={ws.study} initialMode={page.reportMode} />
          )}
        </main>
      </div>
    </DialogProvider>
  )
}

export default App
