import { useMemo, useState } from 'react'
import { downloadBlob } from '../export/download'
import { runTable, toCsv, workbook } from '../export/tables'
import { buildXlsx } from '../export/xlsx'
import { aliasStructure, definingRelationNames, LETTERS } from '../stats'
import { analyzeSeries, decode, factorNames, goalsInUse, predictSeries, seriesList, type Series } from '../study/analysis'
import { describeDesign } from '../study/design'
import type { Study } from '../study/schema'
import { unitLabel } from '../study/units'
import { GUIDE_STUDIES, statusOf } from '../guide/info'
import { EffectCharts, FactorPlots, ModelSummary, ResidualPlots, TolerancesReport } from './AnalyzePanel'
import { fmt } from './chartUtils'
import { formatValue } from './format'
import { GuideResult } from './GuidePanel'
import { SettingsReport } from './ProcessSettings'
import { PressSizingChecks } from './StudyPanel'
import { guideSummary } from './guideText'
import { MaterialChecks } from './MaterialCard'
import { MaterialPlan } from './MaterialPlan'
import { materialRows } from './materialText'
import { QualificationReport } from './QualificationPanel'
import { confirmationStatus } from '../study/qualification'
import { dashboardData } from './dashboard'
import { ReportSummary } from './ReportSummary'
import { SetupSheet } from './SetupSheet'
import './report.css'

export type ReportMode = 'full' | 'summary' | 'setup'

const KIND_LABEL = { continuous: 'Measurement', rating: 'Rating 1–5', passfail: 'Pass/fail count' } as const

function baseName(study: Study): string {
  return study.name.trim().replace(/[\\/:*?"<>|]+/g, '-') || 'study'
}

function SeriesReport({ study, series, names }: { study: Study; series: Series; names: string[] }) {
  const result = useMemo(() => {
    try {
      return { a: analyzeSeries(study, series) }
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) }
    }
  }, [study, series])
  return (
    <section className="report-section report-series">
      <h3>{series.label}</h3>
      {result.a ? (
        <>
          <ModelSummary a={result.a} names={names} study={study} />
          <div className="report-diagnostics">
            <h3 className="print-only">{series.label} · Model diagnostics</h3>
            <EffectCharts a={result.a} study={study} names={names} />
            {names.length >= 2 && <FactorPlots a={result.a} study={study} forReport />}
            <ResidualPlots a={result.a} forReport />
          </div>
        </>
      ) : (
        <p className="muted">{result.error}</p>
      )}
    </section>
  )
}

function OptimumReport({ study, confirmation }: { study: Study; confirmation: ReturnType<typeof confirmationStatus> }) {
  const optimum = study.analysis?.optimum
  const rows = useMemo(() => {
    if (!optimum) return []
    return goalsInUse(study).map(({ series }) => {
      try {
        return { series, p: predictSeries(analyzeSeries(study, series), optimum) }
      } catch {
        return { series, p: null }
      }
    })
  }, [study, optimum])
  if (!optimum || study.design?.factorIds.length !== optimum.length) return <p className="muted">{confirmation.detail}</p>
  const settings = decode(study, optimum)
  const factors = (study.design?.factorIds ?? []).map((id) => study.factors.find((f) => f.id === id)!)
  return (
    <>
      <div className="table-wrap">
        <table>
          <caption>Chosen settings</caption>
          <tbody>
            {factors.map((f) => (
              <tr key={f.id}>
                <td>{f.name}</td>
                <td className="num">{formatValue(settings[f.id], f.quantity, study)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="table-wrap">
        <table>
          <caption>Predictions and confirmation</caption>
          <thead>
            <tr>
              <th>Response</th>
              <th className="num">Predicted</th>
              <th className="num">95% range for one shot</th>
              <th className="num">Expected range for the average</th>
              <th className="num">Observed average</th>
              <th>Verdict</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ series, p }) => {
              const c = confirmation.outcomes.find((x) => x.series.key === series.key)
              const observations = study.analysis?.confirmation?.values[series.key]
              const recorded = observations?.slice(0, study.analysis?.confirmation?.runs).some((v) => v !== null)
              const unit = unitLabel(series.quantity, study.units)
              let verdict = recorded || !p ? 'Unavailable' : 'Not run'
              if (c?.check) {
                const incomplete = c.check.n < (study.analysis?.confirmation?.runs ?? 0)
                verdict = c.check.inside
                  ? (incomplete ? 'Incomplete' : 'Inside')
                  : (incomplete ? 'Outside (incomplete)' : 'Outside')
              }
              return (
                <tr key={series.key}>
                  <td>{series.label}{unit && ` (${unit})`}</td>
                  <td className="num">{p ? fmt(p.fit) : '–'}</td>
                  <td className="num">{p?.pi ? `${fmt(p.pi[0])} to ${fmt(p.pi[1])}` : '–'}</td>
                  <td className="num">{c?.check ? `${fmt(c.check.interval[0])} to ${fmt(c.check.interval[1])}` : '–'}</td>
                  <td className="num">{c?.check ? `${fmt(c.check.observedMean)} (n = ${c.check.n})` : '–'}</td>
                  <td>{c?.error ?? verdict}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p>{confirmation.detail}</p>
    </>
  )
}

export function ReportPanel({ study, initialMode = 'full' }: { study: Study; initialMode?: ReportMode }) {
  const all = seriesList(study)
  const goals = goalsInUse(study).map((g) => g.series.key)
  const defaults = goals.length ? goals : all.filter((s) => s.stat !== 'cavity' && s.stat !== 'shotSd').map((s) => s.key)
  const [picked, setPicked] = useState<string[] | null>(null)
  const keys = picked ?? defaults
  const [include, setInclude] = useState({ plan: true, guide: true, runs: true, analysis: true, optimum: true, tolerances: true, qualification: true })
  const names = useMemo(() => factorNames(study), [study])
  const [printed] = useState(() => new Date().toLocaleDateString())
  const [mode, setMode] = useState<ReportMode>(initialMode)
  const summaryOnly = mode === 'summary'
  const setupOnly = mode === 'setup'
  const data = useMemo(() => dashboardData(study), [study])
  const confirmation = useMemo(() => confirmationStatus(study), [study])
  const modelAvailable = !!study.design && !data.stale && data.finished > 0
  const doe = data.doe
  const design = study.design
  const sheets = useMemo(() => workbook(study), [study])
  const toggle = (key: string) => setPicked(keys.includes(key) ? keys.filter((k) => k !== key) : all.map((s) => s.key).filter((k) => k === key || keys.includes(k)))

  return (
    <>
      <section className="card no-print">
        <div className="row spread">
          <h2>Report</h2>
          <div className="row">
            {doe && (
              <button className="btn" disabled={!study.runs.length} onClick={() => downloadBlob(toCsv(runTable(study)), 'text/csv;charset=utf-8', `${baseName(study)} runs.csv`)}>
                Download CSV
              </button>
            )}
            <button
              className="btn"
              disabled={!sheets.length}
              onClick={() => downloadBlob(buildXlsx(sheets) as Uint8Array<ArrayBuffer>, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `${baseName(study)}.xlsx`)}
            >
              Download Excel
            </button>
            <button className="btn primary" onClick={() => window.print()}>
              Print or save as PDF
            </button>
          </div>
        </div>
        <p className="muted small">
          {doe
            ? 'Excel includes the DOE run table, factors, process settings and completed molding studies. CSV lists the runs in order.'
            : 'The Excel workbook includes the completed molding studies and their recorded process settings.'}
        </p>
        <div className="segmented" role="group" aria-label="Report length">
          <button type="button" aria-pressed={mode === 'full'} className={mode === 'full' ? 'active' : ''} onClick={() => setMode('full')}>Full report</button>
          <button type="button" aria-pressed={summaryOnly} className={summaryOnly ? 'active' : ''} onClick={() => setMode('summary')}>Summary only</button>
          <button type="button" aria-pressed={setupOnly} className={setupOnly ? 'active' : ''} onClick={() => setMode('setup')}>Setup sheet</button>
        </div>
        {mode === 'full' && <fieldset className="field">
          <legend>Include in detailed report</legend>
          <div className="terms">
            {(
              [
                ['plan', 'Material and cycle plan'],
                ['guide', 'Molding studies'],
                ['runs', 'Run table'],
                ['analysis', 'Analysis'],
                ['optimum', 'Optimum and confirmation'],
                ['tolerances', 'Process tolerances'],
                ['qualification', 'Mold qualification'],
              ] as const
            )
              .filter(([k]) => doe || k === 'plan' || k === 'guide' || k === 'qualification')
              .map(([k, label]) => (
                <label key={k} className="check">
                  <input type="checkbox" checked={include[k]} onChange={(e) => setInclude({ ...include, [k]: e.target.checked })} />
                  {label}
                </label>
              ))}
          </div>
        </fieldset>}
        {mode === 'full' && doe && include.analysis && all.length > 0 && (
          <fieldset className="field">
            <legend>Responses to analyze</legend>
            <div className="terms">
              {all.map((s) => (
                <label key={s.key} className="check">
                  <input type="checkbox" checked={keys.includes(s.key)} onChange={() => toggle(s.key)} />
                  {s.label}
                </label>
              ))}
            </div>
          </fieldset>
        )}
      </section>

      {mode === 'full' && <nav className="report-links no-print" aria-label="Report sections">
        <a href="#report-overview">Overview</a>
        {include.plan && <a href="#report-plan">Material plan</a>}
        {include.guide && <a href="#report-studies">Studies</a>}
        {doe && include.runs && study.runs.length > 0 && <a href="#report-runs">Results</a>}
        {doe && include.analysis && <a href="#report-analysis">Analysis</a>}
        {doe && include.optimum && <a href="#report-optimum">Confirmation</a>}
        {doe && include.tolerances && <a href="#report-tolerances">Tolerances</a>}
        {include.qualification && <a href="#report-qualification">Qualification &amp; sign-off</a>}
      </nav>}
      {setupOnly ? (
        <SetupSheet study={study} />
      ) : (
      <article className="card report" id="report-overview">
        <ReportSummary study={study} data={data} confirmation={confirmation} printed={printed} />
        {!summaryOnly && (
          <>
            {study.machine && (
              <section className="report-section">
                <h2>Press and mold</h2>
                <p>
                  {study.machine.name || 'Unnamed press'}
                  {study.machine.pressureDisplay === 'hydraulic' ? ` · Hydraulic pressure${study.machine.intensificationRatio ? `, intensification ratio ${study.machine.intensificationRatio}` : ''}` : ''}
                  {study.machine.maxInjectionPressure ? ` · Max injection pressure ${formatValue(study.machine.maxInjectionPressure, 'pressure', study)}` : ''}
                  {study.machine.maxInjectionSpeed ? ` · Max injection speed ${formatValue(study.machine.maxInjectionSpeed, 'speed', study)}` : ''}
                  {study.machine.clampForce ? ` · Clamp ${formatValue(study.machine.clampForce, 'force', study)}` : ''}
                </p>
                <PressSizingChecks study={study} />
              </section>
            )}
            {study.material && <MaterialReport study={study} />}
            {include.plan && <MaterialPlan study={study} />}

            {include.guide && (
              <section className="report-section">
                <h2 id="report-studies" tabIndex={-1}>Molding studies</h2>
                <GuideReport study={study} doe={doe} />
              </section>
            )}

            {doe && (
              <>
                <section className="report-section">
                  <h2>Factors and responses</h2>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th />
                          <th>Factor</th>
                          <th className="num">Low</th>
                          <th className="num">High</th>
                          <th>Note</th>
                        </tr>
                      </thead>
                      <tbody>
                        {study.factors.map((f, j) => (
                          <tr key={f.id}>
                            <td>{LETTERS[j] ?? String(j + 1)}</td>
                            <td>{f.name}</td>
                            <td className="num">{formatValue(f.low, f.quantity, study)}</td>
                            <td className="num">{formatValue(f.high, f.quantity, study)}</td>
                            <td>{f.hardToChange ? 'Hard to change' : ''}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Response</th>
                          <th>Type</th>
                          <th>Unit</th>
                          <th>Measured</th>
                        </tr>
                      </thead>
                      <tbody>
                        {study.responses.map((r) => (
                          <tr key={r.id}>
                            <td>{r.name}</td>
                            <td>{KIND_LABEL[r.kind]}</td>
                            <td>{r.kind === 'passfail' ? `defective of ${r.shots}` : unitLabel(r.quantity, study.units) || '–'}</td>
                            <td>{r.perCavity && study.cavities > 1 ? 'Per cavity' : 'Per shot'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section className="report-section">
                  <h2>Design</h2>
                  <p>
                    {describeDesign(study)}. {data.finished} of {data.runs.length} active runs done
                    {design ? (design.randomize ? `, run in random order (seed ${design.seed}).` : ', run in standard order.') : '.'}
                  </p>
                  {(() => {
                    const customRuns = study.runs.filter((r) => !r.archived && r.kind === 'custom')
                    if (!customRuns.length) return null
                    return (
                      <p className="small">
                        Includes {customRuns.length} custom (non-planned) run{customRuns.length === 1 ? '' : 's'} ({study.analysis?.includeCustomRuns ? 'included in the model fit' : 'excluded from the model fit — validation check only'}).
                      </p>
                    )
                  })()}
                  {design?.type === 'fractional-factorial' && design.generators && (
                    <p className="small">
                      {design.stages?.some((s) => s.kind === 'foldover')
                        ? `Initial generators ${design.generators.join(', ')} (folded over in a later stage to clear aliases).`
                        : (
                            <>
                              Generators {design.generators.join(', ')}; defining relation I = {definingRelationNames(design.generators).join(' = ')}. Aliases:{' '}
                              {aliasStructure(design.factorIds.length, design.generators)
                                .filter((r) => r.aliases.length)
                                .map((r) => `${r.effect} = ${r.aliases.join(' = ')}`)
                                .join('; ')}
                              .
                            </>
                          )}
                    </p>
                  )}
                </section>
              </>
            )}

            {doe && include.runs && study.runs.length > 0 && (
              <section className="report-section">
                <h2 id="report-runs" tabIndex={-1}>Runs and results</h2>
                <RunTable study={study} />
              </section>
            )}

            {doe && include.analysis && (
              <section className="report-section">
                <h2 id="report-analysis" tabIndex={-1}>Analysis</h2>
                {!modelAvailable ? <p>Complete the current design and record runs before analysis.</p> : keys.length === 0 ? <p className="muted">No responses selected.</p> : all
                  .filter((s) => keys.includes(s.key))
                  .map((s) => (
                    <SeriesReport key={s.key} study={study} series={s} names={names} />
                  ))}
              </section>
            )}

            {doe && include.optimum && (
              <section className="report-section">
                <h2 id="report-optimum" tabIndex={-1}>Optimum and confirmation</h2>
                {modelAvailable ? <OptimumReport study={study} confirmation={confirmation} /> : <p>{confirmation.detail}</p>}
              </section>
            )}

            {doe && include.tolerances && (
              <section className="report-section">
                <h2 id="report-tolerances" tabIndex={-1}>Process tolerances and alarm limits</h2>
                {modelAvailable ? <TolerancesReport study={study} /> : <p>Process tolerances require a current design with measured results.</p>}
              </section>
            )}

            {include.qualification && (
              <section className="report-section">
                <h2 id="report-qualification" tabIndex={-1}>Mold qualification</h2>
                <QualificationReport study={study} />
              </section>
            )}
          </>
        )}
      </article>
      )}
    </>
  )
}

function MaterialReport({ study }: { study: Study }) {
  const m = study.material!
  const rows = materialRows(m, study)
  return (
    <section className="report-section">
      <h2>Material</h2>
      <p>
        {m.name || 'Unnamed resin'}
        {m.supplier ? ` · ${m.supplier}` : ''}
      </p>
      {rows.length > 0 && (
        <div className="table-wrap">
          <table>
            <caption>Datasheet values</caption>
            <tbody>
              {rows.map(([label, text]) => (
                <tr key={label}>
                  <td>{label}</td>
                  <td className="num">{text}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {m.notes && <p className="wrap">{m.notes}</p>}
      <MaterialChecks study={study} />
    </section>
  )
}

function GuideReport({ study, doe }: { study: Study; doe: boolean }) {
  const statuses = GUIDE_STUDIES.map((g) => ({ ...g, status: statusOf(study, g.key) }))
  const notDone = statuses.filter((g) => g.status !== 'done')
  return (
    <>
      <div className="table-wrap">
        <table className="report-study-list">
          <thead><tr><th>Study</th><th>Status</th><th>Findings and notes</th></tr></thead>
          <tbody>
            {statuses.map((g) => (
              <tr key={g.key}>
                <td>{g.title}</td>
                <td>
                  <span className={`status-tag ${g.status}`}>{g.status === 'done' ? 'Done' : g.status === 'skipped' ? 'Skipped' : 'Not done'}</span>
                </td>
                <td className="wrap">
                  {g.status === 'done' ? guideSummary(study, g.key) : ''}
                  {study.guide?.[g.key]?.notes ? ` ${study.guide[g.key]!.notes}` : ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <SettingsReport study={study} />
      {notDone.length > 0 && (
        <p className="banner info">
          {notDone.length} of {GUIDE_STUDIES.length} molding studies {notDone.length === 1 ? 'was' : 'were'} skipped or not done: {notDone.map((g) => g.title.toLowerCase()).join(', ')}.{' '}
          {doe ? 'The DOE results hold only for the process as it was run.' : 'The process has not been checked against what those studies would show.'}
        </p>
      )}
      <div className="charts report-study-plots">
        {statuses
          .filter((g) => g.status === 'done')
          .map((g) => (
            <div key={g.key}>
              <h3>{g.title}</h3>
              <GuideResult study={study} k={g.key} />
            </div>
          ))}
      </div>
    </>
  )
}

function RunTable({ study }: { study: Study }) {
  const [header, ...rows] = runTable(study)
  // Repeat run order across printed column groups. Sparse notes get their own table.
  const notes = header.length - 1
  const annotated = rows.filter((row) => row[notes])
  const groups: number[][] = []
  for (let start = 1; start < notes; start += 7) {
    groups.push([0, ...Array.from({ length: Math.min(7, notes - start) }, (_, i) => start + i)])
  }
  function table(columns: number[], caption?: string, records = rows) {
    return (
      <table className="data" key={columns[1]}>
        {caption && <caption>{caption}</caption>}
        <thead>
          <tr>{columns.map((j) => <th key={j}>{header[j]}</th>)}</tr>
        </thead>
        <tbody>
          {records.map((row, i) => (
            <tr key={i}>
              {columns.map((j) => (
                <td key={j} className={typeof row[j] === 'number' ? 'num' : j === row.length - 1 ? 'wrap' : undefined}>
                  {caption && typeof row[j] === 'number' ? Number(row[j].toPrecision(7)) : row[j] ?? ''}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    )
  }
  return (
    <>
      <div className="table-wrap no-print">{table(header.map((_, i) => i))}</div>
      <div className="print-only report-runs">
        <p className="small muted">Values are shown to seven significant digits. Use the spreadsheet for additional precision.</p>
        {groups.map((columns, i) => table(columns, groups.length > 1 ? `Run data · Part ${i + 1} of ${groups.length}` : 'Run data'))}
        {annotated.length > 0 && table([0, notes], 'Run notes and abort reasons', annotated)}
      </div>
    </>
  )
}
