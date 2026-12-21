import { Fragment, useMemo } from 'react'
import { buildSetupSheet } from '../study/setupSheet'
import type { Study, WaterLine } from '../study/schema'
import './setupSheet.css'

const HALF_LABEL: Record<WaterLine['half'], string> = {
  moving: 'Moving half',
  stationary: 'Stationary half',
  core: 'Core / slide',
  other: 'Other',
}

export function SetupSheet({ study }: { study: Study }) {
  const sheet = useMemo(() => buildSetupSheet(study), [study])
  const totalPages = sheet.hasBackPage ? 2 : 1
  const draft = sheet.status === 'draft'
  const badgeText = draft ? 'DRAFT — NOT RELEASED' : 'RELEASED'
  const badgeClass = draft ? 'ss-badge ss-badge-draft' : 'ss-badge ss-badge-released'
  const mat = sheet.material

  return (
    <div className="setup-sheet-wrap">
      {/* Page 1: Transferable Process Target Sheet */}
      <article className={`ss-page${draft ? ' ss-draft' : ''}`} aria-label="Setup sheet">
        <header className="ss-header">
          <div className="ss-header-left">
            <div className="ss-kicker">Process Development · Transferable Setup Target Sheet</div>
            <h1>{sheet.title}</h1>
            <p className="ss-meta">
              <strong>{sheet.cavitiesLabel}</strong>
              {sheet.shotVolume && <> · Shot volume <strong>{sheet.shotVolume}</strong></>}
              {sheet.cycleTime && <> · Target cycle <strong>{sheet.cycleTime}</strong></>}
              <> · Part units: <strong>{sheet.partUnitsLabel}</strong></>
              <> · Press readout: <strong>{sheet.pressReadoutLabel}</strong></>
            </p>
            <p className="ss-submeta">
              Developed on press: <strong>{sheet.pressName}</strong> · Updated {sheet.updatedDate}
            </p>
          </div>
          <div className="ss-header-right">
            <span className={badgeClass}>{badgeText}</span>
            {draft && sheet.draftReasons.length > 0 && (
              <span className="ss-draft-reasons">{sheet.draftReasons.join(' · ')}</span>
            )}
          </div>
        </header>

        {mat && (
          <section className="ss-material" aria-label="Material and drying">
            <div className="ss-mat-top">
              <div>
                <span className="ss-mat-label">Material:</span>{' '}
                <strong>{mat.name}</strong>
                {mat.supplier && <span className="ss-muted"> · {mat.supplier}</span>}
              </div>
              <div className="ss-mat-props">
                {[
                  mat.meltFlow && `MFR ${mat.meltFlow}`,
                  mat.shrinkage && `Shrinkage ${mat.shrinkage}`,
                  mat.maxRegrind && `Max regrind ${mat.maxRegrind}`,
                ].filter(Boolean).join(' · ')}
              </div>
            </div>
            {(mat.dryTemp || mat.dryTime || mat.maxMoisture || mat.maxResidence) && (
              <div className="ss-mat-grid">
                {mat.dryTemp && <div><span>Drying temp:</span> <strong>{mat.dryTemp}</strong></div>}
                {mat.dryTime && <div><span>Drying time:</span> <strong>{mat.dryTime}</strong></div>}
                {mat.maxMoisture && <div><span>Max moisture:</span> <strong>{mat.maxMoisture}</strong></div>}
                {mat.maxResidence && <div><span>Max residence:</span> <strong>{mat.maxResidence}</strong></div>}
              </div>
            )}
            {(mat.notes || mat.meltRange || mat.moldRange) && (
              <p className="ss-mat-note">
                {mat.notes && <><em>Note:</em> {mat.notes} </>}
                {(mat.meltRange || mat.moldRange) && (
                  <>
                    Datasheet
                    {mat.meltRange && ` melt ${mat.meltRange}`}
                    {mat.meltRange && mat.moldRange && ' ·'}
                    {mat.moldRange && ` mold ${mat.moldRange}`}.
                  </>
                )}
              </p>
            )}
          </section>
        )}

        <section className="ss-params" aria-label="Target process parameters and limits">
          <div className="ss-section-head">
            <h2>Target Process Parameters &amp; Limits</h2>
            {sheet.toleranceSummary && <span className="ss-tol-note">DOE tolerances: <strong>{sheet.toleranceSummary}</strong></span>}
          </div>
          {sheet.groups.length === 0 ? (
            <p className="ss-empty">No process parameters have been recorded yet.</p>
          ) : (
            <div className="table-wrap">
              <table className="ss-table">
                <thead>
                  <tr>
                    <th style={{ width: '28%' }}>Parameter</th>
                    <th className="num" style={{ width: '14%' }}>Target</th>
                    <th className="num" style={{ width: '19%' }}>Operating Limit</th>
                    <th className="num" style={{ width: '19%' }}>Alarm Limit</th>
                    <th style={{ width: '20%' }}>Source</th>
                  </tr>
                </thead>
                <tbody>
                  {sheet.groups.map((grp) => (
                    <Fragment key={grp.key}>
                      <tr className="ss-group-row">
                        <td colSpan={5}>{grp.title}</td>
                      </tr>
                      {grp.rows.map((row) => (
                        <tr key={row.id} className={row.shifted ? 'ss-shifted' : undefined}>
                          <td>
                            <strong className={row.sourceKind !== 'setting' ? 'ss-key-param' : undefined}>{row.label}</strong>
                            {row.sublabel && <span className="ss-sublabel"> {row.sublabel}</span>}
                          </td>
                          <td className="num ss-target">{row.target}</td>
                          <td className="num">
                            {row.limit}
                            {row.limitNote && <span className="ss-limit-note">{row.limitNote}</span>}
                          </td>
                          <td className="num ss-dim">{row.alarm}</td>
                          <td>
                            <span className={`ss-source ss-source-${row.sourceKind}`}>{row.source}</span>
                            {row.note && <span className="ss-row-note">{row.note}</span>}
                          </td>
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="ss-footnote">
            {sheet.groups.some((grp) => grp.rows.some((r) => r.shifted))
              ? 'Shaded rows highlight parameters where the finalized DOE or later study recommendation shifted from earlier study settings. '
              : ''}
            Barrel/nozzle setpoints remain as recorded on the reference press — re-verify actual melt temp by air shot when transferring presses.
          </p>
        </section>

        {sheet.notes.length > 0 && (
          <section className="ss-notes" aria-label="Transfer and limit notes">
            <strong>Transfer &amp; Limit Notes:</strong>
            <ul>
              {sheet.notes.map((n, i) => <li key={i}>{n}</li>)}
            </ul>
          </section>
        )}

        {(sheet.specs.length > 0 || sheet.benchmarks.length > 0) && (
          <section className="ss-bottom-grid" aria-label="Part acceptance and transfer benchmarks">
            {sheet.specs.length > 0 && (
              <div>
                <h2 className="ss-mini-head">
                  Part Acceptance Targets <span>({study.cavities === 1 ? 'single cavity' : 'all cavities'})</span>
                </h2>
                <table className="ss-table">
                  <thead>
                    <tr>
                      <th>Response</th>
                      <th className="num">Target</th>
                      <th className="num">Spec Low–High</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sheet.specs.map((sp) => (
                      <tr key={sp.label}>
                        <td><strong>{sp.label}</strong></td>
                        <td className="num ss-bold">{sp.target}</td>
                        <td className="num">{sp.spec}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {sheet.benchmarks.length > 0 && (
              <div>
                <h2 className="ss-mini-head">
                  Transfer Benchmarks <span>(verify on new press)</span>
                </h2>
                <table className="ss-table">
                  <thead>
                    <tr>
                      <th>Benchmark</th>
                      <th className="num">Value</th>
                      <th>Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sheet.benchmarks.map((b) => (
                      <tr key={b.label}>
                        <td><strong>{b.label}</strong></td>
                        <td className="num ss-bold">{b.value}</td>
                        <td className="ss-muted-sm">{b.note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        <footer className="ss-footer">
          <div>
            {sheet.signOff ? (
              <>
                <strong>Release sign-off:</strong> {sheet.signOff.approvedBy} · {sheet.signOff.date}
                {sheet.signOff.notes && <span className="ss-signoff-note">{sheet.signOff.notes}</span>}
              </>
            ) : (
              <>
                <strong>Release sign-off:</strong> Pending — do not use for released production
              </>
            )}
          </div>
          <div className="ss-footer-right">
            <span>Read-only process target sheet</span>
            <strong className="no-print">Page 1 of {totalPages}</strong>
          </div>
        </footer>
      </article>

      {/* Page 2: Water Lines & Diagram (only when present) */}
      {sheet.hasBackPage && (
        <article className={`ss-page ss-page-2${draft ? ' ss-draft' : ''}`} aria-label="Water lines and diagram">
          <header className="ss-header ss-header-p2">
            <div className="ss-header-left">
              <div className="ss-kicker">Process Development · Back Page Attachment</div>
              <h1 className="ss-h1-p2">{sheet.title} — Water Lines &amp; Diagram</h1>
            </div>
            <div className="ss-header-right">
              <span className={badgeClass}>{badgeText}</span>
            </div>
          </header>

          {sheet.waterDiagram && (
            <div className="ss-diagram-box">
              <img src={sheet.waterDiagram} alt="Water-line routing diagram" />
            </div>
          )}

          {sheet.tempMapTarget && (
            <p className="ss-diagram-caption">Mold surface temp target: <strong>{sheet.tempMapTarget}</strong></p>
          )}

          {sheet.waterLines.length > 0 && (
            <section aria-label="Water line routing">
              <table className="ss-table">
                <thead>
                  <tr>
                    <th>Half</th>
                    <th>Circuit</th>
                    <th>Port In</th>
                    <th>Port Out</th>
                    <th className="num">Flow Rate</th>
                    <th className="num">Supply Temp</th>
                  </tr>
                </thead>
                <tbody>
                  {sheet.waterLines.map((w) => (
                    <tr key={w.id}>
                      <td>{HALF_LABEL[w.half]}</td>
                      <td><strong>{w.circuit}</strong></td>
                      <td>{w.portIn}</td>
                      <td>{w.portOut}</td>
                      <td className="num">{w.flow}</td>
                      <td className="num">{w.supplyTemp}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          <footer className="ss-footer ss-footer-p2">
            <span>{sheet.title}</span>
            <strong className="no-print">Page 2 of 2</strong>
          </footer>
        </article>
      )}
    </div>
  )
}
