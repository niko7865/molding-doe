import { useState, type ReactNode } from 'react'
import type { SectionId } from '../app/sections'
import { GUIDE_STUDIES, maxPressure, statusOf } from '../guide/info'
import {
  balanceVerdict,
  cavityBalance,
  shortShotSeries,
  coolingTime,
  DEFAULT_ALLOWABLE_IMBALANCE,
  DEFAULT_FLAT_THRESHOLD,
  DEFAULT_SEAL_TOLERANCE,
  gateSeal,
  gateSealWeight,
  MIN_FIT_R2,
  pressureDrop,
  processWindow,
  viscosityCurve,
  type GuideKey,
  type GuideStatus,
} from '../guide/studies'
import { sampleCurve, type CurveFit } from '../stats/curves'
import { fullRange, TEMPERATURE_PRESETS, type TemperatureKind } from '../study/material'
import { FACTOR_PRESETS, factorFromPreset } from '../study/presets'
import { doeEnabled, plasticPressureFactor, type Guide, type Study } from '../study/schema'
import { toDisplay, unitLabel, type Quantity } from '../study/units'
import type { Workspace } from '../study/useWorkspace'
import { fmt } from './chartUtils'
import { ParetoChart, ScatterChart } from './charts'
import { useDialog } from './dialogContext'
import { formatValue } from './format'
import { MaterialChecks } from './MaterialCard'
import { rangeText } from './materialText'
import { NumberField } from './NumberField'
import { ProcessSettings, type SettingsPatch } from './ProcessSettings'

const STATUS_LABEL: Record<GuideStatus, string> = { done: 'Done', skipped: 'Skipped', open: 'Not done' }

function patchGuide<K extends GuideKey>(ws: Workspace, key: K, fallback: NonNullable<Guide[K]>, change: (g: NonNullable<Guide[K]>) => NonNullable<Guide[K]>) {
  ws.update((s) => ({ ...s, guide: { ...s.guide, [key]: change((s.guide?.[key] ?? fallback) as NonNullable<Guide[K]>) } }))
}

/** Intensification ratio implied by the study's press: 1 for plastic readouts or when unknown. */
function pressRatio(study: Study): number {
  return plasticPressureFactor(study.machine) ?? 1
}

const DEFAULTS: { [K in GuideKey]: (study: Study) => NonNullable<Guide[K]> } = {
  viscosity: (study) => ({ ratio: pressRatio(study), rows: Array.from({ length: 10 }, () => ({ speed: null, fillTime: null, pressure: null })) }),
  balance: (study) => ({ rows: Array.from({ length: 5 }, () => new Array(study.cavities).fill(null)) }),
  pressureDrop: (study) => ({
    ratio: pressRatio(study),
    rows: ['Nozzle (air shot)', 'End of runner', 'Past the gate', 'Part at transfer'].map((segment) => ({ segment, pressure: null })),
  }),
  gateSeal: () => ({ rows: [1, 2, 3, 4, 5, 6, 7, 8].map((time) => ({ time, weight: null })) }),
  cooling: () => ({ label: 'Critical dimension', quantity: 'length', rows: Array.from({ length: 6 }, () => ({ time: null, value: null })) }),
  window: () => ({ temperature: 'melt', rows: [] }),
}

/** Plastic-pressure reading in the study's units, e.g. "18,000 psi". */
function pressureText(v: number, study: Study) {
  return formatValue(v, 'pressure', study)
}

// Shared pieces -------------------------------------------------------------------------------

function Suggestion({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' }) {
  return <div className={tone === 'warn' ? 'suggestion warn-box' : 'suggestion'}>{children}</div>
}

function RatioField<K extends 'viscosity' | 'pressureDrop'>({ study, ws, k }: { study: Study; ws: Workspace; k: K }) {
  const g = study.guide?.[k] ?? DEFAULTS[k](study)
  const m = study.machine
  const pressFactor = plasticPressureFactor(m)
  const mismatch = m && (m.pressureDisplay === 'hydraulic' ? pressFactor !== null && g.ratio !== pressFactor : g.ratio !== 1)
  const setRatio = (v: number) => patchGuide(ws, k, DEFAULTS[k](study), (x) => ({ ...x, ratio: v }))
  return (
    <>
      <div className="row">
        <NumberField
          label="Intensification ratio"
          value={g.ratio}
          quantity="none"
          units={study.units}
          min={1}
          onChange={(v) => v !== undefined && v > 0 && setRatio(v)}
        />
        <span className="muted small grow">
          Readings are multiplied by this to get plastic pressure. Leave at 1 when the press shows plastic pressure. For a hydraulic readout, enter the screw’s intensification ratio (often about 10); set it once on the press in Study setup.
        </span>
      </div>
      {mismatch && (
        <Suggestion tone="warn">
          {m!.pressureDisplay === 'hydraulic'
            ? `The press is set to show hydraulic pressure with an intensification ratio of ${fmt(pressFactor!)}, but this study uses ${fmt(g.ratio)}.`
            : `The press is set to show plastic pressure, but this study multiplies readings by ${fmt(g.ratio)}.`}{' '}
          <button className="link" onClick={() => setRatio(pressFactor ?? 1)}>
            Use {fmt(pressFactor ?? 1)}
          </button>
        </Suggestion>
      )}
      {m?.pressureDisplay === 'hydraulic' && pressFactor === null && (
        <Suggestion tone="warn">The press shows hydraulic pressure but has no intensification ratio. Enter it on the press in Study setup so pressures can be compared with the press limit.</Suggestion>
      )}
    </>
  )
}

const pct = (v: number) => `${Number(v.toPrecision(6))}%`

type FitKey = 'viscosity' | 'gateSeal' | 'cooling'

/** Turns the curve fit on or off for a study (on by default). */
function FitToggle<K extends FitKey>({ study, ws, k, hint }: { study: Study; ws: Workspace; k: K; hint: string }) {
  const g = study.guide?.[k] ?? DEFAULTS[k](study)
  return (
    <div className="row">
      <label className="check">
        <input
          type="checkbox"
          checked={g.fit !== false}
          onChange={(e) => patchGuide(ws, k, DEFAULTS[k](study), (x) => ({ ...x, fit: e.target.checked ? undefined : false }))}
        />
        Fit a curve
      </label>
      <span className="muted small grow">{hint}</span>
    </div>
  )
}

/** One line on the fitted model and how well it fits. */
function FitNote({ fit, model, used }: { fit: CurveFit | null; model: string; used: boolean }) {
  if (!fit) return null
  return (
    <p className="muted small">
      Fitted curve: {model}. R² = {fit.r2.toFixed(3)}.
      {!used && (fit.r2 < MIN_FIT_R2 ? ` That is below ${MIN_FIT_R2}, so the result uses the measured points instead.` : ' The curve doesn’t have the expected shape, so the result uses the measured points instead.')}
    </p>
  )
}

/** A positive percentage setting, such as a study's pass/fail threshold. */
function PercentField({ label, value, units, onChange, hint }: { label: string; value: number; units: Study['units']; onChange: (v: number) => void; hint: string }) {
  return (
    <div className="row">
      <NumberField label={label} value={value} quantity="none" units={units} onChange={(v) => v !== undefined && v > 0 && onChange(v)} />
      <span className="muted small grow">{hint}</span>
    </div>
  )
}

interface Column<R> {
  label: string
  quantity: Quantity
  get: (r: R) => number | null
  set: (r: R, v: number | null) => R
}

function RowsTable<R>({ study, rows, columns, onChange, newRow, extra }: { study: Study; rows: R[]; columns: Column<R>[]; onChange: (rows: R[]) => void; newRow: () => R; extra?: { label: string; value: (r: R, i: number) => ReactNode } }) {
  return (
    <div className="table-wrap">
      <table className="entry">
        <thead>
          <tr>
            <th>#</th>
            {columns.map((c) => (
              <th key={c.label}>
                {c.label}
                {unitLabel(c.quantity, study.units) && <span className="unit"> ({unitLabel(c.quantity, study.units)})</span>}
              </th>
            ))}
            {extra && <th className="num">{extra.label}</th>}
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td>{i + 1}</td>
              {columns.map((c) => (
                <td key={c.label}>
                  <NumberField hideLabel label={`${c.label}, row ${i + 1}`} value={c.get(r) ?? undefined} quantity={c.quantity} units={study.units} onChange={(v) => onChange(rows.map((x, j) => (j === i ? c.set(x, v ?? null) : x)))} />
                </td>
              ))}
              {extra && <td className="num">{extra.value(r, i)}</td>}
              <td>
                <button className="link danger" aria-label={`Remove row ${i + 1}`} onClick={() => onChange(rows.filter((_, j) => j !== i))}>
                  ✕
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="btn" onClick={() => onChange([...rows, newRow()])}>
        Add row
      </button>
    </div>
  )
}

// 1. Viscosity -------------------------------------------------------------------------------

function viscosityUnit(study: Study) {
  return `${unitLabel('pressure', study.units)}·s`
}

function ViscosityResultView({ study }: { study: Study }) {
  const g = study.guide?.viscosity
  if (!g) return null
  const max = maxPressure(study)
  const r = viscosityCurve(g, max)
  if (r.points.length < 2) return <p className="muted">Enter at least two speeds to draw the curve (three to find where it levels off).</p>
  const visc = (v: number) => toDisplay(v, 'pressure', study.units)
  const byShear = r.xAxis === 'shear'
  const xVal = (p: (typeof r.points)[number]) => (byShear ? p.shearRate : toDisplay(p.speed, 'speed', study.units))
  const limited = r.points.filter((p) => p.pressureLimited)
  const limitedFrom = limited[0]
  const reliable = r.points.filter((p) => !p.pressureLimited)
  const fitPoints = reliable.length >= 3 ? reliable : r.points
  const fitXs = fitPoints.map((p) => (byShear ? p.shearRate : p.speed))
  const fitted = r.basis === 'fit'
  const flatLabel =
    r.flatFrom === null
      ? ''
      : byShear
        ? `${fmt(r.flatFrom)} 1/s${r.flatSpeed !== null ? ` (about ${formatValue(r.flatSpeed, 'speed', study)})` : ''}`
        : formatValue(r.flatFrom, 'speed', study)
  return (
    <>
      <ScatterChart
        title={byShear ? 'Relative viscosity vs effective shear rate' : 'Relative viscosity vs injection speed'}
        points={r.points.map((p) => ({
          x: xVal(p),
          y: visc(p.viscosity),
          label: p.pressureLimited ? 'Pressure-limited' : `${formatValue(p.speed, 'speed', study)} (${fmt(p.shearRate)} 1/s)`,
          highlight: true,
          group2: p.pressureLimited,
        }))}
        xLabel={byShear ? 'Effective shear rate, 1 / fill time (1/s)' : `Injection speed (${unitLabel('speed', study.units)})`}
        yLabel={`Relative viscosity (${viscosityUnit(study)})`}
        legend={limited.length > 0 ? ['Usable', 'Pressure-limited'] : undefined}
        connect={!r.fit}
        curve={
          r.fit
            ? sampleCurve(r.fit.predict, Math.min(...fitXs), Math.max(...fitXs)).map((p) => ({
                x: byShear ? p.x : toDisplay(p.x, 'speed', study.units),
                y: visc(p.y),
              }))
            : undefined
        }
        vline={
          r.flatFrom !== null
            ? { x: byShear ? r.flatFrom : toDisplay(r.flatFrom, 'speed', study.units), label: 'Levels off' }
            : undefined
        }
      />
      <FitNote
        fit={r.fit}
        used={fitted}
        model={
          r.fit
            ? `power law in ${byShear ? 'shear rate' : 'injection speed'} (exponent −${r.fit.m.toFixed(2)}) leveling toward ${fmt(visc(r.fit.floor))} ${viscosityUnit(study)}`
            : ''
        }
      />
      <Suggestion>
        {r.flatFrom !== null
          ? `${
              r.method === 'wr'
                ? `By the Wareham & Ratzlaff rule (Johnson eq. 11.5), the curve falls to ${fmt(visc(r.selectedViscosity!))} ${viscosityUnit(study)}, 2.5% of its range above the minimum, at ${flatLabel}.`
                : fitted
                  ? `On the fitted curve, viscosity levels off from ${flatLabel}: a 50% faster speed changes it by less than ${pct(g.threshold ?? DEFAULT_FLAT_THRESHOLD)}.`
                  : `Viscosity levels off from ${flatLabel}: each faster step changes it by less than ${pct(g.threshold ?? DEFAULT_FLAT_THRESHOLD)}.`
            } Set the injection speed close to this knee. Go faster only if the part needs it: inject as fast as needed, not as fast as possible, and back off for burns, jetting, gate blush or flash.`
          : r.method === 'wr'
            ? r.points.length >= 3
              ? 'The curve doesn’t fall to the Wareham & Ratzlaff target in the speeds tested. Add faster speeds if the press allows.'
              : 'Enter at least three speeds to apply the rule.'
            : r.points.length >= 3
              ? 'The curve has not leveled off yet. Add faster speeds if the press allows; otherwise use the fastest stable speed, and include injection speed as a factor if you run a DOE.'
              : 'Enter at least three speeds to find the flat region.'}
      </Suggestion>
      {r.method === 'wr' && r.points.length >= 3 && !r.wideRange && (
        <Suggestion tone="warn">
          The Wareham & Ratzlaff rule expects a wide range of speeds: Johnson keeps adding slower speeds until the slowest fill time is at least 10 s or 40 times the fastest. With a narrower range the target sits higher on the curve.
        </Suggestion>
      )}
      {limitedFrom !== undefined && (
        <Suggestion tone="warn">
          From {byShear ? `${fmt(limitedFrom.shearRate)} 1/s (${formatValue(limitedFrom.speed, 'speed', study)})` : formatValue(limitedFrom.speed, 'speed', study)} the peak pressure is at or above 90% of the press maximum, so the press may not hold the set speed there
          {reliable.length >= 3 ? ' and those points are excluded from the curve fit and level-off check.' : ' and the curve isn’t reliable.'}
        </Suggestion>
      )}
    </>
  )
}

function ViscosityStudy({ study, ws }: { study: Study; ws: Workspace }) {
  const g = study.guide?.viscosity ?? DEFAULTS.viscosity(study)
  const r = viscosityCurve(g, maxPressure(study))
  const xAxis = g.xAxis ?? 'speed'
  const byShear = xAxis === 'shear'
  type Row = (typeof g.rows)[number]
  const set = (rows: Row[]) => patchGuide(ws, 'viscosity', DEFAULTS.viscosity(study), (x) => ({ ...x, rows }))
  const method = g.method ?? 'step'
  const setMethod = (m: 'step' | 'wr') => patchGuide(ws, 'viscosity', DEFAULTS.viscosity(study), (x) => ({ ...x, method: m === 'step' ? undefined : 'wr' }))
  const setAxis = (axis: 'speed' | 'shear') => patchGuide(ws, 'viscosity', DEFAULTS.viscosity(study), (x) => ({ ...x, xAxis: axis === 'speed' ? undefined : 'shear' }))
  const pointsByRow = new Map(r.points.map((p) => [p.rowIndex, p]))
  return (
    <>
      <RatioField study={study} ws={ws} k="viscosity" />
      <fieldset className="field">
        <legend>How to pick the speed</legend>
        <div className="segmented">
          <button className={method === 'step' ? 'active' : ''} aria-pressed={method === 'step'} onClick={() => setMethod('step')}>
            Level-off change
          </button>
          <button className={method === 'wr' ? 'active' : ''} aria-pressed={method === 'wr'} onClick={() => setMethod('wr')}>
            Wareham &amp; Ratzlaff
          </button>
        </div>
      </fieldset>
      {method === 'step' ? (
        <PercentField
          label="Level-off change (%)"
          value={g.threshold ?? DEFAULT_FLAT_THRESHOLD}
          units={study.units}
          onChange={(threshold) => patchGuide(ws, 'viscosity', DEFAULTS.viscosity(study), (x) => ({ ...x, threshold }))}
          hint="Viscosity counts as leveled off once a 50% faster speed on the fitted curve (or each step without a fit) changes it by less than this. 10% is typical. Worked out against injection speed whichever axis is shown."
        />
      ) : (
        <p className="muted small">Picks the speed where relative viscosity falls to its minimum plus 2.5% of its range (Wareham &amp; Ratzlaff, SPE ANTEC 1999; Johnson, Practical Statistical Methods for Injection Molding, eq. 11.5). Run speeds each about 2/3 of the one before, down to a fill time of 10 s or 40 times the fastest.</p>
      )}
      <RowsTable<Row>
        study={study}
        rows={g.rows}
        onChange={set}
        newRow={() => ({ speed: null, fillTime: null, pressure: null })}
        columns={[
          { label: 'Injection speed', quantity: 'speed', get: (x) => x.speed, set: (x, v) => ({ ...x, speed: v }) },
          { label: 'Fill time', quantity: 'time', get: (x) => x.fillTime, set: (x, v) => ({ ...x, fillTime: v }) },
          { label: 'Peak pressure', quantity: 'pressure', get: (x) => x.pressure, set: (x, v) => ({ ...x, pressure: v }) },
        ]}
        extra={{
          label: `Viscosity (${viscosityUnit(study)}) · 1/t · drop`,
          value: (_row, i) => {
            const p = pointsByRow.get(i)
            if (!p) return '–'
            return `${fmt(toDisplay(p.viscosity, 'pressure', study.units))} · ${fmt(p.shearRate)} s⁻¹${p.drop !== null ? ` · ${(p.drop * 100).toFixed(0)}%` : ''}`
          },
        }}
      />
      <div className="row">
        <fieldset className="field">
          <legend>Horizontal axis (X-axis)</legend>
          <div className="segmented">
            <button className={xAxis === 'speed' ? 'active' : ''} aria-pressed={xAxis === 'speed'} onClick={() => setAxis('speed')}>
              Injection speed
            </button>
            <button className={xAxis === 'shear' ? 'active' : ''} aria-pressed={xAxis === 'shear'} onClick={() => setAxis('shear')}>
              Effective shear rate (1/s)
            </button>
          </div>
        </fieldset>
      </div>
      <FitToggle
        study={study}
        ws={ws}
        k="viscosity"
        hint={`Fits viscosity = floor + k · (${byShear ? '1/fill time' : 'speed'})^−m (with floor ≥ 0) to draw the curve. The level-off change is evaluated on the fitted speed curve over a fixed +50% step, so row spacing or one noisy reading doesn’t move the result. Needs four usable points.`}
      />
      <ViscosityResultView study={{ ...study, guide: { ...study.guide, viscosity: g } }} />
    </>
  )
}

// 2. Cavity balance --------------------------------------------------------------------------

function signedPct(v: number) {
  return `${v > 0 ? '+' : ''}${v.toFixed(1)}%`
}

function BalanceResultView({ study }: { study: Study }) {
  const g = study.guide?.balance
  if (!g) return null
  const r = cavityBalance(g, study.cavities)
  if (r.imbalance === null) return <p className="muted">Weigh at least two cavities to compare them.</p>
  const allowable = g.allowable ?? DEFAULT_ALLOWABLE_IMBALANCE
  const verdict = balanceVerdict(r.imbalance, allowable)
  const series = shortShotSeries(g, study.cavities, allowable)
  const shotPoints = r.shotsPerCavity.flatMap((shots, c) =>
    shots.length > 1
      ? shots.map((w, s) => ({ x: c + 1, y: toDisplay(w, 'mass', study.units), label: `Cavity ${c + 1}, shot ${s + 1}`, highlight: false }))
      : [],
  )
  const meanPoints = r.means.flatMap((m, c) =>
    m === null ? [] : [{ x: c + 1, y: toDisplay(m, 'mass', study.units), label: `Cavity ${c + 1} mean`, highlight: true }],
  )
  return (
    <>
      <ScatterChart
        title="Fill-only weight per cavity (individual shots and cavity mean)"
        points={[...shotPoints, ...meanPoints]}
        xLabel="Cavity"
        yLabel={`Weight (${unitLabel('mass', study.units)})`}
        xTicks={r.means.map((_, c) => c + 1)}
        tooltip={(p) => `${p.label}: ${fmt(p.y)} ${unitLabel('mass', study.units)}`}
      />
      <div className="table-wrap">
        <table className="entry">
          <thead>
            <tr>
              <th />
              {r.means.map((_, c) => (
                <th key={c} className="num">Cavity {c + 1}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Variation from average</td>
              {r.variation.map((v, c) => (
                <td key={c} className="num">{v === null ? '—' : signedPct(v)}</td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <Suggestion tone={verdict === 'poor' ? 'warn' : 'info'}>
        Heaviest to lightest spread is {r.imbalance.toFixed(1)}% of the average (cavity {r.lightest! + 1} lightest, cavity {r.heaviest! + 1} heaviest, over {r.shots} shot{r.shots === 1 ? '' : 's'}); the largest single cavity is {r.maxVariation!.toFixed(1)}% from the average.{' '}
        {verdict === 'good'
          ? `That is within the allowable ${pct(allowable)}, so the cavities fill alike.`
          : verdict === 'watch'
            ? `Between ${pct(allowable)} and ${pct(2 * allowable)}: workable, but analyze cavities separately as well as the mean.`
            : `Over ${pct(2 * allowable)}: find the cause (runner or gate sizes, hot runner zones, vents, wall thickness, uneven mold cooling) before setting the rest of the process.`}
      </Suggestion>
      {series.levels.length > 1 && (
        <>
          <div className="table-wrap">
            <table className="entry">
              <thead>
                <tr>
                  <th>Fill</th>
                  {r.means.map((_, c) => (
                    <th key={c} className="num">Cavity {c + 1}</th>
                  ))}
                  <th className="num">Spread</th>
                </tr>
              </thead>
              <tbody>
                {series.levels.map((l, i) => (
                  <tr key={i}>
                    <td>{l.fill === 97 && i === series.levels.length - 1 ? 'Full (fill only)' : `${fmt(l.fill)}%`}</td>
                    {l.variation.map((v, c) => (
                      <td key={c} className="num">{v === null ? '—' : signedPct(v)}</td>
                    ))}
                    <td className="num">{l.imbalance.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {series.cause === 'flow-channels' && (
            <Suggestion tone="warn">
              The cavities are already uneven in the early short shots, so the difference starts in the runners or gates (or hot runner zones), before the melt reaches the parts.
            </Suggestion>
          )}
          {series.cause === 'venting-or-wall' && (
            <Suggestion tone="warn">
              The early short shots are even but the later ones are not, so the difference builds inside the cavities: check venting, wall thickness and cavity steel temperatures.
            </Suggestion>
          )}
          {series.cause === 'balanced' && <Suggestion>The cavities stay within the allowable spread at every fill level.</Suggestion>}
        </>
      )}
    </>
  )
}

function BalanceStudy({ study, ws }: { study: Study; ws: Workspace }) {
  if (study.cavities === 1) return <p className="muted">This mold has one cavity, so there is nothing to balance. Mark this study as skipped.</p>
  const g = study.guide?.balance ?? DEFAULTS.balance(study)
  const rows = g.rows.map((r) => Array.from({ length: study.cavities }, (_, c) => r[c] ?? null))
  const set = (next: (number | null)[][]) => patchGuide(ws, 'balance', DEFAULTS.balance(study), (x) => ({ ...x, rows: next }))
  type SeriesRow = { fill: number | null; weights: (number | null)[] }
  const series: SeriesRow[] = (g.series ?? []).map((r) => ({ fill: r.fill, weights: Array.from({ length: study.cavities }, (_, c) => r.weights[c] ?? null) }))
  const setSeries = (next: SeriesRow[]) => patchGuide(ws, 'balance', DEFAULTS.balance(study), (x) => ({ ...x, series: next }))
  return (
    <>
      <PercentField
        label="Allowable imbalance (%)"
        value={g.allowable ?? DEFAULT_ALLOWABLE_IMBALANCE}
        units={study.units}
        onChange={(allowable) => patchGuide(ws, 'balance', DEFAULTS.balance(study), (x) => ({ ...x, allowable }))}
        hint="Spread from heaviest to lightest cavity, as a percent of the average. Up to this counts as good, up to twice this as workable. Johnson suggests cavities within 5% of each other; Kulkarni sets no fixed number, so tighten it for close-tolerance parts."
      />
      <h4>Fill-only shots</h4>
      <RowsTable<(number | null)[]>
        study={study}
        rows={rows}
        onChange={set}
        newRow={() => new Array(study.cavities).fill(null)}
        columns={Array.from({ length: study.cavities }, (_, c) => ({
          label: `Cavity ${c + 1}`,
          quantity: 'mass' as const,
          get: (r: (number | null)[]) => r[c],
          set: (r: (number | null)[], v: number | null) => r.map((x, j) => (j === c ? v : x)),
        }))}
      />
      <h4>Short-shot series (optional)</h4>
      <p className="muted small">
        If the cavities are out of balance, mold short shots at about 10% and 50% full (shorten transfer, nothing else changes) and weigh each cavity. Uneven early shots point to the runners or gates; even early shots that drift apart later point to venting, wall thickness or cavity temperature.
      </p>
      <RowsTable<SeriesRow>
        study={study}
        rows={series}
        onChange={setSeries}
        newRow={() => ({ fill: null, weights: new Array(study.cavities).fill(null) })}
        columns={[
          { label: 'Fill (%)', quantity: 'none' as const, get: (r: SeriesRow) => r.fill, set: (r: SeriesRow, v: number | null) => ({ ...r, fill: v }) },
          ...Array.from({ length: study.cavities }, (_, c) => ({
            label: `Cavity ${c + 1}`,
            quantity: 'mass' as const,
            get: (r: SeriesRow) => r.weights[c],
            set: (r: SeriesRow, v: number | null) => ({ ...r, weights: r.weights.map((x, j) => (j === c ? v : x)) }),
          })),
        ]}
      />
      <BalanceResultView study={{ ...study, guide: { ...study.guide, balance: g } }} />
    </>
  )
}

// 3. Pressure drop ---------------------------------------------------------------------------

function PressureDropResultView({ study }: { study: Study }) {
  const g = study.guide?.pressureDrop
  if (!g) return null
  const max = maxPressure(study)
  const r = pressureDrop(g, max)
  if (!r.segments.length) return <p className="muted">Enter a pressure for at least one segment.</p>
  const unit = unitLabel('pressure', study.units)
  return (
    <>
      <ParetoChart
        title="Peak plastic pressure at the end of each segment"
        items={r.segments.map((s) => ({ label: s.segment || 'Segment', value: toDisplay(s.pressure, 'pressure', study.units), detail: `${pressureText(s.pressure, study)} (drop ${pressureText(s.drop, study)})`, active: true }))}
        reference={max ? toDisplay(max, 'pressure', study.units) : undefined}
        referenceLabel={max ? `Press max ${fmt(toDisplay(max, 'pressure', study.units))}` : undefined}
        valueLabel={`Plastic pressure (${unit})`}
        keepOrder
      />
      <Suggestion tone={r.verdict === 'limited' ? 'warn' : 'info'}>
        {r.usage === null
          ? 'Enter the press’s maximum injection pressure on the Study tab to check for a pressure limit.'
          : `Filling the part takes ${(r.usage * 100).toFixed(0)}% of the press maximum. ${
              r.verdict === 'limited'
                ? 'The process is pressure-limited: the press can’t hold the set speed. Raise melt temperature, open the gate or runner, or move to a larger press before going further.'
                : r.verdict === 'tight'
                  ? 'There is little headroom: watch for pressure-limited shots, and keep injection speed out of any DOE.'
                  : 'There is enough headroom.'
            }`}
        {r.segments.length > 1 &&
          (() => {
            const i = r.segments.reduce((best, s, j) => (s.drop > r.segments[best].drop ? j : best), 0)
            return ` The largest drop, ${pressureText(r.segments[i].drop, study)}, is ${i === 0 ? `up to ${r.segments[0].segment}` : `between ${r.segments[i - 1].segment} and ${r.segments[i].segment}`}.`
          })()}
      </Suggestion>
      {r.nonIncreasing && (
        <Suggestion tone="warn">
          Pressure fell from one segment to the next. Enter cumulative peak injection pressure at the end of each segment in flow order, not the step difference.
        </Suggestion>
      )}
    </>
  )
}

function PressureDropStudy({ study, ws }: { study: Study; ws: Workspace }) {
  const g = study.guide?.pressureDrop ?? DEFAULTS.pressureDrop(study)
  const set = (rows: typeof g.rows) => patchGuide(ws, 'pressureDrop', DEFAULTS.pressureDrop(study), (x) => ({ ...x, rows }))
  return (
    <>
      <RatioField study={study} ws={ws} k="pressureDrop" />
      <div className="table-wrap">
        <table className="entry">
          <thead>
            <tr>
              <th>Flow segment</th>
              <th>
                Peak pressure <span className="unit">({unitLabel('pressure', study.units)})</span>
              </th>
              <th />
            </tr>
          </thead>
          <tbody>
            {g.rows.map((r, i) => (
              <tr key={i}>
                <td>
                  <input aria-label={`Segment ${i + 1} name`} value={r.segment} onChange={(e) => set(g.rows.map((x, j) => (j === i ? { ...x, segment: e.target.value } : x)))} />
                </td>
                <td>
                  <NumberField hideLabel label={`${r.segment} pressure`} value={r.pressure ?? undefined} quantity="pressure" units={study.units} onChange={(v) => set(g.rows.map((x, j) => (j === i ? { ...x, pressure: v ?? null } : x)))} />
                </td>
                <td>
                  <button className="link danger" aria-label={`Remove ${r.segment}`} onClick={() => set(g.rows.filter((_, j) => j !== i))}>
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <button className="btn" onClick={() => set([...g.rows, { segment: '', pressure: null }])}>
          Add segment
        </button>
      </div>
      {!study.machine?.maxInjectionPressure && <p className="muted small">Add the press and its maximum injection pressure on the Study tab to compare against it.</p>}
      <PressureDropResultView study={{ ...study, guide: { ...study.guide, pressureDrop: g } }} />
    </>
  )
}

// 4. Gate seal -------------------------------------------------------------------------------

function GateSealResultView({ study }: { study: Study }) {
  const g = study.guide?.gateSeal
  if (!g) return null
  const r = gateSeal(g, study.cavities)
  if (r.points.length < 3) return <p className="muted">Enter at least three hold times with weights.</p>
  const mass = (v: number) => toDisplay(v, 'mass', study.units)
  const first = r.points[0].time
  const last = r.points.at(-1)!.time
  // Extend the curve to a predicted seal time beyond the range tested, within reason.
  const end = r.predicted !== null ? Math.min(r.predicted * 1.1, last * 2) : last
  const fitted = r.basis === 'fit'
  const multi = r.cavities.length > 1
  const sealed = r.cavities.filter((c) => c.sealTime !== null && !c.stillRising)
  const spread = sealed.length > 1 ? Math.max(...sealed.map((c) => c.sealTime!)) - Math.min(...sealed.map((c) => c.sealTime!)) : 0
  return (
    <>
      <ScatterChart
        title={multi ? `Part weight vs hold time (cavity ${r.cavities[r.governing].cavity + 1}, the last to seal, highlighted)` : 'Part weight vs hold time'}
        points={r.cavities.flatMap((cav, i) => cav.points.map((p) => ({ x: p.time, y: mass(p.weight), highlight: i === r.governing, label: multi ? `Cavity ${cav.cavity + 1}` : undefined })))}
        xLabel="Hold time (s)"
        yLabel={`Part weight (${unitLabel('mass', study.units)})`}
        connect={!r.fit && !multi}
        curve={r.fit ? sampleCurve(r.fit.predict, first, end).map((p) => ({ x: p.x, y: mass(p.y) })) : undefined}
        vline={r.sealTime !== null ? { x: r.sealTime, label: 'Gate sealed' } : r.predicted !== null && r.predicted <= end ? { x: r.predicted, label: 'Predicted seal' } : undefined}
      />
      <FitNote fit={r.fit} used={fitted} model={r.fit ? `gate freeze-off, sealed weight ${formatValue(r.fit.sealed, 'mass', study)}` : ''} />
      <Suggestion tone={r.stillRising ? 'warn' : 'info'}>
        {r.stillRising
          ? r.predicted !== null
            ? `The weight is still rising at the longest hold time tested. The fitted curve predicts the gate seals at about ${fmt(r.predicted)} s; add hold times past that to confirm.`
            : 'The weight is still rising at the longest hold time tested, so the gate hasn’t sealed. Add longer hold times.'
          : `The gate seals at about ${fmt(r.sealTime!)} s (the ${fitted ? 'fitted ' : ''}weight stays within ${pct(g.tolerance ?? DEFAULT_SEAL_TOLERANCE)} of its ${fitted ? 'sealed value' : 'maximum'} from there). Use a hold time of about ${fmt(r.suggested!)} s, which adds a margin of at least 1 s, and take the same time off cooling if you lengthen hold. If you run a DOE, keep hold time out of it for a cold runner, or range it above the seal time.`}
      </Suggestion>
      {multi && (
        <p className="muted small">
          Seal time by cavity:{' '}
          {r.cavities
            .map((c) => `cavity ${c.cavity + 1} ${c.points.length < 3 ? 'not enough data' : c.stillRising ? 'still rising' : `${fmt(c.sealTime!)} s`}`)
            .join(', ')}
          .
        </p>
      )}
      {spread >= 1 && (
        <Suggestion tone="warn">
          Seal times differ by {fmt(spread)} s between cavities. That usually means gates or runners differ in size or wear; check them against the mold record.
        </Suggestion>
      )}
    </>
  )
}

function GateSealStudy({ study, ws }: { study: Study; ws: Workspace }) {
  const g = study.guide?.gateSeal ?? DEFAULTS.gateSeal(study)
  type Row = (typeof g.rows)[number]
  return (
    <>
      <PercentField
        label="Gate sealed weight change (%)"
        value={g.tolerance ?? DEFAULT_SEAL_TOLERANCE}
        units={study.units}
        onChange={(tolerance) => patchGuide(ws, 'gateSeal', DEFAULTS.gateSeal(study), (x) => ({ ...x, tolerance }))}
        hint={`The gate counts as sealed once the part weight stays within this much of its maximum. 0.1% is typical.${study.cavities > 1 ? ' Weigh every cavity: the one that seals last sets the hold time, and different seal times between cavities can point to a tooling problem.' : ''}`}
      />
      <RowsTable<Row>
        study={study}
        rows={g.rows}
        onChange={(rows) => patchGuide(ws, 'gateSeal', DEFAULTS.gateSeal(study), (x) => ({ ...x, rows }))}
        newRow={() => ({ time: null, weight: null })}
        columns={[
          { label: 'Hold time', quantity: 'time', get: (x) => x.time, set: (x, v) => ({ ...x, time: v }) },
          ...Array.from({ length: study.cavities }, (_, c) => ({
            label: study.cavities > 1 ? `Cavity ${c + 1} weight` : 'Part weight',
            quantity: 'mass' as const,
            get: (x: Row) => gateSealWeight(x, c),
            set: (x: Row, v: number | null): Row => {
              if (c === 0) return { ...x, weight: v }
              const others = Array.from({ length: study.cavities - 1 }, (_, j) => x.others?.[j] ?? null)
              others[c - 1] = v
              return { ...x, others }
            },
          })),
        ]}
      />
      <FitToggle study={study} ws={ws} k="gateSeal" hint="Fits a gate freeze-off curve (the frozen layer in the gate grows with the square root of time) and reads the seal time from it rather than from the nearest hold time tested. Needs four hold times." />
      <GateSealResultView study={{ ...study, guide: { ...study.guide, gateSeal: g } }} />
    </>
  )
}

// 5. Cooling time ----------------------------------------------------------------------------

function CoolingResultView({ study }: { study: Study }) {
  const g = study.guide?.cooling
  if (!g) return null
  const r = coolingTime(g)
  if (r.points.length < 3) return <p className="muted">Enter at least three cooling times with measurements.</p>
  const d = (v: number | undefined) => (v === undefined ? undefined : toDisplay(v, g.quantity, study.units))
  const unit = unitLabel(g.quantity, study.units)
  const first = r.points[0].time
  const last = r.points.at(-1)!.time
  const end = r.predicted !== null ? Math.min(r.predicted * 1.1, last * 2) : last
  const fitted = r.source === 'fit'
  const invalidSpec = g.specLow !== undefined && g.specHigh !== undefined && g.specLow > g.specHigh
  return (
    <>
      <ScatterChart
        title={`${g.label || 'Measurement'} vs cooling time`}
        points={r.points.map((p) => ({ x: p.time, y: d(p.value)!, highlight: true }))}
        xLabel="Cooling time (s)"
        yLabel={unit ? `${g.label || 'Measurement'} (${unit})` : g.label || 'Measurement'}
        connect={!r.fit}
        curve={r.fit ? sampleCurve(r.fit.predict, first, end).map((p) => ({ x: p.x, y: d(p.y)! })) : undefined}
        band={!invalidSpec && (g.specLow !== undefined || g.specHigh !== undefined) ? [d(g.specLow), d(g.specHigh)] : undefined}
        vline={r.shortest !== null ? { x: r.shortest, label: 'Shortest' } : r.predicted !== null && r.predicted <= end ? { x: r.predicted, label: 'Predicted' } : undefined}
      />
      <FitNote
        fit={r.fit}
        used={fitted}
        model={r.fit ? `exponential approach to ${formatValue(r.fit.plateau, g.quantity, study)}, time constant ${fmt(r.fit.tau)} s` : ''}
      />
      {invalidSpec ? (
        <Suggestion tone="warn">Spec low is above spec high. Fix the spec limits to find the shortest cooling time.</Suggestion>
      ) : (
        <Suggestion tone={r.shortest === null || r.unbracketed ? 'warn' : 'info'}>
          {r.shortest === null
            ? r.predicted !== null
              ? `The fitted curve ${r.basis === 'spec' ? 'enters the spec' : 'settles'} at about ${fmt(r.predicted)} s, past the longest time tested. Add longer cooling times to confirm.`
              : r.basis === 'spec'
                ? fitted
                  ? 'The fitted curve levels off outside the spec, so no cooling time will bring it in. Check the measurement, or the issue is not cooling.'
                  : 'Even the longest cooling time tested is out of spec. Check the measurement, or the issue is not cooling.'
                : 'The measurement keeps changing at the longest time tested. Add longer cooling times.'
            : r.basis === 'spec'
              ? r.unbracketed
                ? `Every cooling time tested from ${fmt(r.shortest)} s was already inside the spec, so the spec boundary was not crossed. Test shorter cooling times or check when the measurement settles before reducing cycle time.`
                : `From ${fmt(r.shortest)} s ${fitted ? 'the fitted curve stays' : 'every longer cooling time is'} in spec. Use about ${fmt(r.shortest)} s or a little more for margin.`
              : fitted
                ? `The measurement settles from about ${fmt(r.shortest)} s (within 5% of its change from the final value on the fitted curve). Add a spec to judge against your tolerance.`
                : `The measurement settles from about ${fmt(r.shortest)} s (within 5% of its range from the final value). Add a spec to judge against your tolerance.`}
        </Suggestion>
      )}
    </>
  )
}

const COOLING_QUANTITIES: { value: Quantity; label: string }[] = [
  { value: 'length', label: 'Length' },
  { value: 'mass', label: 'Mass' },
  { value: 'none', label: 'No unit' },
]

function CoolingStudy({ study, ws }: { study: Study; ws: Workspace }) {
  const g = study.guide?.cooling ?? DEFAULTS.cooling(study)
  type Row = (typeof g.rows)[number]
  const patch = (p: Partial<typeof g>) => patchGuide(ws, 'cooling', DEFAULTS.cooling(study), (x) => ({ ...x, ...p }))
  return (
    <>
      <div className="row">
        <label className="field grow">
          <span>What you measure</span>
          <input value={g.label} onChange={(e) => patch({ label: e.target.value })} />
        </label>
        <label className="field">
          <span>Unit</span>
          <select value={g.quantity} onChange={(e) => patch({ quantity: e.target.value as Quantity, specLow: undefined, specHigh: undefined })}>
            {COOLING_QUANTITIES.map((q) => (
              <option key={q.value} value={q.value}>
                {q.label}
              </option>
            ))}
          </select>
        </label>
        <NumberField label="Spec low" value={g.specLow} quantity={g.quantity} units={study.units} onChange={(v) => patch({ specLow: v })} />
        <NumberField label="Spec high" value={g.specHigh} quantity={g.quantity} units={study.units} onChange={(v) => patch({ specHigh: v })} />
      </div>
      {g.specLow !== undefined && g.specHigh !== undefined && g.specLow > g.specHigh && (
        <p className="warn small">Spec low must be at or below spec high.</p>
      )}
      <RowsTable<Row>
        study={study}
        rows={g.rows}
        onChange={(rows) => patch({ rows })}
        newRow={() => ({ time: null, value: null })}
        columns={[
          { label: 'Cooling time', quantity: 'time', get: (x) => x.time, set: (x, v) => ({ ...x, time: v }) },
          { label: g.label || 'Measurement', quantity: g.quantity, get: (x) => x.value, set: (x, v) => ({ ...x, value: v }) },
        ]}
      />
      <FitToggle study={study} ws={ws} k="cooling" hint="Fits an exponential approach to a final value (how a part cools in the mold) and solves for the time the curve enters the spec or settles. Needs four cooling times." />
      <CoolingResultView study={{ ...study, guide: { ...study.guide, cooling: g } }} />
    </>
  )
}

// 6. Process window --------------------------------------------------------------------------

const OUTCOMES = [
  { value: 'good', label: 'Good' },
  { value: 'short', label: 'Short shot' },
  { value: 'flash', label: 'Flash' },
  { value: 'sink', label: 'Sink / voids' },
  { value: 'other', label: 'Other defect' },
] as const

const TEMPERATURES = {
  melt: { label: 'Melt temperature', preset: 'melt_temp' },
  mold: { label: 'Mold temperature', preset: 'mold_temp' },
} as const

/** The DOE factor's range, else the datasheet range for melt and mold temperature, else the preset's. */
function presetRange(study: Study, key: string): [number, number] {
  const f = study.factors.find((x) => x.preset === key)
  if (f) return [f.low, f.high]
  const kind = (Object.keys(TEMPERATURE_PRESETS) as TemperatureKind[]).find((k) => TEMPERATURE_PRESETS[k] === key)
  const datasheet = kind && fullRange(study.material?.[kind])
  if (datasheet) return datasheet
  const p = FACTOR_PRESETS.find((x) => x.key === key)!
  return [p.low, p.high]
}

function WindowResultView({ study }: { study: Study }) {
  const g = study.guide?.window
  if (!g) return null
  const r = processWindow(g)
  if (r.good.length + r.bad.length < 2) return <p className="muted">Judge at least two settings to draw the window.</p>
  const temp = TEMPERATURES[g.temperature].label
  const t = (v: number) => toDisplay(v, 'temperature', study.units)
  const p = (v: number) => toDisplay(v, 'pressure', study.units)
  const label = (o: string) => OUTCOMES.find((x) => x.value === o)?.label ?? o
  return (
    <>
      <ScatterChart
        title={`Hold pressure vs ${temp.toLowerCase()}`}
        points={[
          ...r.good.map((s) => ({ x: t(s.temp), y: p(s.hold), label: 'Good', highlight: true })),
          ...r.bad.map((s) => ({ x: t(s.temp), y: p(s.hold), label: label(s.outcome), highlight: true, group2: true })),
        ]}
        xLabel={`${temp} (${unitLabel('temperature', study.units)})`}
        yLabel={`Hold pressure (${unitLabel('pressure', study.units)})`}
        legend={['Good', 'Defect']}
        box={r.temp && r.hold ? { x: [t(r.temp[0]), t(r.temp[1])], y: [p(r.hold[0]), p(r.hold[1])], label: 'Process window' } : undefined}
        tooltip={(pt) => `${pt.label} at ${fmt(pt.x)} ${unitLabel('temperature', study.units)}, ${fmt(pt.y)} ${unitLabel('pressure', study.units)}`}
      />
      <Suggestion tone={r.temp && r.hold ? 'info' : 'warn'}>
        {r.temp && r.hold
          ? `${r.trimmed ? 'Leaving out the defective settings, good parts' : 'Good parts'} span ${temp.toLowerCase()} ${formatValue(r.temp[0], 'temperature', study)} to ${formatValue(r.temp[1], 'temperature', study)} and hold pressure ${pressureText(r.hold[0], study)} to ${pressureText(r.hold[1], study)}. Set the process near the middle of this window; with a DOE, use it as the ranges for the two factors.`
          : r.trimmed
            ? 'Defects sit among the good settings, so no defect-free range covers two levels of each factor. Test a finer grid around the good settings.'
            : 'Good parts need to span at least two settings of each factor to suggest a range.'}
      </Suggestion>
    </>
  )
}

function WindowStudy({ study, ws, go }: { study: Study; ws: Workspace; go?: (id: SectionId) => void }) {
  const g = study.guide?.window ?? DEFAULTS.window(study)
  type Row = (typeof g.rows)[number]
  const temp = TEMPERATURES[g.temperature]
  const set = (rows: Row[]) => patchGuide(ws, 'window', DEFAULTS.window(study), (x) => ({ ...x, rows }))
  const r = processWindow(g)
  const [appliedKey, setAppliedKey] = useState<string | null>(null)
  const dialog = useDialog()
  const windowKey = r.temp && r.hold ? `${g.temperature}:${r.temp.join(',')}:${r.hold.join(',')}` : null
  const applied = windowKey !== null && appliedKey === windowKey
  const pick = async (temperature: keyof typeof TEMPERATURES) => {
    if (temperature === g.temperature) return
    if (g.rows.length) {
      const ok = await dialog.confirm({
        title: 'Switch temperature axis',
        message: `Switching to ${TEMPERATURES[temperature].label.toLowerCase()} clears the ${g.rows.length} settings entered. Continue?`,
        confirmLabel: 'Clear and switch',
        danger: true,
      })
      if (!ok) return
    }
    patchGuide(ws, 'window', DEFAULTS.window(study), (x) => ({ ...x, temperature, rows: [] }))
  }
  const grid = () => {
    const [tl, th] = presetRange(study, temp.preset)
    const [hl, hh] = presetRange(study, 'hold_pressure')
    const rows: Row[] = []
    for (const m of [tl, (tl + th) / 2, th]) for (const h of [hl, (hl + hh) / 2, hh]) rows.push({ temp: m, hold: h, outcome: 'good' })
    set(rows)
  }
  const apply = () => {
    ws.update((s) => {
      const withRange = (factors: Study['factors'], key: string, range: [number, number]) =>
        factors.some((f) => f.preset === key)
          ? factors.map((f) => (f.preset === key ? { ...f, low: range[0], high: range[1] } : f))
          : [...factors, { ...factorFromPreset(key), low: range[0], high: range[1] }]
      return { ...s, doe: true, factors: withRange(withRange(s.factors, temp.preset, r.temp!), 'hold_pressure', r.hold!) }
    })
    setAppliedKey(windowKey)
  }
  return (
    <>
      <fieldset className="field">
        <legend>Temperature to vary</legend>
        <div className="segmented">
          {(Object.keys(TEMPERATURES) as (keyof typeof TEMPERATURES)[]).map((k) => (
            <button key={k} className={g.temperature === k ? 'active' : ''} aria-pressed={g.temperature === k} onClick={() => pick(k)}>
              {TEMPERATURES[k].label}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="table-wrap">
        <table className="entry">
          <thead>
            <tr>
              <th>#</th>
              <th>
                {temp.label} <span className="unit">({unitLabel('temperature', study.units)})</span>
              </th>
              <th>
                Hold pressure <span className="unit">({unitLabel('pressure', study.units)})</span>
              </th>
              <th>Result</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {g.rows.map((row, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                <td>
                  <NumberField hideLabel label={`${temp.label}, row ${i + 1}`} value={row.temp ?? undefined} quantity="temperature" units={study.units} onChange={(v) => set(g.rows.map((x, j) => (j === i ? { ...x, temp: v ?? null } : x)))} />
                </td>
                <td>
                  <NumberField hideLabel label={`Hold pressure, row ${i + 1}`} value={row.hold ?? undefined} quantity="pressure" units={study.units} onChange={(v) => set(g.rows.map((x, j) => (j === i ? { ...x, hold: v ?? null } : x)))} />
                </td>
                <td>
                  <select aria-label={`Result, row ${i + 1}`} value={row.outcome} onChange={(e) => set(g.rows.map((x, j) => (j === i ? { ...x, outcome: e.target.value as Row['outcome'] } : x)))}>
                    {OUTCOMES.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <button className="link danger" aria-label={`Remove row ${i + 1}`} onClick={() => set(g.rows.filter((_, j) => j !== i))}>
                    ✕
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="row">
          <button className="btn" onClick={() => set([...g.rows, { temp: null, hold: null, outcome: 'good' }])}>
            Add setting
          </button>
          {g.rows.length === 0 && (
            <button className="btn" onClick={grid}>
              Start from a 3 × 3 grid
            </button>
          )}
        </div>
      </div>
      {rangeText(study.material?.[g.temperature], undefined, study) && (
        <p className="muted small">
          Datasheet {g.temperature} temperature: {rangeText(study.material?.[g.temperature], undefined, study)}.
        </p>
      )}
      <WindowResultView study={{ ...study, guide: { ...study.guide, window: g } }} />
      <MaterialChecks study={{ ...study, factors: [], guide: { window: g } }} />
      {r.temp && r.hold && (
        <div className="row">
          <button className="btn" disabled={study.runs.length > 0} onClick={apply}>
            {doeEnabled(study) ? `Use as DOE ranges for ${temp.label.toLowerCase()} and hold pressure` : `Use these ranges to start a DOE`}
          </button>
          {applied && (
            <>
              <span className="small">✓ Applied to Design tab.</span>
              {go && (
                <button className="link" onClick={() => go('design')}>
                  Go to Design →
                </button>
              )}
            </>
          )}
          {study.runs.length > 0 && <span className="muted small">Runs already exist; change factor ranges on the Design tab before creating new runs.</span>}
        </div>
      )}
    </>
  )
}

// Panel --------------------------------------------------------------------------------------

const VIEWS: Record<GuideKey, (p: { study: Study; ws: Workspace; go?: (id: SectionId) => void }) => ReactNode> = {
  viscosity: ViscosityStudy,
  balance: BalanceStudy,
  pressureDrop: PressureDropStudy,
  gateSeal: GateSealStudy,
  cooling: CoolingStudy,
  window: WindowStudy,
}

const RESULT_VIEWS: Record<GuideKey, (p: { study: Study }) => ReactNode> = {
  viscosity: ViscosityResultView,
  balance: BalanceResultView,
  pressureDrop: PressureDropResultView,
  gateSeal: GateSealResultView,
  cooling: CoolingResultView,
  window: WindowResultView,
}

/** A study's chart and suggestion, read-only (for the report). */
export function GuideResult({ study, k }: { study: Study; k: GuideKey }) {
  const View = RESULT_VIEWS[k]
  return <View study={study} />
}

export function GuidePanel({ ws, study, go }: { ws: Workspace; study: Study; go?: (id: SectionId) => void }) {
  const [active, setActive] = useState<GuideKey>('viscosity')
  const index = GUIDE_STUDIES.findIndex((s) => s.key === active)
  const info = GUIDE_STUDIES[index]
  const next = GUIDE_STUDIES[index + 1]
  const View = VIEWS[active]
  const current = study.guide?.[active]
  const status = statusOf(study, active)
  const setMeta = (p: { skipped?: boolean; notes?: string } & SettingsPatch) => patchGuide(ws, active, DEFAULTS[active](study) as never, (x) => ({ ...x, ...p }))
  return (
    <div className="guide">
      <nav className="card guide-nav" aria-label="Molding studies">
        <p className="muted small">The six scientific molding studies, in the order to run them: each one sets something the next relies on. Skip any that don’t apply; the report shows what was done.</p>
        <ol>
          {GUIDE_STUDIES.map((s) => {
            const st = statusOf(study, s.key)
            return (
              <li key={s.key}>
                <button className={s.key === active ? 'guide-item active' : 'guide-item'} aria-current={s.key === active ? 'step' : undefined} onClick={() => setActive(s.key)}>
                  <span>{s.title}</span>
                  <span className={`status-tag ${st}`}>{STATUS_LABEL[st]}</span>
                </button>
              </li>
            )
          })}
        </ol>
      </nav>
      <section className="card">
        <div className="row spread">
          <h2>{info.title}</h2>
          <span className={`status-tag ${status}`}>{STATUS_LABEL[status]}</span>
        </div>
        <p>{info.why}</p>
        <p className="muted small">
          <strong>How:</strong> {info.how}
        </p>
        {current?.skipped ? (
          <p className="muted">Skipped. The report will flag it.</p>
        ) : (
          <>
            <View study={study} ws={ws} go={go} />
            <ProcessSettings key={active} study={study} k={active} onChange={setMeta} />
          </>
        )}
        <label className="field">
          <span>Notes</span>
          <textarea rows={2} value={current?.notes ?? ''} onChange={(e) => setMeta({ notes: e.target.value })} placeholder="Material lot, press, anything that affects the result" />
        </label>
        <label className="check">
          <input type="checkbox" checked={!!current?.skipped} onChange={(e) => setMeta({ skipped: e.target.checked })} />
          Skip this study
        </label>
        <div className="row">
          {next ? (
            <button className="btn" onClick={() => setActive(next.key)}>
              Next: {next.title} →
            </button>
          ) : (
            go && (
              <button className="btn primary" onClick={() => go(doeEnabled(study) ? 'design' : 'report')}>
                Next: {doeEnabled(study) ? 'Design' : 'Report'} →
              </button>
            )
          )}
        </div>
      </section>
    </div>
  )
}

