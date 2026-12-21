import { useRef, useState } from 'react'
import type { AnalysisView } from './AnalyzePanel'
import type { SectionId } from '../app/sections'
import {
  compressImageToDataUrl,
  dataUrlBytes,
  DEFAULT_TEMP_SPREAD_C,
  defaultChecklist,
  evaluateTempMap,
  finalProcessSheet,
  flowFromDisplay,
  flowToDisplay,
  flowUnit,
  qualificationFlow,
} from '../study/qualification'
import { newId, type MoldTempPoint, type Qualification, type QualificationChecklistItem, type Study, type WaterLine } from '../study/schema'
import { deltaToDisplay, unitLabel } from '../study/units'
import type { Workspace } from '../study/useWorkspace'
import { fmt } from './chartUtils'
import { formatValue } from './format'
import { NumberField } from './NumberField'

const HALF_LABEL: Record<WaterLine['half'], string> = {
  moving: 'Moving half',
  stationary: 'Stationary half',
  core: 'Core / slide',
  other: 'Other',
}

const FLOW_STATUS_LABEL = { done: 'Done', 'in-progress': 'In progress', open: 'Open' } as const
const FLOW_STATUS_CLASS = { done: 'done', 'in-progress': 'open', open: 'skipped' } as const

function patchQual(ws: Workspace, change: (q: Qualification) => Qualification) {
  ws.update((s) => ({ ...s, qualification: change(s.qualification ?? {}) }))
}

function ProcessSheetView({ study }: { study: Study }) {
  const sheet = finalProcessSheet(study)
  return (
    <div className="table-wrap">
      <table>
        <caption>
          One-page process sheet{sheet.sourceStudy ? ` (settings from ${sheet.sourceStudy})` : ''}
        </caption>
        <tbody>
          <tr>
            <td>Study / mold</td>
            <td>{study.name || 'Untitled study'}</td>
          </tr>
          {study.machine && (
            <tr>
              <td>Press</td>
              <td>{study.machine.name || 'Unnamed press'}</td>
            </tr>
          )}
          {study.material && (
            <tr>
              <td>Material</td>
              <td>
                {study.material.name}
                {study.material.supplier ? ` · ${study.material.supplier}` : ''}
              </td>
            </tr>
          )}
          {study.cycleTime !== undefined && (
            <tr>
              <td>Cycle time</td>
              <td className="num">{formatValue(study.cycleTime, 'time', study)}</td>
            </tr>
          )}
          {study.shotVolume !== undefined && (
            <tr>
              <td>Shot volume</td>
              <td className="num">{formatValue(study.shotVolume, 'volume', study)}</td>
            </tr>
          )}
          {sheet.settings.map((s) => (
            <tr key={s.key}>
              <td>{s.label}</td>
              <td className="num">{formatValue(s.value, s.quantity, study)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {sheet.tolerances && sheet.tolerances.factors.length > 0 && (
        <table style={{ marginTop: '0.75rem' }}>
          <caption>
            Process tolerances &amp; alarm limits ({sheet.tolerances.basis}, alarms at {Math.round(sheet.tolerances.alarmFraction * 100)}%)
          </caption>
          <thead>
            <tr>
              <th>Factor</th>
              <th className="num">Setpoint</th>
              <th className="num">Tolerance</th>
              <th className="num">Alarm limits</th>
            </tr>
          </thead>
          <tbody>
            {sheet.tolerances.factors.map((ft) => (
              <tr key={ft.factor.id}>
                <td>{ft.factor.name}</td>
                <td className="num">{formatValue(ft.setpoint, ft.factor.quantity, study)}</td>
                <td className="num">
                  {formatValue(ft.low, ft.factor.quantity, study, false)} to {formatValue(ft.high, ft.factor.quantity, study)}
                </td>
                <td className="num">
                  {formatValue(ft.alarmLow, ft.factor.quantity, study, false)} to {formatValue(ft.alarmHigh, ft.factor.quantity, study)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

export function QualificationReport({ study }: { study: Study }) {
  const q = study.qualification
  const flow = qualificationFlow(study)
  const tempMap = evaluateTempMap(study)
  const checklist = q?.checklist ?? []
  const waterLines = q?.waterLines ?? []
  const tUnit = unitLabel('temperature', study.units)

  return (
    <>
      <div className="table-wrap">
        <table>
          <caption>Qualification flow</caption>
          <tbody>
            {flow.map((step) => (
              <tr key={step.id}>
                <td>{step.label}</td>
                <td>
                  <span className={`status-tag ${FLOW_STATUS_CLASS[step.status]}`}>{FLOW_STATUS_LABEL[step.status]}</span>
                </td>
                <td>{step.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ProcessSheetView study={study} />

      {checklist.length > 0 && (
        <div className="table-wrap">
          <table>
            <caption>Qualification checklist</caption>
            <thead>
              <tr>
                <th>Status</th>
                <th>Item</th>
                <th>Date</th>
                <th>Initials</th>
              </tr>
            </thead>
            <tbody>
              {checklist.map((item) => (
                <tr key={item.id}>
                  <td>{item.done ? '✓' : '○'}</td>
                  <td>{item.label}</td>
                  <td>{item.date ?? ''}</td>
                  <td>{item.initials ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {(waterLines.length > 0 || q?.waterDiagram) && (
        <div>
          <h3>Water lines</h3>
          {waterLines.length > 0 && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Half</th>
                    <th>Circuit</th>
                    <th>In</th>
                    <th>Out</th>
                    <th className="num">Flow rate ({flowUnit(study.units)})</th>
                    <th className="num">Supply temp</th>
                  </tr>
                </thead>
                <tbody>
                  {waterLines.map((w) => (
                    <tr key={w.id}>
                      <td>{HALF_LABEL[w.half]}</td>
                      <td>{w.circuit}</td>
                      <td>{w.portIn}</td>
                      <td>{w.portOut}</td>
                      <td className="num">{w.flowRate !== undefined ? fmt(flowToDisplay(w.flowRate, study.units)) : '–'}</td>
                      <td className="num">{w.supplyTemp !== undefined ? formatValue(w.supplyTemp, 'temperature', study) : '–'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {q?.waterDiagram && <img src={q.waterDiagram} alt="Water-line diagram" style={{ maxWidth: '100%', height: 'auto', marginTop: '0.5rem' }} />}
        </div>
      )}

      {tempMap.rows.length > 0 && (
        <div className="table-wrap">
          <table>
            <caption>
              Mold temperature map{tempMap.setpoint !== null ? ` (target ${formatValue(tempMap.setpoint, 'temperature', study)} ± ${fmt(deltaToDisplay(tempMap.spread, 'temperature', study.units))} ${tUnit})` : ''}
            </caption>
            <thead>
              <tr>
                <th>Half</th>
                <th>Location</th>
                <th className="num">Measured</th>
                <th className="num">Δ</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {tempMap.rows.map((r) => (
                <tr key={r.id} className={r.outOfSpec ? 'warn' : undefined}>
                  <td>{r.half === 'moving' ? 'Moving half' : 'Stationary half'}</td>
                  <td>{r.location}</td>
                  <td className="num">{r.measured !== null ? formatValue(r.measured, 'temperature', study) : '–'}</td>
                  <td className="num">{r.delta !== null ? `${fmt(deltaToDisplay(r.delta, 'temperature', study.units))} ${tUnit}` : '–'}</td>
                  <td>{r.outOfSpec ? 'Outside spread' : r.measured !== null ? 'OK' : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {q?.signOff && (q.signOff.approvedBy || q.signOff.date || q.signOff.notes) && (
        <p className="small">
          <strong>Sign-off:</strong> {q.signOff.approvedBy || 'Pending'}
          {q.signOff.date ? ` · ${q.signOff.date}` : ''}
          {q.signOff.notes ? ` · ${q.signOff.notes}` : ''}
        </p>
      )}
    </>
  )
}

export function QualificationPanel({ ws, study, go, openSetupSheet }: { ws: Workspace; study: Study; go?: (id: SectionId, view?: AnalysisView) => void; openSetupSheet?: () => void }) {
  const q = study.qualification ?? {}
  const flow = qualificationFlow(study)
  const checklist = q.checklist ?? []
  const waterLines = q.waterLines ?? []
  const tempPoints = q.tempPoints ?? []
  const tempMap = evaluateTempMap(study)
  const fileRef = useRef<HTMLInputElement>(null)
  const [imgError, setImgError] = useState<string | null>(null)
  const tUnit = unitLabel('temperature', study.units)

  const setChecklist = (next: QualificationChecklistItem[]) => patchQual(ws, (cur) => ({ ...cur, checklist: next }))
  const updateItem = (id: string, patch: Partial<QualificationChecklistItem>) =>
    setChecklist(checklist.map((i) => (i.id === id ? { ...i, ...patch } : i)))

  const setWaterLines = (next: WaterLine[]) => patchQual(ws, (cur) => ({ ...cur, waterLines: next }))
  const updateWater = (id: string, patch: Partial<WaterLine>) => setWaterLines(waterLines.map((w) => (w.id === id ? { ...w, ...patch } : w)))

  const setTempPoints = (next: MoldTempPoint[]) => patchQual(ws, (cur) => ({ ...cur, tempPoints: next }))
  const updatePoint = (id: string, patch: Partial<MoldTempPoint>) => setTempPoints(tempPoints.map((p) => (p.id === id ? { ...p, ...patch } : p)))

  const onDiagramFile = async (file: File) => {
    setImgError(null)
    try {
      const dataUrl = await compressImageToDataUrl(file)
      patchQual(ws, (cur) => ({ ...cur, waterDiagram: dataUrl }))
    } catch (e) {
      setImgError(e instanceof Error ? e.message : 'Could not process image.')
    }
  }

  return (
    <>
      <section className="card">
        <h2>Qualification flow</h2>
        <p className="muted small">Live status pulled from the study file (Kulkarni Ch. 10, p269–277).</p>
        <div className="table-wrap">
          <table>
            <tbody>
              {flow.map((step) => (
                <tr key={step.id}>
                  <td>
                    {go && step.target !== 'qualification' ? (
                      <button type="button" className="link" onClick={() => go(step.target, step.id === 'tolerances' ? 'tolerances' : step.id === 'doe' ? 'confirm' : undefined)}>
                        {step.label}
                      </button>
                    ) : (
                      step.label
                    )}
                  </td>
                  <td>
                    <span className={`status-tag ${FLOW_STATUS_CLASS[step.status]}`}>{FLOW_STATUS_LABEL[step.status]}</span>
                  </td>
                  <td>{step.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <div className="row spread">
          <h2>Checklist &amp; sign-off</h2>
          <div className="row">
            {checklist.length === 0 && (
              <button type="button" className="btn" onClick={() => setChecklist(defaultChecklist())}>
                Load Kulkarni checklist
              </button>
            )}
            <button type="button" className="btn" onClick={() => setChecklist([...checklist, { id: newId(), label: 'New checklist item', done: false }])}>
              + Add item
            </button>
          </div>
        </div>
        {checklist.length === 0 ? (
          <p className="muted small">Load the default Kulkarni Ch. 10 checklist or add your own items.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Done</th>
                  <th>Item</th>
                  <th>Date</th>
                  <th>Initials</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {checklist.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <input type="checkbox" checked={item.done} aria-label={`Done: ${item.label}`} onChange={(e) => updateItem(item.id, { done: e.target.checked })} />
                    </td>
                    <td>
                      <input value={item.label} onChange={(e) => updateItem(item.id, { label: e.target.value })} style={{ width: '100%' }} />
                    </td>
                    <td>
                      <input type="date" value={item.date ?? ''} onChange={(e) => updateItem(item.id, { date: e.target.value || undefined })} />
                    </td>
                    <td>
                      <input value={item.initials ?? ''} placeholder="NM" style={{ width: '4.5rem' }} onChange={(e) => updateItem(item.id, { initials: e.target.value || undefined })} />
                    </td>
                    <td>
                      <button type="button" className="link danger" onClick={() => setChecklist(checklist.filter((x) => x.id !== item.id))}>
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="grid" style={{ marginTop: '0.75rem' }}>
          <label className="field">
            <span>Approved by</span>
            <input
              value={q.signOff?.approvedBy ?? ''}
              placeholder="Engineer name"
              onChange={(e) => patchQual(ws, (cur) => ({ ...cur, signOff: { ...(cur.signOff ?? {}), approvedBy: e.target.value || undefined } }))}
            />
          </label>
          <label className="field">
            <span>Approval date</span>
            <input
              type="date"
              value={q.signOff?.date ?? ''}
              onChange={(e) => patchQual(ws, (cur) => ({ ...cur, signOff: { ...(cur.signOff ?? {}), date: e.target.value || undefined } }))}
            />
          </label>
          <label className="field">
            <span>Sign-off notes</span>
            <input
              value={q.signOff?.notes ?? ''}
              placeholder="Release conditions, follow-ups…"
              onChange={(e) => patchQual(ws, (cur) => ({ ...cur, signOff: { ...(cur.signOff ?? {}), notes: e.target.value || undefined } }))}
            />
          </label>
        </div>
      </section>

      <section className="card sheet">
        <div className="row spread">
          <h2>One-page process sheet</h2>
          <div className="row no-print">
            {openSetupSheet && (
              <button type="button" className="btn primary" onClick={openSetupSheet}>
                Open setup sheet →
              </button>
            )}
            <button type="button" className="btn" onClick={() => window.print()}>
              Print process sheet
            </button>
          </div>
        </div>
        <ProcessSheetView study={study} />
      </section>

      <section className="card">
        <div className="row spread">
          <h2>Water lines</h2>
          <button
            type="button"
            className="btn"
            onClick={() =>
              setWaterLines([...waterLines, { id: newId(), half: 'moving', circuit: `C${waterLines.length + 1}`, portIn: '', portOut: '' }])
            }
          >
            + Add circuit
          </button>
        </div>
        {waterLines.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Mold half</th>
                  <th>Circuit</th>
                  <th>In</th>
                  <th>Out</th>
                  <th>Flow rate ({flowUnit(study.units)})</th>
                  <th>Supply temp ({tUnit})</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {waterLines.map((w) => (
                  <tr key={w.id}>
                    <td>
                      <select value={w.half} onChange={(e) => updateWater(w.id, { half: e.target.value as WaterLine['half'] })}>
                        <option value="moving">Moving half</option>
                        <option value="stationary">Stationary half</option>
                        <option value="core">Core / slide</option>
                        <option value="other">Other</option>
                      </select>
                    </td>
                    <td>
                      <input value={w.circuit} style={{ width: '5rem' }} onChange={(e) => updateWater(w.id, { circuit: e.target.value })} />
                    </td>
                    <td>
                      <input value={w.portIn} style={{ width: '5rem' }} onChange={(e) => updateWater(w.id, { portIn: e.target.value })} />
                    </td>
                    <td>
                      <input value={w.portOut} style={{ width: '5rem' }} onChange={(e) => updateWater(w.id, { portOut: e.target.value })} />
                    </td>
                    <td>
                      <NumberField label={`Flow rate ${w.circuit}`} value={w.flowRate !== undefined ? Number(flowToDisplay(w.flowRate, study.units).toPrecision(6)) : undefined}
                        quantity="none"
                        units="metric"
                        min={0}
                        onChange={(v) => updateWater(w.id, { flowRate: v !== undefined ? flowFromDisplay(v, study.units) : undefined })}
                      />
                    </td>
                    <td>
                      <NumberField label={`Supply temp ${w.circuit}`} value={w.supplyTemp} quantity="temperature" units={study.units} onChange={(v) => updateWater(w.id, { supplyTemp: v })} />
                    </td>
                    <td>
                      <button type="button" className="link danger" onClick={() => setWaterLines(waterLines.filter((x) => x.id !== w.id))}>
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="row" style={{ marginTop: '0.75rem' }}>
          <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
            {q.waterDiagram ? 'Replace diagram image…' : 'Upload diagram image…'}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void onDiagramFile(f)
              e.target.value = ''
            }}
          />
          {q.waterDiagram && (
            <>
              <span className="muted small">{Math.round(dataUrlBytes(q.waterDiagram) / 1024)} KB compressed JPEG</span>
              <button type="button" className="link danger" onClick={() => patchQual(ws, (cur) => ({ ...cur, waterDiagram: undefined }))}>
                Remove diagram
              </button>
            </>
          )}
        </div>
        {imgError && <p className="warn small">{imgError}</p>}
        {q.waterDiagram && <img src={q.waterDiagram} alt="Water-line diagram" style={{ maxWidth: '100%', height: 'auto', marginTop: '0.5rem' }} />}
      </section>

      <section className="card">
        <div className="row spread">
          <h2>Mold temperature map</h2>
          <button
            type="button"
            className="btn"
            onClick={() =>
              setTempPoints([...tempPoints, { id: newId(), half: 'moving', location: `Point ${tempPoints.length + 1}`, measured: null }])
            }
          >
            + Add point
          </button>
        </div>
        <div className="grid">
          <NumberField
            label="Target setpoint"
            value={q.tempSetpoint ?? tempMap.setpoint ?? undefined}
            quantity="temperature"
            units={study.units}
            onChange={(v) => patchQual(ws, (cur) => ({ ...cur, tempSetpoint: v }))}
          />
          <NumberField
            label={`Allowed ± spread (${tUnit})`}
            value={deltaToDisplay(q.tempSpread ?? DEFAULT_TEMP_SPREAD_C, 'temperature', study.units)}
            quantity="none"
            units="metric"
            min={0.1}
            onChange={(v) => {
              if (v === undefined || v <= 0) return
              const metricSpread = study.units === 'metric' || tUnit === '°F' ? (v * 5) / 9 : v
              patchQual(ws, (cur) => ({ ...cur, tempSpread: metricSpread }))
            }}
          />
        </div>
        {tempMap.flaggedCount > 0 && (
          <p className="warn small">
            {tempMap.flaggedCount} measurement{tempMap.flaggedCount === 1 ? ' is' : 's are'} outside ±{fmt(deltaToDisplay(tempMap.spread, 'temperature', study.units))} {tUnit} of the setpoint.
          </p>
        )}
        {tempPoints.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Half</th>
                  <th>Location</th>
                  <th>Measured ({tUnit})</th>
                  <th className="num">Δ</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {tempPoints.map((pt, i) => {
                  const ev = tempMap.rows[i]
                  return (
                    <tr key={pt.id} className={ev?.outOfSpec ? 'warn' : undefined}>
                      <td>
                        <select value={pt.half} onChange={(e) => updatePoint(pt.id, { half: e.target.value as MoldTempPoint['half'] })}>
                          <option value="moving">Moving half</option>
                          <option value="stationary">Stationary half</option>
                        </select>
                      </td>
                      <td>
                        <input value={pt.location} onChange={(e) => updatePoint(pt.id, { location: e.target.value })} />
                      </td>
                      <td>
                        <NumberField label={`Measured ${pt.location}`} value={pt.measured ?? undefined} quantity="temperature" units={study.units} onChange={(v) => updatePoint(pt.id, { measured: v ?? null })} />
                      </td>
                      <td className="num">{ev?.delta !== null && ev?.delta !== undefined ? `${fmt(deltaToDisplay(ev.delta, 'temperature', study.units))} ${tUnit}` : '–'}</td>
                      <td>{ev?.outOfSpec ? 'Outside spread' : pt.measured !== null ? 'OK' : '–'}</td>
                      <td>
                        <button type="button" className="link danger" onClick={() => setTempPoints(tempPoints.filter((x) => x.id !== pt.id))}>
                          Remove
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {go && (
        <div className="row">
          <button className="btn primary" onClick={() => go('report')}>Next: Report →</button>
        </div>
      )}
    </>
  )
}
