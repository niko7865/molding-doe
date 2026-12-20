import { useMemo, useState } from 'react'
import type { SectionId } from '../app/sections'
import { aliasStructure, baselineCapability, DEFAULT_ALPHA, definingRelationNames, designModelTerms, designPower, LETTERS, newSeed, requiredReplicates, requiredRuns } from '../stats'
import { applyDesign, choiceKey, defaultDraft, describeDesign, designChoices, designIsStale, hasResults, previewDesign, syncResults, type DesignDraft } from '../study/design'
import { FACTOR_PRESETS, factorFromPreset } from '../study/presets'
import { newId, type Factor, type Response, type Study } from '../study/schema'
import { deltaToDisplay, fromDisplay, toDisplay, unitLabel, type Quantity } from '../study/units'
import type { Workspace } from '../study/useWorkspace'
import { fmt } from './chartUtils'
import { useDialog } from './dialogContext'
import { formatValue } from './format'
import { GrowthCard } from './GrowthCard'
import { NumberField } from './NumberField'

const QUANTITIES: { value: Quantity; label: string }[] = [
  { value: 'temperature', label: 'Temperature' },
  { value: 'pressure', label: 'Pressure' },
  { value: 'speed', label: 'Speed' },
  { value: 'time', label: 'Time' },
  { value: 'volume', label: 'Volume' },
  { value: 'force', label: 'Force' },
  { value: 'rotation', label: 'Screw speed' },
  { value: 'mass', label: 'Mass' },
  { value: 'length', label: 'Length' },
  { value: 'area', label: 'Area' },
  { value: 'none', label: 'No unit' },
]

function FactorsCard({ study, ws }: { study: Study; ws: Workspace }) {
  const [preset, setPreset] = useState('')
  const used = new Set(study.factors.map((f) => f.preset))
  const setFactors = (factors: Factor[]) => ws.update((s) => ({ ...s, factors }))
  const patch = (id: string, p: Partial<Factor>) => setFactors(study.factors.map((f) => (f.id === id ? { ...f, ...p } : f)))

  return (
    <section className="card">
      <h2>Factors</h2>
      <p className="muted small">The settings you will change. Low and high are the levels coded −1 and +1.</p>
      {study.factors.length === 0 && <p className="muted">No factors yet. Add the settings you want to study.</p>}
      {study.factors.map((f, j) => (
        <div key={f.id} className="factor-row">
          <span className="letter" aria-hidden>
            {LETTERS[j] ?? String(j + 1)}
          </span>
          <label className="field grow">
            <span>Name</span>
            <input value={f.name} onChange={(e) => patch(f.id, { name: e.target.value })} />
          </label>
          {!f.preset && (
            <label className="field">
              <span>Unit</span>
              <select value={f.quantity} onChange={(e) => patch(f.id, { quantity: e.target.value as Quantity })}>
                {QUANTITIES.map((q) => (
                  <option key={q.value} value={q.value}>
                    {q.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <NumberField label="Low" value={f.low} quantity={f.quantity} units={study.units} onChange={(v) => v !== undefined && patch(f.id, { low: v })} />
          <NumberField label="High" value={f.high} quantity={f.quantity} units={study.units} onChange={(v) => v !== undefined && patch(f.id, { high: v })} />
          <label className="check">
            <input type="checkbox" checked={f.hardToChange} onChange={(e) => patch(f.id, { hardToChange: e.target.checked })} />
            Hard to change
          </label>
          <button className="link danger" onClick={() => setFactors(study.factors.filter((x) => x.id !== f.id))}>
            Remove
          </button>
          {f.low >= f.high && <p className="warn small full">Low must be below high.</p>}
        </div>
      ))}
      <div className="row">
        <label className="field">
          <span>Add a factor</span>
          <select value={preset} onChange={(e) => setPreset(e.target.value)}>
            <option value="">Choose…</option>
            {FACTOR_PRESETS.filter((p) => !used.has(p.key)).map((p) => (
              <option key={p.key} value={p.key}>
                {p.name}
              </option>
            ))}
            <option value="custom">Custom factor</option>
          </select>
        </label>
        <button
          className="btn"
          disabled={!preset}
          onClick={() => {
            const f: Factor =
              preset === 'custom'
                ? { id: newId(), name: `Factor ${LETTERS[study.factors.length] ?? String(study.factors.length + 1)}`, quantity: 'none', low: 0, high: 1, hardToChange: false }
                : factorFromPreset(preset)
            setFactors([...study.factors, f])
            setPreset('')
          }}
        >
          Add
        </button>
      </div>
      <p className="muted small">Mark a factor hard to change (mold or melt temperature, usually) to keep its runs together. The analysis then uses a REML split-plot mixed model.</p>
    </section>
  )
}

function ResponsesCard({ study, ws }: { study: Study; ws: Workspace }) {
  const setResponses = (responses: Response[]) => ws.update((s) => syncResults({ ...s, responses }))
  const patch = (id: string, p: Partial<Response>) => setResponses(study.responses.map((r) => (r.id === id ? { ...r, ...p } : r)))
  return (
    <section className="card">
      <h2>Responses</h2>
      <p className="muted small">What you will measure on each run. Per-cavity responses are analyzed as the cavity mean and the spread across cavities.</p>
      {study.responses.map((r) => (
        <div key={r.id}>
          <div className="factor-row">
            <label className="field grow">
              <span>Name</span>
              <input value={r.name} onChange={(e) => patch(r.id, { name: e.target.value })} />
            </label>
            <label className="field">
              <span>Kind</span>
              <select
                value={r.kind}
                onChange={(e) => {
                  const kind = e.target.value as Response['kind']
                  patch(r.id, { kind, quantity: kind === 'continuous' ? r.quantity : 'none', shots: kind === 'passfail' ? (r.shots ?? 10) : undefined })
                }}
              >
                <option value="continuous">Measurement</option>
                <option value="rating">Defect rating 1–5</option>
                <option value="passfail">Defective count</option>
              </select>
            </label>
            {r.kind === 'continuous' && (
              <label className="field">
                <span>Unit</span>
                <select value={r.quantity} onChange={(e) => patch(r.id, { quantity: e.target.value as Quantity })}>
                  {QUANTITIES.map((q) => (
                    <option key={q.value} value={q.value}>
                      {q.label}
                      {q.value !== 'none' ? ` (${unitLabel(q.value, study.units)})` : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {r.kind === 'passfail' && (
              <NumberField label="Shots inspected" value={r.shots} quantity="none" units="metric" min={1} integer onChange={(v) => v && v >= 1 && patch(r.id, { shots: Math.round(v) })} />
            )}
            <label className="check">
              <input type="checkbox" checked={r.perCavity} disabled={study.cavities === 1} onChange={(e) => patch(r.id, { perCavity: e.target.checked })} />
              Per cavity
            </label>
            {r.kind === 'continuous' && (
              <label className="check" title="Press-monitored output (e.g. peak pressure, cushion, fill time) used for monitoring limits">
                <input type="checkbox" checked={Boolean(r.monitored)} onChange={(e) => patch(r.id, { monitored: e.target.checked || undefined })} />
                Monitored
              </label>
            )}
            <button className="link danger" onClick={() => setResponses(study.responses.filter((x) => x.id !== r.id))}>
              Remove
            </button>
          </div>
          {r.kind === 'continuous' && (
            <div className="row" style={{ marginBottom: '0.75rem' }}>
              <NumberField label="Spec low (optional)" value={r.specLow} quantity={r.quantity} units={study.units} onChange={(v) => patch(r.id, { specLow: v })} />
              <NumberField label="Target (optional)" value={r.target} quantity={r.quantity} units={study.units} onChange={(v) => patch(r.id, { target: v })} />
              <NumberField label="Spec high (optional)" value={r.specHigh} quantity={r.quantity} units={study.units} onChange={(v) => patch(r.id, { specHigh: v })} />
            </div>
          )}
        </div>
      ))}
      <div className="row">
        <button
          className="btn"
          onClick={() =>
            setResponses([...study.responses, { id: newId(), name: study.responses.length ? 'New response' : 'Part weight', kind: 'continuous', quantity: study.responses.length ? 'length' : 'mass', perCavity: study.cavities > 1 }])
          }
        >
          Add response
        </button>
      </div>
    </section>
  )
}

function DesignCard({ study, ws, go }: { study: Study; ws: Workspace; go?: (id: SectionId) => void }) {
  const k = study.factors.length
  const dialog = useDialog()
  const choices = useMemo(() => designChoices(k), [k])
  const [draft, setDraft] = useState<DesignDraft>(() => (study.design && study.design.factorIds.length === k ? study.design : defaultDraft(k)))
  const [draftK, setDraftK] = useState(k)
  const [created, setCreated] = useState<{ key: string; count: number; replaced: boolean } | null>(null)
  if (draftK !== k) {
    setDraftK(k)
    setDraft((d) =>
      choiceKey(d, k)
        ? d
        : { ...defaultDraft(k), centerPoints: d.centerPoints, replicates: d.replicates, shotsPerRun: d.shotsPerRun, shotsToCollect: d.shotsToCollect, randomize: d.randomize, seed: d.seed },
    )
  }
  const set = (p: Partial<DesignDraft>) => setDraft((d) => ({ ...d, ...p }))
  const draftSignature = JSON.stringify({
    type: draft.type,
    generators: draft.generators,
    pbRuns: draft.pbRuns,
    alpha: draft.alpha,
    centerPoints: draft.centerPoints,
    replicates: draft.replicates,
    shotsPerRun: draft.shotsPerRun ?? 1,
    shotsToCollect: draft.shotsToCollect,
    blocking: draft.blocking,
    randomize: draft.randomize,
    seed: draft.seed,
    factors: study.factors.map((f) => [f.id, f.low, f.high, f.hardToChange]),
  })

  const invalid = study.factors.find((f) => f.low >= f.high)
  let preview: ReturnType<typeof previewDesign> | null = null
  let error: string | null = null
  if (k < 2) error = 'Add at least two factors.'
  else if (invalid) error = `Fix the range of ${invalid.name}: low must be below high.`
  else if (!choiceKey(draft, k)) error = 'Pick a design.'
  else {
    try {
      preview = previewDesign(study, draft)
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    }
  }

  const twoLevel = draft.type === 'full-factorial' || draft.type === 'fractional-factorial'
  const blockingKinds: { value: DesignDraft['blocking']['kind']; label: string }[] = [
    { value: 'none', label: 'No blocks' },
    { value: 'replicates', label: 'One block per replicate' },
    ...(twoLevel ? [{ value: 'confound' as const, label: 'Split into blocks' }] : []),
    ...(draft.type === 'central-composite' ? [{ value: 'axial' as const, label: 'Factorial and axial runs in separate blocks' }] : []),
  ]

  const create = async () => {
    if (!preview) return
    if (hasResults(study)) {
      const ok = await dialog.confirm({
        title: 'Replace existing runs',
        message: 'This replaces the current runs, including results already entered. Save a copy of the study file first if you need them. Continue?',
        confirmLabel: 'Replace runs',
        danger: true,
      })
      if (!ok) return
    }
    const p = preview
    const replaced = study.runs.length > 0
    ws.update((s) => applyDesign(s, draft, p))
    setCreated({ key: draftSignature, count: p.runs.length, replaced })
  }

  return (
    <section className="card">
      <h2>Design</h2>
      {study.design && <p className="muted small">Current design: {describeDesign(study)}.</p>}
      {k >= 2 && (
        <fieldset className="choices">
          <legend className="sr-only">Design type</legend>
          {choices.map((c) => (
            <label key={c.key} className={choiceKey(draft, k) === c.key ? 'choice active' : 'choice'}>
              <input type="radio" name="design" checked={choiceKey(draft, k) === c.key} onChange={() => set({ ...c.draft, generators: c.draft.generators, pbRuns: c.draft.pbRuns, alpha: c.draft.alpha, blocking: { kind: 'none' } })} />
              <span>
                <strong>{c.label}</strong> · {c.runs} runs
                <br />
                <span className="muted small">{c.purpose}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}

      <div className="grid">
        <NumberField label="Center points per block" value={draft.centerPoints} quantity="none" units="metric" min={0} integer onChange={(v) => v !== undefined && v >= 0 && set({ centerPoints: Math.round(v) })} />
        <div>
          <NumberField label="Replicates" value={draft.replicates} quantity="none" units="metric" min={1} integer onChange={(v) => v !== undefined && v >= 1 && set({ replicates: Math.round(v) })} />
          <p className="muted small">True repeat runs after resetting the press.</p>
        </div>
        <div>
          <NumberField label="Shots per run" value={draft.shotsPerRun ?? 1} quantity="none" units="metric" min={1} integer onChange={(v) => v !== undefined && v >= 1 && set({ shotsPerRun: Math.round(v) })} />
          <p className="muted small">Consecutive shots measured per run (repetitions, averaged).</p>
        </div>
        <NumberField
          label="Shots to collect"
          value={draft.shotsToCollect ?? Math.max(draft.shotsPerRun ?? 1, 5)}
          quantity="none"
          units="metric"
          min={1}
          integer
          onChange={(v) => v !== undefined && v >= 1 && set({ shotsToCollect: Math.round(v) })}
        />
        <label className="field">
          <span>Blocks</span>
          <select value={draft.blocking.kind} onChange={(e) => set({ blocking: { kind: e.target.value as DesignDraft['blocking']['kind'], blocks: e.target.value === 'confound' ? 2 : undefined } })}>
            {blockingKinds.map((b) => (
              <option key={b.value} value={b.value}>
                {b.label}
              </option>
            ))}
          </select>
        </label>
        {draft.blocking.kind === 'confound' && (
          <label className="field">
            <span>Number of blocks</span>
            <select value={draft.blocking.blocks ?? 2} onChange={(e) => set({ blocking: { kind: 'confound', blocks: Number(e.target.value) } })}>
              <option value={2}>2</option>
              <option value={4}>4</option>
            </select>
          </label>
        )}
      </div>
      {draft.replicates === 1 && (
        <p className="muted small">
          {(draft.shotsPerRun ?? 1) > 1
            ? 'Repetitions are averaged; the error estimate comes from unused model terms, so borderline effects deserve a confirmation run.'
            : 'Unreplicated (1 replicate): the error estimate comes from center points or unused model terms, so borderline effects deserve a confirmation run.'}
        </p>
      )}
      <div className="row">
        <label className="check">
          <input type="checkbox" checked={draft.randomize} onChange={(e) => set({ randomize: e.target.checked })} />
          Randomize run order
        </label>
        {draft.randomize && (
          <>
            <span className="muted small">Seed {draft.seed}</span>
            <button className="link" onClick={() => set({ seed: newSeed() })}>
              New random order
            </button>
          </>
        )}
      </div>

      {error && <p className="warn">{error}</p>}
      {preview && (
        <div className="preview">
          <p>
            <strong>{preview.runs.length} runs</strong>
            {new Set(preview.runs.map((r) => r.block)).size > 1 && ` in ${new Set(preview.runs.map((r) => r.block)).size} blocks`}
            {preview.runs.some((r) => r.wholePlot) && `, ${new Set(preview.runs.map((r) => r.wholePlot)).size} whole plots`}
            {preview.built.blockConfounding.length > 0 && <span className="muted"> · blocks confounded with {preview.built.blockConfounding.join(', ')}</span>}
          </p>
          {preview.built.warnings.map((w) => (
            <p key={w} className="warn small">
              {w}
            </p>
          ))}
          {preview.beyondRange.length > 0 && (
            <p className="warn small">
              Axial runs go beyond the low/high levels of {preview.beyondRange.join(', ')}. Check those settings are safe, or choose the face-centered design.
            </p>
          )}
          {preview.violations.length > 0 && (
            <div className="warn small">
              <p>
                {preview.violations.length} run{preview.violations.length === 1 ? '' : 's'} exceed the press limits:
              </p>
              <ul>
                {preview.violations.slice(0, 5).map((v) => (
                  <li key={v.order}>
                    Run {v.order}:{' '}
                    {v.items
                      .map((i) => {
                        const q = i.limitName === 'clampForce' ? 'force' : study.factors.find((f) => f.id === i.factorId)!.quantity
                        return i.limitName === 'clampForce'
                          ? `${i.factorName} needs clamp force ${formatValue(i.value, q, study)} (limit ${formatValue(i.limit, q, study)})`
                          : `${i.factorName} ${formatValue(i.value, q, study)} (limit ${formatValue(i.limit, q, study)})`
                      })
                      .join('; ')}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {draft.type === 'fractional-factorial' && draft.generators && (
            <details>
              <summary>Alias structure</summary>
              <p className="small">
                Generators {draft.generators.join(', ')} · defining relation I = {definingRelationNames(draft.generators).join(' = ')}
              </p>
              <ul className="small mono">
                {aliasStructure(k, draft.generators).map((r) => (
                  <li key={r.effect}>
                    {r.effect}
                    {r.aliases.length ? ` = ${r.aliases.join(' = ')}` : ''}
                  </li>
                ))}
              </ul>
              <p className="muted small">Letters follow the factor order above. Interactions of four or more factors are not shown.</p>
            </details>
          )}
          <div className="row">
            {created && created.key === draftSignature && go ? (
              <button className="btn primary" onClick={() => go('run')}>
                Go to run
              </button>
            ) : (
              <button className="btn primary" onClick={create}>
                {study.runs.length ? 'Replace runs with this design' : 'Create runs'}
              </button>
            )}
            {created && created.key === draftSignature && (
              <span className="small" role="status">
                ✓ {created.replaced ? `Replaced with ${created.count} runs.` : `Created ${created.count} runs.`}
              </span>
            )}
          </div>
        </div>
      )}
      {preview && (
        <SampleSizeSection
          study={study}
          ws={ws}
          replicates={draft.replicates}
          coded={preview.runs.map((r) => r.coded ?? [])}
          modelTerms={designModelTerms(draft.type, k)}
        />
      )}
    </section>
  )
}

function SampleSizeSection({
  study,
  ws,
  replicates,
  coded,
  modelTerms,
}: {
  study: Study
  ws: Workspace
  replicates: number
  /** Coded settings of every planned run (all replicates, center points included). */
  coded: number[][]
  modelTerms: number
}) {
  const continuous = study.responses.filter((r) => r.kind === 'continuous')
  const defaultResp = continuous.find((r) => r.specLow !== undefined && r.specHigh !== undefined) ?? continuous[0]
  const [respId, setRespId] = useState<string>(() => defaultResp?.id ?? '')
  const resp = continuous.find((r) => r.id === respId) ?? defaultResp
  const [alpha, setAlpha] = useState<number>(DEFAULT_ALPHA)
  const [tolOverride, setTolOverride] = useState<number | undefined>(undefined)
  const [deltaOverride, setDeltaOverride] = useState<number | undefined>(undefined)
  const [sdOverride, setSdOverride] = useState<number | undefined>(undefined)
  const [baselineText, setBaselineText] = useState<Record<string, string>>({})

  if (!resp) return null

  const unit = unitLabel(resp.quantity, study.units)
  const specLowDisp = resp.specLow !== undefined ? toDisplay(resp.specLow, resp.quantity, study.units) : undefined
  const specHighDisp = resp.specHigh !== undefined ? toDisplay(resp.specHigh, resp.quantity, study.units) : undefined
  const defaultTol = resp.specLow !== undefined && resp.specHigh !== undefined && resp.specHigh > resp.specLow ? deltaToDisplay(resp.specHigh - resp.specLow, resp.quantity, study.units) : undefined
  const tolerance = tolOverride ?? defaultTol
  const delta = deltaOverride ?? (tolerance !== undefined && tolerance > 0 ? tolerance * 0.2 : undefined)

  const savedBaseline = study.baseline?.[resp.id]
  const baselineDisplay = savedBaseline ? savedBaseline.map((v) => toDisplay(v, resp.quantity, study.units)) : []
  const cap = baselineCapability(baselineDisplay, { low: specLowDisp, high: specHighDisp })
  const sd = sdOverride ?? cap?.sd
  const d = delta !== undefined && sd !== undefined && sd > 0 ? delta / sd : 0

  const currentRuns = coded.length
  const runsPerReplicate = Math.round(coded.length / Math.max(1, replicates))
  const currentPower = d > 0 ? designPower(coded, modelTerms, d, alpha) : null
  const hasHtc = study.factors.some((f) => f.hardToChange)

  const rawText = baselineText[resp.id] ?? (baselineDisplay.length ? baselineDisplay.map((v) => Number(v.toPrecision(6))).join(', ') : '')

  const onBaselineChange = (text: string) => {
    setBaselineText((prev) => ({ ...prev, [resp.id]: text }))
    const parsed = text
      .split(/[\s,;]+/)
      .map((s) => Number(s.trim()))
      .filter((v) => Number.isFinite(v))
    const metric = parsed.map((v) => fromDisplay(v, resp.quantity, study.units))
    ws.update((s) => ({
      ...s,
      baseline: metric.length ? { ...(s.baseline ?? {}), [resp.id]: metric } : Object.fromEntries(Object.entries(s.baseline ?? {}).filter(([k]) => k !== resp.id)),
    }))
  }

  return (
    <details className="field" open={cap !== null}>
      <summary>
        <strong>Sample size and power</strong>
        {currentPower !== null && <span className="muted small"> · current plan {(currentPower * 100).toFixed(0)}% power (α = {alpha})</span>}
      </summary>
      <p className="muted small">Counts true replicates only; shots within a run are repetitions and do not add to the replicate count (Johnson p213–214).</p>
      <div className="grid">
        <label className="field">
          <span>Response</span>
          <select
            value={resp.id}
            onChange={(e) => {
              setRespId(e.target.value)
              setTolOverride(undefined)
              setDeltaOverride(undefined)
              setSdOverride(undefined)
            }}
          >
            {continuous.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        <NumberField
          label={`Tolerance width${unit ? ` (${unit})` : ''}`}
          value={tolerance}
          quantity="none"
          units="metric"
          min={0}
          onChange={(v) => setTolOverride(v)}
        />
        <NumberField
          label={`Difference to detect${unit ? ` (${unit})` : ''}`}
          value={delta}
          quantity="none"
          units="metric"
          min={0}
          onChange={(v) => setDeltaOverride(v)}
        />
        <NumberField
          label={`Standard deviation${unit ? ` (${unit})` : ''}`}
          value={sd !== undefined ? Number(sd.toPrecision(5)) : undefined}
          quantity="none"
          units="metric"
          min={0}
          onChange={(v) => setSdOverride(v)}
        />
        <fieldset className="field">
          <legend>Alpha (α)</legend>
          <div className="segmented">
            {[0.1, 0.05].map((a) => (
              <button key={a} type="button" className={alpha === a ? 'active' : ''} aria-pressed={alpha === a} onClick={() => setAlpha(a)}>
                {a.toFixed(2)}
              </button>
            ))}
          </div>
        </fieldset>
      </div>
      {d > 0 ? (
        <>
          <p className="small">
            Standardized difference d = Δ ÷ SD = <strong>{d.toFixed(2)}</strong> at α = {alpha.toFixed(2)}. Current plan ({runsPerReplicate} runs × {replicates} replicate{replicates === 1 ? '' : 's'} = {currentRuns} runs):{' '}
            <strong>{((currentPower ?? 0) * 100).toFixed(0)}% power</strong> for each main effect.
          </p>
          <p className="muted small">
            Based on this design&apos;s model ({modelTerms} terms). Only runs with a factor at its low or high level count toward that factor&apos;s effect, so center points add error degrees of freedom but not power. Johnson&apos;s Table 9.2 column is the simple two-level comparison he prints, for reference.
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Target power</th>
                  <th>For this design ({runsPerReplicate} runs per replicate)</th>
                  <th className="num">Johnson Table 9.2 total</th>
                </tr>
              </thead>
              <tbody>
                {[0.7, 0.8, 0.9].map((target) => {
                  const needed = requiredRuns(d, target, alpha)
                  const repsNeeded = requiredReplicates(coded, replicates, modelTerms, d, target, alpha)
                  return (
                    <tr key={target}>
                      <td>{(target * 100).toFixed(0)}%</td>
                      <td>{repsNeeded !== null ? `${runsPerReplicate} runs × ${repsNeeded} replicate${repsNeeded === 1 ? '' : 's'} = ${runsPerReplicate * repsNeeded} runs` : 'More than 200 replicates'}</td>
                      <td className="num">{needed ?? '>4000'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {hasHtc && (
            <p className="warn small">
              Assumes a completely randomized design; hard-to-change (whole-plot) factors have lower power governed by whole-plot count and whole-plot variance (σ²_w).
            </p>
          )}
        </>
      ) : (
        <p className="muted small">Enter spec limits (or a tolerance width) and a standard deviation to calculate required replicates and power.</p>
      )}

      <details style={{ marginTop: '0.75rem' }}>
        <summary>30-piece baseline helper{cap ? ` (n = ${cap.n}, SD = ${fmt(cap.sd)}${cap.cpk !== null ? `, Cpk = ${cap.cpk.toFixed(2)}` : ''})` : ''}</summary>
        <p className="muted small">Paste or type consecutive baseline measurements ({unit || 'values'}) separated by spaces, commas, or new lines.</p>
        <textarea rows={3} value={rawText} onChange={(e) => onBaselineChange(e.target.value)} placeholder="e.g. 52.44, 52.45, 52.46, …" />
        {cap && (
          <div className="row" style={{ marginTop: '0.5rem' }}>
            <dl className="stats" style={{ margin: 0 }}>
              <div>
                <dt>n</dt>
                <dd>{cap.n}</dd>
              </div>
              <div>
                <dt>Mean</dt>
                <dd>{fmt(cap.mean)}</dd>
              </div>
              <div>
                <dt>SD</dt>
                <dd>{fmt(cap.sd)}</dd>
              </div>
              <div>
                <dt>Within SD (MR)</dt>
                <dd>{cap.withinSd !== null ? fmt(cap.withinSd) : '–'}</dd>
              </div>
              {cap.cp !== null && (
                <div>
                  <dt>Cp</dt>
                  <dd>{cap.cp.toFixed(2)}</dd>
                </div>
              )}
              {cap.cpk !== null && (
                <div>
                  <dt>Cpk</dt>
                  <dd>{cap.cpk.toFixed(2)}</dd>
                </div>
              )}
              {cap.pp !== null && (
                <div>
                  <dt>Pp</dt>
                  <dd>{cap.pp.toFixed(2)}</dd>
                </div>
              )}
              {cap.ppk !== null && (
                <div>
                  <dt>Ppk</dt>
                  <dd>{cap.ppk.toFixed(2)}</dd>
                </div>
              )}
            </dl>
            <button type="button" className="btn" onClick={() => setSdOverride(cap.sd)}>
              Use baseline SD
            </button>
          </div>
        )}
      </details>
    </details>
  )
}

export function DesignPanel({ ws, study, go }: { ws: Workspace; study: Study; go?: (id: SectionId) => void }) {
  return (
    <>
      {designIsStale(study) && (
        <div className="banner info" role="status">
          <div>Factors changed after the runs were created. Create the runs again so the design matches.</div>
        </div>
      )}
      <FactorsCard study={study} ws={ws} />
      <ResponsesCard study={study} ws={ws} />
      <DesignCard key={study.id} study={study} ws={ws} go={go} />
      <GrowthCard key={`${study.id}-${study.runs.length}`} study={study} ws={ws} />
    </>
  )
}
