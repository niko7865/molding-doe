import { FilePicker } from './FilePicker'
import type { SectionId } from '../app/sections'
import { GUIDE_STUDIES } from '../guide/info'
import type { Workspace } from '../study/useWorkspace'

/** The landing page: what the tool is for and how a study moves through it. */
export function IntroPanel({ ws, go }: { ws: Workspace; go: (id: SectionId) => void }) {
  return (
    <>
      <section className="card intro">
        <h2>Develop a robust molding process, step by step</h2>
        <p>
          Record measurements at the press, compare the results and document a qualified process for one mold.
          Add a designed experiment (DOE) if you need to refine the settings.
        </p>
        <div className="row">
          {ws.study ? (
            <button className="btn primary" onClick={() => go('dashboard')}>
              Continue “{ws.study.name || 'Untitled study'}”
            </button>
          ) : (
            <button className="btn primary" onClick={() => go('study')}>
              Start a study
            </button>
          )}
          {!ws.study && <FilePicker label="Open study file…" onFile={async (file) => { if (await ws.openFile(file)) go('dashboard') }} />}
          <button
            className="btn"
            onClick={() => {
              ws.openDemo()
              go('dashboard')
            }}
          >
            Explore the demo study
          </button>
        </div>
        {ws.error && <p role="alert" className="warn">{ws.error}</p>}
        <p className="muted small">Explore all {GUIDE_STUDIES.length} studies, a confirmed DOE and the qualification report for a two-cavity housing.</p>
        {!ws.study && ws.recent.length > 0 && (
          <div className="recent-intro">
            <p className="muted small">Recent studies in this browser:</p>
            <ul className="list">
              {ws.recent.slice(0, 3).map((s) => (
                <li key={s.id}>
                  <button className="link" onClick={() => ws.openRecent(s.id).then((ok) => ok && go('dashboard'))}>
                    {s.name || 'Untitled study'}
                  </button>
                  <span className="muted small">
                    {s.runs} runs · edited {new Date(s.updatedAt).toLocaleString()}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className="card">
        <h2>How it works</h2>
        <ol className="intro-steps">
          <li>
            <strong>Set up the study.</strong> Name it, write the goal, enter the number of cavities and the press limits, and pick metric or
            imperial units.
          </li>
          <li>
            <strong>Run the {GUIDE_STUDIES.length} molding studies in order.</strong> Each has a short table to fill in at the press, one chart and a suggestion.
            Skip any that don’t apply. The report flags skipped studies.
            <details>
              <summary>View the {GUIDE_STUDIES.length} studies</summary>
              <ol className="intro-studies">
                {GUIDE_STUDIES.map((g) => (
                  <li key={g.key}>
                    <strong>{g.title}:</strong> {g.why}
                  </li>
                ))}
              </ol>
            </details>
          </li>
          <li>
            <strong>Add a DOE if needed.</strong> Enable it in Study to design the experiment, record runs and confirm the best settings.
          </li>
          <li>
            <strong>Qualify the mold.</strong> Review the checklist, process sheet, water lines and temperature map before sign-off.
          </li>
          <li>
            <strong>Print the report.</strong> Print it or save it as a PDF. With a DOE, the run table also exports to CSV and Excel.
          </li>
        </ol>
      </section>

      <section className="card">
        <h2>Your data</h2>
        <ul className="intro-list">
          <li>Everything stays in this browser. Nothing is sent to a server, and the site works offline once it has loaded.</li>
          <li>Check the save status in the header as you work. To share it or keep it safe, use Save study file and open it again on any computer.</li>
          <li>Use Revision history beside the save status to save a checkpoint, review earlier versions or undo a merge.</li>
          <li>Prepare a press copy on the dashboard. Technicians can open it here, record measurements and download results for the engineer to review.</li>
          <li>Pressures show in psi, clamp force in US tons and temperatures in °F, as on the presses. The metric/imperial switch changes part measurements, speeds and volumes.</li>
        </ul>
      </section>
    </>
  )
}
