import { useState } from 'react'
import type { SectionId } from '../app/sections'
import { createCustomRun, defaultCustomBlock, designIsStale } from '../study/design'
import { checkMachineLimits } from '../study/presets'
import type { Response, Run, Study } from '../study/schema'
import { cyclesBetweenShots, discardGuidance, effectiveShotsPerRun, meansFromShotGrid, missingValues, responseUsesShots, setShotValues, withinRunSd } from '../study/shots'
import { toDisplay, unitLabel } from '../study/units'
import type { Workspace } from '../study/useWorkspace'
import { fmt } from './chartUtils'
import { useDialog } from './dialogContext'
import { formatValue } from './format'
import { MeasurementReview } from './MeasurementReview'
import { useReadingAttributes } from './readingContext'
import { readingId, runChecks } from './measurementChecks'
import { NumberField } from './NumberField'
import { PressBar } from './PressBar'
import { usePressEntry, type PressMode } from './pressEntry'
import { useStepHeading } from './useStepHeading'

const STATUS_LABEL: Record<Run['status'], string> = { pending: 'To do', done: 'Done', aborted: 'Aborted' }

function byOrder(study: Study): Run[] {
  return [...study.runs].sort((a, b) => a.order - b.order)
}

function updateRun(ws: Workspace, id: string, patch: Partial<Run>) {
  const updatedAt = new Date().toISOString()
  ws.update((s) => ({ ...s, runs: s.runs.map((r) => (r.id === id ? { ...r, ...patch, updatedAt } : r)) }))
}

function RunSheet({ study, onOpen, onAddCustom }: { study: Study; onOpen: (id: string) => void; onAddCustom?: () => void }) {
  const runs = byOrder(study)
  const blocks = new Set(runs.map((r) => r.block)).size > 1
  const plots = runs.some((r) => r.wholePlot)
  const stages = runs.some((r) => (r.stage ?? 1) > 1)
  const done = runs.filter((r) => r.status === 'done').length
  const [printed] = useState(() => new Date().toLocaleDateString())
  const canAddCustom = Boolean(study.design) && !designIsStale(study)
  const shotsPerRun = effectiveShotsPerRun(study)
  const shotsToCollect = study.design?.shotsToCollect
  const freshCycles = cyclesBetweenShots(study)
  return (
    <section className="card sheet">
      <div className="row spread">
        <h2>Run sheet</h2>
        <div className="row no-print">
          <span className="muted">
            {done} of {runs.length} done
          </span>
          {onAddCustom && canAddCustom && (
            <button className="btn" onClick={onAddCustom}>
              + Add custom run
            </button>
          )}
          <button className="btn" onClick={() => window.print()}>
            Print
          </button>
        </div>
      </div>
      {(shotsPerRun > 1 || shotsToCollect !== undefined) && (
        <p className="muted small">
          {shotsToCollect !== undefined ? `Collect ${shotsToCollect} shots, measure ${shotsPerRun} per run.` : `Measure ${shotsPerRun} shots per run.`}
          {freshCycles !== null ? ` For fresh melt between kept shots, leave ${freshCycles} cycles (Johnson eq. 9.1).` : ''}
        </p>
      )}
      <p className="print-only">
        {study.name}
        {study.machine?.name ? ` · ${study.machine.name}` : ''} · printed {printed}
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Run</th>
              {stages && <th>Stage</th>}
              {blocks && <th>Block</th>}
              {plots && <th>Whole plot</th>}
              {study.factors.map((f) => (
                <th key={f.id}>
                  {f.name}
                  {unitLabel(f.quantity, study.units) && <span className="unit"> ({unitLabel(f.quantity, study.units)})</span>}
                  {f.hardToChange && <span className="tag">HTC</span>}
                </th>
              ))}
              <th>Discard</th>
              <th className="no-print">Status</th>
              <th className="print-only">Results</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r, i) => {
              const discard = discardGuidance(study, r, i > 0 ? runs[i - 1] : null)
              return (
                <tr key={r.id} className={r.archived ? `${r.status} archived` : r.status}>
                  <td>
                    <button className="link no-print" onClick={() => onOpen(r.id)}>
                      {r.order}
                    </button>
                    <span className="print-only">{r.order}</span>
                    {r.kind === 'custom' && <span className="tag">Custom</span>}
                  </td>
                  {stages && <td>{r.stage ?? 1}</td>}
                  {blocks && <td>{r.block}</td>}
                  {plots && <td>{r.wholePlot}</td>}
                  {study.factors.map((f) => (
                    <td key={f.id} className="num">
                      {r.settings[f.id] === undefined ? '–' : formatValue(r.settings[f.id], f.quantity, study, false)}
                    </td>
                  ))}
                  <td className="small">{discard.label}</td>
                  <td className="no-print">
                    {STATUS_LABEL[r.status]}
                    {r.archived && <span className="tag">Earlier region</span>}
                  </td>
                  <td className="print-only write-in" />
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function ResponseInputs({ study, run, resp, ws, locked }: { locked: boolean; study: Study; run: Run; resp: Response; ws: Workspace }) {
  const attributes = useReadingAttributes()
  const values = run.results[resp.id] ?? []
  const nCav = values.length || (resp.perCavity ? study.cavities : 1)
  const useGrid = responseUsesShots(resp) && (effectiveShotsPerRun(study) > 1 || Boolean(run.shotValues?.[resp.id]))

  if (useGrid) {
    const grid =
      run.shotValues?.[resp.id] ??
      Array.from({ length: effectiveShotsPerRun(study) }, (_, s) => Array.from({ length: nCav }, (_, c) => (s === 0 ? (values[c] ?? null) : null)))
    const setCell = (shot: number, cav: number, v: number | undefined) => {
      const nextGrid = grid.map((row, s) => {
        const padded = Array.from({ length: nCav }, (_, c) => row[c] ?? null)
        if (s === shot) padded[cav] = v === undefined ? null : v
        return padded
      })
      const updated = setShotValues(run, resp.id, nextGrid, nCav)
      updateRun(ws, run.id, { shotValues: updated.shotValues, results: updated.results })
    }
    const addShot = () => {
      const nextGrid = [...grid, Array.from({ length: nCav }, () => null)]
      const updated = setShotValues(run, resp.id, nextGrid, nCav)
      updateRun(ws, run.id, { shotValues: updated.shotValues, results: updated.results })
    }
    const means = meansFromShotGrid(grid, nCav)
    const sd = withinRunSd(grid)
    const q = resp.kind === 'continuous' ? resp.quantity : 'none'
    const unit = unitLabel(q, study.units)
    const showVal = (v: number | null) => (v === null ? '–' : fmt(toDisplay(v, q, study.units)))
    const showSd = (v: number | null) => (v === null ? '–' : fmt(toDisplay(v, q, study.units) - toDisplay(0, q, study.units)))

    return (
      <fieldset className="response" data-response={resp.name} disabled={locked}>
        <legend>
          {resp.name}
          {unit && <span className="muted small"> ({unit})</span>}
          {resp.kind === 'rating' && <span className="muted small"> · 1 (none) to 5 (severe)</span>}
        </legend>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Shot</th>
                {Array.from({ length: nCav }, (_, c) => (
                  <th key={c}>{nCav > 1 ? `Cavity ${c + 1}` : resp.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {grid.map((row, s) => (
                <tr key={s}>
                  <td>Shot {s + 1}</td>
                  {Array.from({ length: nCav }, (_, c) => {
                    const v = row[c] ?? null
                    return (
                      <td key={c}>
                        {resp.kind === 'rating' ? (
                          <div {...attributes(readingId(resp.id, s, c))} className="segmented" role="group" aria-label={`Shot ${s + 1}${nCav > 1 ? ` cavity ${c + 1}` : ''}`}>
                            {[1, 2, 3, 4, 5].map((n) => (
                              <button key={n} className={v === n ? 'active' : ''} aria-pressed={v === n} onClick={() => setCell(s, c, v === n ? undefined : n)}>
                                {n}
                              </button>
                            ))}
                          </div>
                        ) : (
                          <NumberField reading={readingId(resp.id, s, c)} hideLabel label={`Shot ${s + 1}${nCav > 1 ? ` cavity ${c + 1}` : ''}`} value={v ?? undefined} quantity={q} units={study.units} min={0} onChange={(x) => setCell(s, c, x)} />
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th>Mean</th>
                {means.map((m, c) => (
                  <td key={c} className="num">
                    {showVal(m)}
                  </td>
                ))}
              </tr>
              <tr>
                <th>Shot SD</th>
                <td colSpan={nCav} className="num">
                  {showSd(sd)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
        <div className="row">
          <button type="button" className="btn" onClick={addShot}>
            + Add shot
          </button>
        </div>
      </fieldset>
    )
  }

  const set = (i: number, v: number | undefined) => {
    const next = [...values]
    next[i] = v === undefined ? null : v
    updateRun(ws, run.id, { results: { ...run.results, [resp.id]: next } })
  }
  const label = (i: number) => (values.length > 1 ? `Cavity ${i + 1}` : resp.name)
  return (
    <fieldset className="response" data-response={resp.name} disabled={locked}>
      <legend>
        {resp.name}
        {resp.kind === 'rating' && <span className="muted small"> · 1 (none) to 5 (severe)</span>}
        {resp.kind === 'passfail' && <span className="muted small"> · defective shots out of {resp.shots}</span>}
      </legend>
      <div className="grid">
        {values.map((v, i) =>
          resp.kind === 'rating' ? (
            <div key={i} className="field">
              <span>{label(i)}</span>
              <div {...attributes(readingId(resp.id, 0, i))} className="segmented" role="group" aria-label={label(i)}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} className={v === n ? 'active' : ''} aria-pressed={v === n} onClick={() => set(i, v === n ? undefined : n)}>
                    {n}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <NumberField
              key={i}
              reading={readingId(resp.id, 0, i)}
              label={label(i)}
              value={v ?? undefined}
              quantity={resp.kind === 'continuous' ? resp.quantity : 'none'}
              units={study.units}
              min={0}
              integer={resp.kind === 'passfail'}
              onChange={(x) => set(i, resp.kind === 'passfail' && x !== undefined ? Math.min(resp.shots ?? Infinity, Math.max(0, Math.round(x))) : x)}
            />
          ),
        )}
      </div>
    </fieldset>
  )
}

function RunMode({ study, ws, runId, onSelect, onClose, press }: { press: PressMode; study: Study; ws: Workspace; runId: string; onSelect: (id: string) => void; onClose: () => void }) {
  const runs = byOrder(study).filter((r) => !press.active || !r.archived)
  const idx = Math.max(0, runs.findIndex((r) => r.id === runId))
  const run = runs[idx]
  const heading = useStepHeading(run.id, press.active)
  const checks = runChecks(study, run)
  const { reading, check, entryProps } = usePressEntry(press.active, checks)
  const locked = press.active && run.status !== 'pending'
  const canPress = !run.archived && !designIsStale(study) && study.responses.length > 0
  const prev = idx > 0 ? runs[idx - 1] : null
  const [shots, setShots] = useState<Record<string, number>>({})
  const dialog = useDialog()
  const shotCount = shots[run.id] ?? 0
  const missing = missingValues(run, study)
  const goTo = (i: number) => runs[i] && onSelect(runs[i].id)

  const reopen = () => updateRun(ws, run.id, { status: 'pending', abortReason: undefined })
  const finish = async () => {
    if (missing > 0) {
      const ok = await dialog.confirm({
        title: `Finish run ${run.order}`,
        message: `${missing} value${missing === 1 ? ' is' : 's are'} still blank. Mark this run done anyway?`,
        confirmLabel: 'Mark done',
      })
      if (!ok) return
    }
    updateRun(ws, run.id, { status: 'done' })
    const next = runs.slice(idx + 1).find((r) => r.status === 'pending') ?? runs.find((r) => r.status === 'pending' && r.id !== run.id)
    if (next) onSelect(next.id)
  }

  const title = (
    <div>
      <h2 ref={heading} tabIndex={-1}>
        Run {run.order} <span className="muted">{press.active && idx + 1 !== run.order ? `· ${idx + 1} of ${runs.length}` : `of ${runs.length}`}</span>
      </h2>
      <span className="muted small">
        {run.block && new Set(runs.map((r) => r.block)).size > 1 ? `Block ${run.block} · ` : ''}
        {run.wholePlot ? `Whole plot ${run.wholePlot} · ` : ''}
        {run.kind === 'custom' ? 'Custom run · ' : run.kind === 'center' ? 'Center point · ' : run.kind === 'axial' ? 'Axial point · ' : ''}
        {STATUS_LABEL[run.status]}
      </span>
    </div>
  )
  const setpoints = (
    <div className="setpoints">
      {study.factors.map((f) => {
        const value = run.settings[f.id]
        const before = prev?.settings[f.id]
        const changed = before !== undefined && Math.abs(before - value) > 1e-9
        return (
          <div key={f.id} className={changed ? 'setpoint changed' : 'setpoint'}>
            <span className="small">
              {f.name}
              {f.hardToChange && <span className="tag">HTC</span>}
            </span>
            <strong>{formatValue(value, f.quantity, study)}</strong>
            <span className="small muted">{prev ? (changed ? `was ${formatValue(before!, f.quantity, study)}` : 'no change') : 'first run'}</span>
          </div>
        )
      })}
    </div>
  )

  return (
    <section className="card runmode" {...entryProps}>
      {press.active ? (
        <PressBar check={check} reading={reading} title={title} exit={press.toggle} jumpLabel={locked ? undefined : missing ? `Next blank (${missing})` : 'Review entries'}>
          {setpoints}
        </PressBar>
      ) : (
        <>
          <div className="row spread">
            {title}
            <div className="row">
              {canPress && <button className="btn" onClick={press.toggle}>Press mode</button>}
              <button className="btn" onClick={onClose}>Run sheet</button>
            </div>
          </div>
          {setpoints}
        </>
      )}

      {locked && (
        <div className="banner info run-locked">
          <span>Reopen this run to edit its readings.</span>
          <button className="btn" onClick={reopen}>Reopen run</button>
        </div>
      )}
      {!locked && (
        <div className="row shot-counter">
          <span>
            Shots since setting change: <strong>{shotCount}</strong>
          </span>
          <button className="btn" onClick={() => setShots((s) => ({ ...s, [run.id]: shotCount + 1 }))}>
            +1 shot
          </button>
          <button className="link" onClick={() => setShots((s) => ({ ...s, [run.id]: 0 }))}>
            Reset
          </button>
          <span className="muted small">
            Discard: <strong>{discardGuidance(study, run, prev).label}</strong>.
            {study.design?.shotsToCollect !== undefined
              ? ` Collect ${study.design.shotsToCollect}, measure ${effectiveShotsPerRun(study)}.`
              : effectiveShotsPerRun(study) > 1
                ? ` Measure ${effectiveShotsPerRun(study)} shots.`
                : ''}
            {cyclesBetweenShots(study) !== null ? ` Leave ${cyclesBetweenShots(study)} cycles between kept shots for fresh melt.` : ''}
          </span>
        </div>
      )}

      {study.responses.length === 0 && <p className="muted">No responses defined. Add them on the Design tab.</p>}
      <MeasurementReview key={run.id} checks={checks} notes={run.notes} onNotes={locked ? undefined : (notes) => updateRun(ws, run.id, { notes })}>
        {study.responses.map((resp) => (
          <ResponseInputs locked={locked} key={resp.id} study={study} run={run} resp={resp} ws={ws} />
        ))}
      </MeasurementReview>

      <label className="field">
        <span>Notes</span>
        <textarea rows={2} disabled={locked} value={run.notes} onChange={(e) => updateRun(ws, run.id, { notes: e.target.value })} placeholder="Anything unusual: alarms, short shots on startup, material lot change…" />
      </label>

      {run.status === 'aborted' && <p className="warn">Aborted: {run.abortReason || 'no reason given'}</p>}

      <div className="row spread">
        <div className="row">
          <button className="btn" disabled={idx === 0} onClick={() => goTo(idx - 1)}>
            ← Previous
          </button>
          <button className="btn" disabled={idx === runs.length - 1} onClick={() => goTo(idx + 1)}>
            Next →
          </button>
        </div>
        {!locked && (
          <div className="row">
            {!press.active && run.kind === 'custom' && (
              <button
                className="btn danger"
                onClick={async () => {
                  const ok = await dialog.confirm({
                    title: `Remove custom run ${run.order}`,
                    message: 'Remove this custom run and its recorded results?',
                    confirmLabel: 'Remove run',
                    danger: true,
                  })
                  if (!ok) return
                  ws.update((s) => ({ ...s, runs: s.runs.filter((r) => r.id !== run.id) }))
                  onClose()
                }}
              >
                Remove run
              </button>
            )}
            {run.status !== 'pending' ? (
              <button className="btn" onClick={reopen}>
                Reopen run
              </button>
            ) : (
              <button
                className="btn danger"
                onClick={async () => {
                  const reason = await dialog.prompt({
                    title: 'Abort run',
                    message: `Record why run ${run.order} could not be completed.`,
                    label: 'Reason',
                    placeholder: 'e.g. heater fault, short shot, material out',
                    confirmLabel: 'Abort run',
                    danger: true,
                  })
                  if (reason !== null) updateRun(ws, run.id, { status: 'aborted', abortReason: reason })
                }}
              >
                Abort run
              </button>
            )}
            {run.status !== 'done' && (
              <button className="btn primary" onClick={finish}>
                Done, next run
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

function AddCustomRunCard({
  study,
  ws,
  onAdded,
  onCancel,
}: {
  study: Study
  ws: Workspace
  onAdded: (id: string) => void
  onCancel: () => void
}) {
  const factors = (study.design?.factorIds ?? []).map((id) => study.factors.find((f) => f.id === id)!)
  const [settings, setSettings] = useState<Record<string, number>>(() => Object.fromEntries(factors.map((f) => [f.id, (f.low + f.high) / 2])))
  const [block, setBlock] = useState(() => defaultCustomBlock(study))
  const [notes, setNotes] = useState('')
  const [groupHtc, setGroupHtc] = useState(true)

  const htcFactors = factors.filter((f) => f.hardToChange)
  const matchingHtcRun =
    htcFactors.length > 0
      ? study.runs.find(
          (r) =>
            !r.archived &&
            r.kind === 'custom' &&
            r.wholePlot !== undefined &&
            htcFactors.every((f) => r.settings[f.id] !== undefined && Math.abs(r.settings[f.id] - settings[f.id]) <= 1e-9),
        )
      : undefined
  const outOfRange = factors.filter((f) => settings[f.id] < f.low - 1e-9 || settings[f.id] > f.high + 1e-9)
  const violations = checkMachineLimits(factors, settings, study.machine, study.projectedArea)

  const submit = () => {
    const run = createCustomRun(
      study,
      settings,
      {
        block,
        wholePlot: matchingHtcRun && groupHtc ? matchingHtcRun.wholePlot : undefined,
        notes: notes.trim(),
      },
    )
    ws.update((s) => ({ ...s, runs: [...s.runs, run] }))
    onAdded(run.id)
  }

  return (
    <section className="card no-print">
      <div className="row spread">
        <h2>Add custom run</h2>
        <button className="link" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <p className="muted small">
        Record a condition run before or outside the DOE plan. By default it is checked against the DOE model without altering the fit; you can optionally include it on the Analyze tab.
      </p>
      <div className="grid">
        {factors.map((f) => (
          <NumberField
            key={f.id}
            label={f.name}
            value={settings[f.id]}
            quantity={f.quantity}
            units={study.units}
            onChange={(v) => v !== undefined && setSettings((prev) => ({ ...prev, [f.id]: v }))}
          />
        ))}
        <NumberField
          label="Block"
          value={block}
          quantity="none"
          units="metric"
          min={1}
          integer
          onChange={(v) => v !== undefined && v >= 1 && setBlock(Math.round(v))}
        />
      </div>
      <p className="muted small">Put pre-DOE or different-day runs in their own block so shift or material-lot drift doesn’t bias effects.</p>
      {htcFactors.length > 0 &&
        (matchingHtcRun ? (
          <label className="check">
            <input type="checkbox" checked={groupHtc} onChange={(e) => setGroupHtc(e.target.checked)} />
            Group with custom run {matchingHtcRun.order} (whole plot {matchingHtcRun.wholePlot})
          </label>
        ) : (
          <p className="muted small">Hard-to-change factors are present: this run will be placed in its own whole plot.</p>
        ))}
      {outOfRange.length > 0 && (
        <p className="warn small">
          Outside the DOE low/high range for {outOfRange.map((f) => f.name).join(', ')}.
        </p>
      )}
      {violations.length > 0 && (
        <ul className="notes warn small">
          {violations.map((v, i) => {
            const q = v.limitName === 'clampForce' ? 'force' : factors.find((f) => f.id === v.factorId)!.quantity
            return (
              <li key={i}>
                {v.limitName === 'clampForce'
                  ? `${v.factorName} needs clamp force ${formatValue(v.value, q, study)} (limit ${formatValue(v.limit, q, study)}).`
                  : `${v.factorName} ${formatValue(v.value, q, study)} exceeds press limit ${formatValue(v.limit, q, study)}.`}
              </li>
            )
          })}
        </ul>
      )}
      <label className="field">
        <span>Notes</span>
        <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Pre-DOE baseline shot or molding study point" />
      </label>
      <div className="row">
        <button className="btn primary" onClick={submit}>
          Add & enter results
        </button>
      </div>
    </section>
  )
}

export function RunPanel({ ws, study, go, initialRun, press }: { press: PressMode; ws: Workspace; study: Study; go: (id: SectionId) => void; initialRun?: string }) {
  const [openRun, setOpenRun] = useState<string | null>(initialRun ?? null)
  const [addingCustom, setAddingCustom] = useState(false)
  if (study.runs.length === 0) {
    return (
      <section className="card">
        <h2>Run</h2>
        <p className="muted">No runs yet. Create them on the Design tab.</p>
      </section>
    )
  }
  const firstPending = byOrder(study).find((r) => !r.archived && r.status === 'pending')
  const visibleRuns = press.active ? study.runs.filter((r) => !r.archived) : study.runs
  if (openRun && visibleRuns.some((r) => r.id === openRun)) {
    return <RunMode press={press} study={study} ws={ws} runId={openRun} onSelect={setOpenRun} onClose={() => setOpenRun(null)} />
  }
  return (
    <>
      <section className="card no-print">
        <div className="row spread">
          <p>{firstPending ? `Next up: run ${firstPending.order}.` : 'All runs are finished. Save the study file and analyze.'}</p>
          {firstPending && (
            <div className="row">
              <button className="btn primary" onClick={() => setOpenRun(firstPending.id)}>Start run mode</button>
              {!designIsStale(study) && study.responses.length > 0 && (
                <button className="btn" onClick={() => { setOpenRun(firstPending.id); press.toggle() }}>Press mode</button>
              )}
            </div>
          )}
          {!firstPending && (
            <div className="row">
              <button className="btn" onClick={ws.saveFile}>Save study file</button>
              <button className="btn primary" onClick={() => go('analyze')}>Analyze results →</button>
            </div>
          )}
        </div>
        <p className="muted small">Run mode shows one run per screen. Use Technician handoff on the dashboard to prepare a press copy or return results.</p>
      </section>
      {addingCustom && (
        <AddCustomRunCard
          study={study}
          ws={ws}
          onAdded={(id) => {
            setAddingCustom(false)
            setOpenRun(id)
          }}
          onCancel={() => setAddingCustom(false)}
        />
      )}
      <RunSheet study={study} onOpen={setOpenRun} onAddCustom={addingCustom ? undefined : () => setAddingCustom(true)} />
    </>
  )
}
