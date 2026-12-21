import { useEffect, useState, type ReactNode } from 'react'
import type { SectionId } from '../app/sections'
import { GUIDE_STUDIES, maxPressure, pressRatio, statusOf } from '../guide/info'
import {
  balanceVerdict,
  cavityBalance,
  shortShotSeries,
  coolingTime,
  DEFAULT_ALLOWABLE_IMBALANCE,
  DEFAULT_FLAT_THRESHOLD,
  DEFAULT_RECOVERY_RANGE,
  DEFAULT_SEAL_TOLERANCE,
  gateSeal,
  gateSealWeight,
  packHold,
  packHoldSignals,
  PACK_GAIN,
  pressureDrop,
  processWindow,
  screwRecovery,
  viscosityCurve,
  type GuideKey,
  type GuideStatus,
} from '../guide/studies'
import { fullRange, TEMPERATURE_PRESETS, type TemperatureKind } from '../study/material'
import { FACTOR_PRESETS, factorFromPreset } from '../study/presets'
import { doeEnabled, type Guide, type Study } from '../study/schema'
import { fromDisplay, toDisplay, unitLabel, type Quantity } from '../study/units'
import type { Workspace } from '../study/useWorkspace'
import { fmt } from './chartUtils'
import { rowSource } from './chartSelection'
import { ParetoChart, ScatterChart } from './charts'
import { useDialog } from './dialogContext'
import { formatValue } from './format'
import { MaterialChecks } from './MaterialCard'
import { rangeText } from './materialText'
import { useStepHeading } from './useStepHeading'
import { MeasurementReview } from './MeasurementReview'
import { guideChecks, readingId } from './measurementChecks'
import { NumberField } from './NumberField'
import { PressBar, RecordedSettings } from './PressBar'
import { usePressEntry, type PressMode } from './pressEntry'
import { ProcessSettings, type SettingsPatch } from './ProcessSettings'

const STATUS_LABEL: Record<GuideStatus, string> = { done: 'Done', skipped: 'Skipped', open: 'Not done' }

function patchGuide<K extends GuideKey>(ws: Workspace, key: K, fallback: NonNullable<Guide[K]>, change: (g: NonNullable<Guide[K]>) => NonNullable<Guide[K]>) {
  ws.update((s) => ({ ...s, guide: { ...s.guide, [key]: change((s.guide?.[key] ?? fallback) as NonNullable<Guide[K]>) } }))
}

const DEFAULTS: { [K in GuideKey]: (study: Study) => NonNullable<Guide[K]> } = {
  viscosity: () => ({ rows: Array.from({ length: 10 }, () => ({ speed: null, fillTime: null, pressure: null })) }),
  balance: (study) => ({ rows: Array.from({ length: 5 }, () => new Array(study.cavities).fill(null)) }),
  pressureDrop: () => ({
    rows: ['Nozzle (air shot)', 'End of runner', 'Past the gate', 'Part at transfer'].map((segment) => ({ segment, pressure: null })),
  }),
  gateSeal: () => ({ rows: [1, 2, 3, 4, 5, 6, 7, 8].map((time) => ({ time, weight: null })) }),
  cooling: () => ({ label: 'Critical dimension', quantity: 'length', rows: Array.from({ length: 6 }, () => ({ time: null, value: null })) }),
  window: () => ({ temperature: 'melt', rows: [] }),
  screwRecovery: (study) => {
    const ratio = pressRatio(study)
    const startPsi = [600, 700, 800, 900]
    return {
      maxRange: DEFAULT_RECOVERY_RANGE,
      rows: startPsi.map((p) => ({
        backPressure: fromDisplay(p, 'pressure', 'imperial') / ratio,
        times: [null, null, null],
      })),
    }
  },
}

/** Plastic-pressure reading in the study's units, e.g. "18,000 psi". */
function pressureText(v: number, study: Study) {
  return formatValue(v, 'pressure', study)
}

// Shared pieces -------------------------------------------------------------------------------

function Suggestion({ children, tone = 'info', headline }: { children: ReactNode; tone?: 'info' | 'warn'; headline?: string }) {
  return (
    <div className={tone === 'warn' ? 'suggestion warn-box' : 'suggestion'}>
      {headline && <strong className="result-headline">{headline}</strong>}
      {children}
    </div>
  )
}

/** The press's intensification ratio, shown read-only: it is set once on the press in Study setup. */
function RatioNote({ study }: { study: Study }) {
  const m = study.machine
  if (!m) {
    return <p className="muted small">Pressures are taken as plastic pressure. If the press shows hydraulic pressure, add the press and its intensification ratio on the Study page.</p>
  }
  if (m.pressureDisplay !== 'hydraulic') {
    return <p className="muted small">{m.name || 'The press'} shows plastic pressure, so readings are used as entered (intensification ratio 1). Change it on the Study page.</p>
  }
  if (m.intensificationRatio === undefined) {
    return (
      <Suggestion tone="warn">
        {m.name || 'The press'} shows hydraulic pressure but has no intensification ratio, so readings are used as entered. Enter the ratio on the Study page to convert them to plastic pressure.
      </Suggestion>
    )
  }
  return (
    <p className="muted small">
      {m.name || 'The press'} shows hydraulic pressure: readings are multiplied by its intensification ratio of {fmt(m.intensificationRatio)} to get plastic pressure. Change it on the Study page.
    </p>
  )
}

const pct = (v: number) => `${Number(v.toPrecision(6))}%`

/** A positive percentage setting, such as a study's pass/fail threshold. */
function PercentField({ label, value, units, onChange, hint }: { label: string; value: number; units: Study['units']; onChange: (v: number) => void; hint: string }) {
  return (
    <div className="row">
      <NumberField label={label} value={value} quantity="none" units={units} onChange={(v) => v !== undefined && v > 0 && onChange(v)} />
      <span className="muted small grow">{hint}</span>
    </div>
  )
}

type SmoothKey = 'viscosity' | 'gateSeal' | 'cooling'

/** Turns monotone smoothing of noisy readings on or off for a study (on by default). */
function SmoothToggle<K extends SmoothKey>({ study, ws, k, hint }: { study: Study; ws: Workspace; k: K; hint: string }) {
  const g = study.guide?.[k] ?? DEFAULTS[k](study)
  return (
    <div className="row">
      <label className="check">
        <input
          type="checkbox"
          checked={g.smooth !== false}
          onChange={(e) => patchGuide(ws, k, DEFAULTS[k](study), (x) => ({ ...x, smooth: e.target.checked ? undefined : false }))}
        />
        Smooth noisy readings
      </label>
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

function RowsTable<R>({ study, rows, columns, onChange, newRow, extra, table = 'main' }: { table?: string; study: Study; rows: R[]; columns: Column<R>[]; onChange: (rows: R[]) => void; newRow: () => R; extra?: { label: string; value: (r: R, i: number) => ReactNode } }) {
  return (
    <div className="table-wrap">
      <table className="entry measurements">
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
              {columns.map((c, j) => (
                <td key={c.label}>
                  <NumberField reading={readingId(table, i, j)} hideLabel label={c.label} row={i + 1} value={c.get(r) ?? undefined} quantity={c.quantity} units={study.units} onChange={(v) => onChange(rows.map((x, j) => (j === i ? c.set(x, v ?? null) : x)))} />
                </td>
              ))}
              {extra && <td className="num" data-label={extra.label}>{extra.value(r, i)}</td>}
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

function ViscosityResultView({ study, report = false, chartOnly = false }: { study: Study; report?: boolean; chartOnly?: boolean }) {
  const g = study.guide?.viscosity
  if (!g) return null
  const max = maxPressure(study)
  const r = viscosityCurve(g, max, pressRatio(study))
  if (r.points.length < 2) return <p className="muted">Enter at least two speeds to draw the curve (three to find where it levels off).</p>
  const visc = (v: number) => toDisplay(v, 'pressure', study.units)
  const byShear = r.xAxis === 'shear'
  const xVal = (p: (typeof r.points)[number]) => (byShear ? p.shearRate : toDisplay(p.speed, 'speed', study.units))
  const limited = r.points.filter((p) => p.pressureLimited)
  const limitedFrom = limited[0]
  const reliable = r.points.filter((p) => !p.pressureLimited)
  const flatLabel =
    r.flatFrom === null
      ? ''
      : byShear
        ? `${fmt(r.flatFrom)} 1/s${r.flatSpeed !== null ? ` (about ${formatValue(r.flatSpeed, 'speed', study)})` : ''}`
        : formatValue(r.flatFrom, 'speed', study)
  const chart = (
    <ScatterChart
      title={byShear ? 'Relative viscosity vs effective shear rate' : 'Relative viscosity vs injection speed'}
      points={r.points.map((p) => ({
        x: xVal(p),
        y: visc(p.viscosity),
        source: rowSource(p.rowIndex,
          `${formatValue(p.speed, 'speed', study)} · ${fmt(p.shearRate)} 1/s · ${fmt(visc(p.viscosity))} ${viscosityUnit(study)}`,
          [[0, 'Injection speed'], [1, 'Fill time'], [2, 'Peak pressure']], p.pressureLimited ? 'Pressure-limited' : undefined),
        label: p.pressureLimited ? 'Pressure-limited' : `${formatValue(p.speed, 'speed', study)} (${fmt(p.shearRate)} 1/s)`,
        highlight: true,
        group2: p.pressureLimited,
      }))}
      xLabel={byShear ? 'Effective shear rate, 1 / fill time (1/s)' : `Injection speed (${unitLabel('speed', study.units)})`}
      yLabel={`Relative viscosity (${viscosityUnit(study)})`}
      guideLabel={flatLabel ? `Level-off point · ${flatLabel}` : undefined}
      legend={limited.length > 0 ? ['Usable', 'Pressure-limited'] : undefined}
      connect={!r.smooth}
      curve={r.smooth ? r.points.flatMap((p) => (p.smoothed === undefined ? [] : [{ x: xVal(p), y: visc(p.smoothed) }])) : undefined}
      vline={
        r.flatFrom !== null
          ? { x: byShear ? r.flatFrom : toDisplay(r.flatFrom, 'speed', study.units), label: 'Levels off' }
          : undefined
      }
    />
  )
  if (chartOnly) return chart
  return (
    <>
      {chart}
      <Suggestion headline={flatLabel ? `Curve levels off at ${flatLabel}` : undefined}>
        {r.flatFrom !== null
          ? 'Set the injection speed close to this knee. Increase it only if the part needs it. Back off for burns, jetting, gate blush or flash.'
          : r.method === 'wr'
            ? r.points.length >= 3
              ? 'The curve doesn’t fall to the Wareham & Ratzlaff target in the speeds tested. Add faster speeds if the press allows.'
              : 'Enter at least three speeds to apply the rule.'
            : r.points.length >= 3
              ? 'The curve has not leveled off yet. Add faster speeds if the press allows; otherwise use the fastest stable speed, and include injection speed as a factor if you run a DOE.'
              : 'Enter at least three speeds to find the flat region.'}
      </Suggestion>
      {r.flatFrom !== null && (
        <details className="method-details" open={report}>
          <summary>How the level-off point was calculated</summary>
          <p className="small muted">
            {r.method === 'wr'
              ? `The Wareham & Ratzlaff rule (Johnson eq. 11.5) uses a viscosity of ${fmt(visc(r.selectedViscosity!))} ${viscosityUnit(study)}, 2.5% of the range above the minimum.`
              : `Each faster step changes viscosity by less than ${pct(g.threshold ?? DEFAULT_FLAT_THRESHOLD)}.`}
            {r.smooth && ' The calculation uses the smoothed line so viscosity never rises with speed.'}
          </p>
        </details>
      )}
      {r.method === 'wr' && r.points.length >= 3 && !r.wideRange && (
        <Suggestion tone="warn">
          The Wareham & Ratzlaff rule expects a wide range of speeds: Johnson keeps adding slower speeds until the slowest fill time is at least 10 s or 40 times the fastest. With a narrower range the target sits higher on the curve.
        </Suggestion>
      )}
      {limitedFrom !== undefined && (
        <Suggestion tone="warn">
          From {byShear ? `${fmt(limitedFrom.shearRate)} 1/s (${formatValue(limitedFrom.speed, 'speed', study)})` : formatValue(limitedFrom.speed, 'speed', study)} the peak pressure is at or above 90% of the press maximum, so the press may not hold the set speed there
          {reliable.length >= 3 ? ' and those points are excluded from the level-off check.' : ' and the curve isn’t reliable.'}
        </Suggestion>
      )}
    </>
  )
}

function ViscosityStudy({ study, ws }: { study: Study; ws: Workspace }) {
  const g = study.guide?.viscosity ?? DEFAULTS.viscosity(study)
  const r = viscosityCurve(g, maxPressure(study), pressRatio(study))
  const xAxis = g.xAxis ?? 'speed'
  type Row = (typeof g.rows)[number]
  const set = (rows: Row[]) => patchGuide(ws, 'viscosity', DEFAULTS.viscosity(study), (x) => ({ ...x, rows }))
  const method = g.method ?? 'wr'
  const setMethod = (m: 'step' | 'wr') => patchGuide(ws, 'viscosity', DEFAULTS.viscosity(study), (x) => ({ ...x, method: m === 'wr' ? undefined : 'step' }))
  const setAxis = (axis: 'speed' | 'shear') => patchGuide(ws, 'viscosity', DEFAULTS.viscosity(study), (x) => ({ ...x, xAxis: axis === 'speed' ? undefined : 'shear' }))
  const pointsByRow = new Map(r.points.map((p) => [p.rowIndex, p]))
  return (
    <>
      <RatioNote study={study} />
      <details className="method-details">
        <summary>Calculation settings · {method === 'wr' ? 'Wareham & Ratzlaff' : 'Level-off change'}{g.smooth !== false && ' · Smoothed'}</summary>
        <div className="method-controls">
          <fieldset className="field">
            <legend>How to pick the speed</legend>
            <div className="segmented">
              <button className={method === 'wr' ? 'active' : ''} aria-pressed={method === 'wr'} onClick={() => setMethod('wr')}>
                Wareham &amp; Ratzlaff
              </button>
              <button className={method === 'step' ? 'active' : ''} aria-pressed={method === 'step'} onClick={() => setMethod('step')}>
                Level-off change
              </button>
            </div>
          </fieldset>
          {method === 'step' ? (
            <PercentField
              label="Level-off change (%)"
              value={g.threshold ?? DEFAULT_FLAT_THRESHOLD}
              units={study.units}
              onChange={(threshold) => patchGuide(ws, 'viscosity', DEFAULTS.viscosity(study), (x) => ({ ...x, threshold }))}
              hint="Viscosity counts as leveled off once each faster step changes it by less than this. 10% is typical. Worked out against injection speed whichever axis is shown."
            />
          ) : (
            <p className="muted small">Picks the speed where relative viscosity falls to its minimum plus 2.5% of its range, so it is judged against the curve’s whole drop and always lands inside the speeds tested (Wareham &amp; Ratzlaff, SPE ANTEC 1999; Johnson, Practical Statistical Methods for Injection Molding, eq. 11.5). Run speeds each about 2/3 of the one before, down to a fill time of 10 s or 40 times the fastest.</p>
          )}
          <SmoothToggle
            study={study}
            ws={ws}
            k="viscosity"
            hint="Averages out readings that go the wrong way (viscosity rising with speed) before the rule is applied. It assumes no curve shape, so noise or a few speeds can’t stop the curve from leveling off."
          />
        </div>
      </details>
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
  // Preserve the original shot numbers when some cavities have blank readings.
  const shots = r.means.map((_, c) => g.rows.flatMap((row, i) => {
    const w = row[c]
    if (w == null || !Number.isFinite(w)) return []
    const name = `Cavity ${c + 1}`
    const detail = formatValue(w, 'mass', study)
    return [{
      x: c + 1, y: toDisplay(w, 'mass', study.units), label: `${name}, shot ${i + 1}`, highlight: false,
      source: rowSource(i, detail, [[c, `Shot ${i + 1} · ${detail}`]], name),
    }]
  }))
  const shotPoints = shots.flatMap((group) => group.length > 1 ? group : [])
  const meanPoints = r.means.flatMap((m, c) => {
    if (m === null) return []
    const label = `Cavity ${c + 1} mean`
    const fields = shots[c].map((p) => p.source.fields[0])
    return [{
      x: c + 1, y: toDisplay(m, 'mass', study.units), label, highlight: true,
      source: { label, detail: `${formatValue(m, 'mass', study)} · ${fields.length} ${fields.length === 1 ? 'shot' : 'shots'}`, fields, aggregate: fields.length > 1 },
    }]
  })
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
      <Suggestion tone={verdict === 'poor' ? 'warn' : 'info'} headline={`Cavity spread · ${r.imbalance.toFixed(1)}% of the average`}>
        Cavity {r.lightest! + 1} was lightest and cavity {r.heaviest! + 1} heaviest over {r.shots} shot{r.shots === 1 ? '' : 's'}. The largest single cavity is {r.maxVariation!.toFixed(1)}% from the average.{' '}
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
        table="series"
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
  const r = pressureDrop(g, max, pressRatio(study))
  if (!r.segments.length) return <p className="muted">Enter a pressure for at least one segment.</p>
  const unit = unitLabel('pressure', study.units)
  return (
    <>
      <ParetoChart
        title="Peak plastic pressure at the end of each segment"
        items={r.segments.map((s) => {
          const detail = `${pressureText(s.pressure, study)} (drop ${pressureText(s.drop, study)})`
          return {
            label: s.segment || 'Segment', value: toDisplay(s.pressure, 'pressure', study.units), detail, active: true,
            source: rowSource(s.rowIndex, detail, [[0, 'Peak pressure']], s.segment),
          }
        })}
        reference={max ? toDisplay(max, 'pressure', study.units) : undefined}
        referenceLabel={max ? `Press max ${fmt(toDisplay(max, 'pressure', study.units))} ${unit}` : undefined}
        valueLabel={`Plastic pressure (${unit})`}
        keepOrder
      />
      <Suggestion tone={r.verdict === 'limited' ? 'warn' : 'info'} headline={r.usage === null ? undefined : `Fill pressure · ${(r.usage * 100).toFixed(0)}% of press maximum`}>
        {r.usage === null
          ? 'Enter the press’s maximum injection pressure on the Study tab to check for a pressure limit.'
          : r.verdict === 'limited'
            ? 'The process is pressure-limited: the press can’t hold the set speed. Raise melt temperature, open the gate or runner, or move to a larger press before going further.'
            : r.verdict === 'tight'
              ? 'There is little headroom: watch for pressure-limited shots, and keep injection speed out of any DOE.'
              : 'There is enough headroom.'}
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
      <RatioNote study={study} />
      <div className="table-wrap">
        <table className="entry measurements segments">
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
                <td data-label="Flow segment">
                  <input aria-label={`Segment ${i + 1} name`} value={r.segment} onChange={(e) => set(g.rows.map((x, j) => (j === i ? { ...x, segment: e.target.value } : x)))} />
                </td>
                <td>
                  <NumberField reading={readingId('main', i, 0)} hideLabel label={`${r.segment} pressure`} value={r.pressure ?? undefined} quantity="pressure" units={study.units} onChange={(v) => set(g.rows.map((x, j) => (j === i ? { ...x, pressure: v ?? null } : x)))} />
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

function GateSealResultView({ study, chartOnly = false }: { study: Study; chartOnly?: boolean }) {
  const g = study.guide?.gateSeal
  if (!g) return null
  const r = gateSeal(g, study.cavities)
  if (r.points.length < 3) return <p className="muted">Enter at least three hold times with weights.</p>
  const mass = (v: number) => toDisplay(v, 'mass', study.units)
  const multi = r.cavities.length > 1
  const sealed = r.cavities.filter((c) => c.sealTime !== null && !c.stillRising)
  const spread = sealed.length > 1 ? Math.max(...sealed.map((c) => c.sealTime!)) - Math.min(...sealed.map((c) => c.sealTime!)) : 0
  const chart = (
    <ScatterChart
      title={multi ? `Part weight vs hold time (cavity ${r.cavities[r.governing].cavity + 1}, the last to seal, highlighted)` : 'Part weight vs hold time'}
      points={r.cavities.flatMap((cav, i) => cav.points.map((p) => ({
        x: p.time, y: mass(p.weight), highlight: i === r.governing, label: multi ? `Cavity ${cav.cavity + 1}` : undefined,
        source: rowSource(p.rowIndex, `${fmt(p.time)} s · ${formatValue(p.weight, 'mass', study)}`,
          [[cav.cavity + 1, 'Part weight'], [0, 'Hold time']], `Cavity ${cav.cavity + 1}`),
      })))}
      guideLabel={r.suggested !== null ? `Weight plateau from ${fmt(r.sealTime!)} s · Suggested hold ${fmt(r.suggested)} s` : undefined}
      xBand={r.sealTime !== null ? [r.sealTime, r.points.at(-1)!.time] : undefined}
      xLabel="Hold time (s)"
      yLabel={`Part weight (${unitLabel('mass', study.units)})`}
      connect={!multi && g.smooth === false}
      curve={g.smooth === false ? undefined : r.points.map((p) => ({ x: p.time, y: mass(p.smoothed) }))}
      vline={r.sealTime !== null ? { x: r.sealTime, label: 'Gate sealed' } : undefined}
    />
  )
  if (chartOnly) return chart
  return (
    <>
      {chart}
      <Suggestion tone={r.stillRising ? 'warn' : 'info'} headline={r.stillRising ? 'Gate still open' : `Suggested hold time · ${fmt(r.suggested!)} s`}>
        {r.stillRising
          ? 'The weight is still rising at the longest hold time tested, so the gate hasn’t sealed. Add longer hold times.'
          : `The gate seals at about ${fmt(r.sealTime!)} s (the weight stays within ${pct(g.tolerance ?? DEFAULT_SEAL_TOLERANCE)} of its maximum from there). Use a hold time of about ${fmt(r.suggested!)} s, which adds a margin of at least 1 s, and take the same time off cooling if you lengthen hold. If you run a DOE, keep hold time out of it for a cold runner, or range it above the seal time.`}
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
      <PackHoldAlert study={study} />
      <PackHoldResultView study={study} />
    </>
  )
}

/** Signs in the gate seal curve, gate type or material that pack and hold should be set separately (Kulkarni 8.15). */
function PackHoldAlert({ study }: { study: Study }) {
  const g = study.guide?.gateSeal
  if (!g) return null
  const r = gateSeal(g, study.cavities)
  if (r.points.length < 3) return null
  const s = packHoldSignals(g, r, study.material?.name)
  if (!s.recommend) return null
  if (s.gate === 'valve') {
    return (
      <Suggestion>
        With a valve gate the gate closes mechanically, so there is a pack phase and no hold (Kulkarni p207). Read this curve as weight against the time the valve stays open, and close the valve once the weight levels off.
      </Suggestion>
    )
  }
  const final = r.points.at(-1)!
  const atPack = s.suggestedPackTime === null ? null : r.points.find((p) => p.time === s.suggestedPackTime)
  const reasons: string[] = []
  if (s.neverLevels) reasons.push('the weight never levels off in the hold times tested')
  if (s.creep && atPack)
    reasons.push(
      `the weight slows down at about ${fmt(atPack.time)} s but keeps creeping up afterwards (${(((final.smoothed - atPack.smoothed) / final.smoothed) * 100).toFixed(2)}% more by ${fmt(final.time)} s), so the later “seal” is mostly overpacking`,
    )
  if (s.lateJump !== null) reasons.push(`the weight was flat and then rose again at ${fmt(s.lateJump)} s, which can mean the frozen gate is being forced and stress packed into the gate area (Kulkarni p206)`)
  if (s.gate === 'hot') reasons.push('a hot runner gate stays molten, so it never seals while plastic can still move')
  if (s.gate === 'sprue') reasons.push('a sprue gate is large and slow to freeze, and waiting for it builds stress at the gate')
  if (s.softMaterial) reasons.push('polyolefins and elastomers often keep gaining weight and don’t settle in this study')
  const strong = s.neverLevels || s.creep || s.lateJump !== null
  return (
    <Suggestion tone={strong ? 'warn' : 'info'}>
      Consider setting pack and hold separately: {reasons.join('; ')}.{' '}
      {s.suggestedPackTime !== null
        ? `Packing slows to under ${PACK_GAIN_TEXT} of the part weight per second at about ${fmt(s.suggestedPackTime)} s, a starting pack time. `
        : ''}
      Kulkarni’s procedure (8.15): pack at this pressure for the pack time, then find the lowest hold pressure and the shortest hold time that keep the pack-only weight.
    </Suggestion>
  )
}

/** Results of the pack and hold step, when it has been run. */
function PackHoldResultView({ study }: { study: Study }) {
  const g = study.guide?.gateSeal
  if (!g?.packHold) return null
  const r = packHold(g)
  const ph = g.packHold
  const p = (v: number | null | undefined) => (v === null || v === undefined ? '–' : formatValue(v, 'pressure', study))
  const t = (v: number | null | undefined) => (v === null || v === undefined ? '–' : `${fmt(v)} s`)
  if (r.target === null) return <p className="muted small">Pack and hold: weigh a pack-only part (hold time 0) to set the target weight.</p>
  return (
    <Suggestion>
      Pack {p(ph.packPressure)} for {t(ph.packTime)}, then hold {p(r.holdPressure)} for {t(r.holdTime)}, keeping the pack-only weight of {formatValue(r.target, 'mass', study)}.
      {r.holdPressure === null && ' Step hold pressure down until the weight drops below the pack-only weight to find the hold pressure.'}
      {r.pressureUnbracketed && ' Weight has not dropped at the lowest hold pressure tested; keep stepping hold pressure down.'}
      {r.holdTime === null && ' Step hold time down 1 s at a time until the weight drops to find the hold time.'}
      {r.timeUnbracketed && ' Weight has not dropped at the shortest hold time tested; keep stepping hold time down.'}
    </Suggestion>
  )
}

const PACK_GAIN_TEXT = `${PACK_GAIN}%`

const GATE_TYPES: { value: NonNullable<NonNullable<Guide['gateSeal']>['gate']>; label: string }[] = [
  { value: 'cold', label: 'Cold runner' },
  { value: 'hot', label: 'Hot runner' },
  { value: 'sprue', label: 'Sprue gate' },
  { value: 'valve', label: 'Valve gate' },
]

/** Kulkarni 8.15 (p207–209): pack-only weight, then hold pressure and hold time stepped down. */
function PackHoldStep({ study, ws }: { study: Study; ws: Workspace }) {
  const g = study.guide?.gateSeal ?? DEFAULTS.gateSeal(study)
  const r = gateSeal(g, study.cavities)
  const signals = r.points.length >= 3 ? packHoldSignals(g, r, study.material?.name) : null
  const ph = g.packHold
  type PH = NonNullable<typeof ph>
  const patch = (next: Partial<PH> | null) =>
    patchGuide(ws, 'gateSeal', DEFAULTS.gateSeal(study), (x) => {
      if (next === null) {
        const { packHold: _drop, ...rest } = x
        return rest
      }
      return { ...x, packHold: { pressureRows: [], timeRows: [], ...x.packHold, ...next } }
    })
  if (!ph) {
    if (g.gate === 'valve') return null
    return (
      <div className="row">
        <button className="btn" onClick={() => patch({ packPressure: g.settings?.hold ?? null, packTime: signals?.suggestedPackTime ?? null, pressureRows: [], timeRows: [] })}>
          Separate pack and hold
        </button>
        <span className="muted small grow">Adds Kulkarni’s pack and hold procedure to this study.</span>
      </div>
    )
  }
  type PRow = PH['pressureRows'][number]
  type TRow = PH['timeRows'][number]
  return (
    <section className="subsection">
      <div className="row spread">
        <h4>Pack and hold</h4>
        <button className="link danger" onClick={() => patch(null)}>
          Remove pack and hold
        </button>
      </div>
      <ol className="muted small">
        <li>Pack: use the pressure from the curve above and a pack time where the weight gain slows (about {PACK_GAIN_TEXT} per second).</li>
        <li>Mold with that pack and no hold (hold time 0) and weigh the part: the pack-only weight.</li>
        <li>Add a hold stage at the pack pressure, then step hold pressure down (about 250 psi plastic at a time) and weigh each part.</li>
        <li>At the hold pressure found, step hold time down 1 s at a time and weigh each part.</li>
      </ol>
      <div className="grid">
        <NumberField reading={readingId('pack', 0, 0)} label="Pack pressure" value={ph.packPressure ?? undefined} quantity="pressure" units={study.units} onChange={(v) => patch({ packPressure: v ?? null })} />
        <NumberField reading={readingId('pack', 0, 1)} label="Pack time" value={ph.packTime ?? undefined} quantity="time" units={study.units} onChange={(v) => patch({ packTime: v ?? null })} />
        <NumberField reading={readingId('pack', 0, 2)} label="Pack-only weight" value={ph.packOnlyWeight ?? undefined} quantity="mass" units={study.units} onChange={(v) => patch({ packOnlyWeight: v ?? null })} />
      </div>
      <p className="small">Hold pressure step-down</p>
      <RowsTable<PRow>
        table="pressure"
        study={study}
        rows={ph.pressureRows}
        onChange={(pressureRows) => patch({ pressureRows })}
        newRow={() => ({ pressure: null, weight: null })}
        columns={[
          { label: 'Hold pressure', quantity: 'pressure', get: (x) => x.pressure, set: (x, v) => ({ ...x, pressure: v }) },
          { label: 'Part weight', quantity: 'mass', get: (x) => x.weight, set: (x, v) => ({ ...x, weight: v }) },
        ]}
      />
      <p className="small">Hold time step-down</p>
      <RowsTable<TRow>
        table="time"
        study={study}
        rows={ph.timeRows}
        onChange={(timeRows) => patch({ timeRows })}
        newRow={() => ({ time: null, weight: null })}
        columns={[
          { label: 'Hold time', quantity: 'time', get: (x) => x.time, set: (x, v) => ({ ...x, time: v }) },
          { label: 'Part weight', quantity: 'mass', get: (x) => x.weight, set: (x, v) => ({ ...x, weight: v }) },
        ]}
      />
    </section>
  )
}

function GateSealStudy({ study, ws }: { study: Study; ws: Workspace }) {
  const g = study.guide?.gateSeal ?? DEFAULTS.gateSeal(study)
  type Row = (typeof g.rows)[number]
  return (
    <>
      <label className="field">
        <span>Gate type</span>
        <select
          value={g.gate ?? 'cold'}
          onChange={(e) => patchGuide(ws, 'gateSeal', DEFAULTS.gateSeal(study), (x) => ({ ...x, gate: e.target.value === 'cold' ? undefined : (e.target.value as 'hot' | 'sprue' | 'valve') }))}
        >
          {GATE_TYPES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
      </label>
      <PercentField
        label="Gate sealed weight change (%)"
        value={g.tolerance ?? DEFAULT_SEAL_TOLERANCE}
        units={study.units}
        onChange={(tolerance) => patchGuide(ws, 'gateSeal', DEFAULTS.gateSeal(study), (x) => ({ ...x, tolerance }))}
        hint={`The gate counts as sealed once the part weight stays within this much of its maximum. 0.1% is typical.${study.cavities > 1 ? ' Weigh every cavity: the one that seals last sets the hold time, and different seal times between cavities can point to a tooling problem.' : ''}`}
      />
      <SmoothToggle
        study={study}
        ws={ws}
        k="gateSeal"
        hint={`Part weight can only rise with hold time, so a reading that dips is averaged with its neighbours before the seal time is read.${study.cavities > 1 ? ' The line follows the cavity that seals last.' : ''}`}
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
      <GateSealResultView study={{ ...study, guide: { ...study.guide, gateSeal: g } }} />
      <PackHoldStep study={study} ws={ws} />
    </>
  )
}

// 5. Cooling time ----------------------------------------------------------------------------

function CoolingResultView({ study, chartOnly = false }: { study: Study; chartOnly?: boolean }) {
  const g = study.guide?.cooling
  if (!g) return null
  const r = coolingTime(g)
  if (r.points.length < 3) return <p className="muted">Enter at least three cooling times with measurements.</p>
  const d = (v: number | undefined) => (v === undefined ? undefined : toDisplay(v, g.quantity, study.units))
  const unit = unitLabel(g.quantity, study.units)
  const invalidSpec = g.specLow !== undefined && g.specHigh !== undefined && g.specLow > g.specHigh
  const usable: [number, number] | undefined = !invalidSpec && !r.unbracketed && r.shortest !== null
    ? [r.shortest, r.points.at(-1)!.time] : undefined
  const chart = (
    <ScatterChart
      title={`${g.label || 'Measurement'} vs cooling time`}
      points={r.points.map((p) => ({
        x: p.time, y: d(p.value)!, highlight: true,
        source: rowSource(p.rowIndex, `${fmt(p.time)} s · ${formatValue(p.value, g.quantity, study)}`,
          [[1, g.label || 'Measurement'], [0, 'Cooling time']]),
      }))}
      guideLabel={usable
        ? `${r.basis === 'spec' ? 'In spec' : 'Stable'} · ${fmt(usable[0])}${usable[0] === usable[1] ? '' : `–${fmt(usable[1])}`} s tested${g.smooth === false ? '' : ' · Smoothed'}`
        : undefined}
      xBand={usable}
      xLabel="Cooling time (s)"
      yLabel={unit ? `${g.label || 'Measurement'} (${unit})` : g.label || 'Measurement'}
      connect={g.smooth === false}
      curve={g.smooth === false ? undefined : r.points.map((p) => ({ x: p.time, y: d(p.smoothed)! }))}
      band={!invalidSpec && (g.specLow !== undefined || g.specHigh !== undefined) ? [d(g.specLow), d(g.specHigh)] : undefined}
      vline={usable ? { x: usable[0], label: 'Shortest' } : undefined}
    />
  )
  if (chartOnly) return chart
  return (
    <>
      {chart}
      {invalidSpec ? (
        <Suggestion tone="warn">Spec low is above spec high. Fix the spec limits to find the shortest cooling time.</Suggestion>
      ) : (
        <Suggestion tone={r.shortest === null || r.unbracketed ? 'warn' : 'info'} headline={r.shortest === null || r.unbracketed ? undefined : `Cooling time · ${fmt(r.shortest)} s`}>
          {r.shortest === null
            ? r.basis === 'spec'
              ? 'Even the longest cooling time tested is out of spec. Check the measurement, or the issue is not cooling.'
              : 'The measurement keeps changing at the longest time tested. Add longer cooling times.'
            : r.basis === 'spec'
              ? r.unbracketed
                ? `Every cooling time tested from ${fmt(r.shortest)} s was already inside the spec, so the spec boundary was not crossed. Test shorter cooling times or check when the measurement settles before reducing cycle time.`
                : `From ${fmt(r.shortest)} s every longer cooling time is in spec. Use about ${fmt(r.shortest)} s or a little more for margin.`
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
      <SmoothToggle
        study={study}
        ws={ws}
        k="cooling"
        hint="The measurement should move one way as cooling time grows, so readings that turn back are averaged with their neighbours before the shortest time is read."
      />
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

function WindowResultView({ study, chartOnly = false }: { study: Study; chartOnly?: boolean }) {
  const g = study.guide?.window
  if (!g) return null
  const r = processWindow(g)
  if (r.good.length + r.bad.length < 2) return <p className="muted">Judge at least two settings to draw the window.</p>
  const temp = TEMPERATURES[g.temperature].label
  const t = (v: number) => toDisplay(v, 'temperature', study.units)
  const p = (v: number) => toDisplay(v, 'pressure', study.units)
  const label = (o: string) => OUTCOMES.find((x) => x.value === o)?.label ?? o
  const setting = (s: (typeof r.good)[number], outcome: string) => ({
    x: t(s.temp), y: p(s.hold), label: outcome, highlight: true,
    source: rowSource(s.rowIndex, `${formatValue(s.temp, 'temperature', study)} · ${pressureText(s.hold, study)}`,
      [[0, temp], [1, 'Hold pressure']], outcome),
  })
  const chart = (
    <ScatterChart
      title={`Hold pressure vs ${temp.toLowerCase()}`}
      points={[
        ...r.good.map((s) => setting(s, 'Good')),
        ...r.bad.map((s) => ({ ...setting(s, label(s.outcome)), group2: true })),
      ]}
      xLabel={`${temp} (${unitLabel('temperature', study.units)})`}
      yLabel={`Hold pressure (${unitLabel('pressure', study.units)})`}
      legend={['Good', 'Defect']}
      guideLabel={r.temp && r.hold
        ? `Window · ${fmt(t(r.temp[0]))}–${formatValue(r.temp[1], 'temperature', study)} · ${fmt(p(r.hold[0]))}–${pressureText(r.hold[1], study)}`
        : undefined}
      box={r.temp && r.hold ? { x: [t(r.temp[0]), t(r.temp[1])], y: [p(r.hold[0]), p(r.hold[1])], label: 'Process window' } : undefined}
      tooltip={(pt) => `${pt.label} at ${fmt(pt.x)} ${unitLabel('temperature', study.units)}, ${fmt(pt.y)} ${unitLabel('pressure', study.units)}`}
    />
  )
  if (chartOnly) return chart
  return (
    <>
      {chart}
      <Suggestion tone={r.temp && r.hold ? 'info' : 'warn'} headline={r.temp && r.hold ? `${formatValue(r.temp[0], 'temperature', study)} – ${formatValue(r.temp[1], 'temperature', study)} · ${pressureText(r.hold[0], study)} – ${pressureText(r.hold[1], study)}` : undefined}>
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
        <table className="entry measurements">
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
                  <NumberField reading={readingId('main', i, 0)} hideLabel label={temp.label} row={i + 1} value={row.temp ?? undefined} quantity="temperature" units={study.units} onChange={(v) => set(g.rows.map((x, j) => (j === i ? { ...x, temp: v ?? null } : x)))} />
                </td>
                <td>
                  <NumberField reading={readingId('main', i, 1)} hideLabel label="Hold pressure" row={i + 1} value={row.hold ?? undefined} quantity="pressure" units={study.units} onChange={(v) => set(g.rows.map((x, j) => (j === i ? { ...x, hold: v ?? null } : x)))} />
                </td>
                <td data-label="Result">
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

// 7. Screw recovery --------------------------------------------------------------------------

function screwRecoveryOpts(study: Study) {
  const c = study.guide?.cooling && !study.guide.cooling.skipped ? coolingTime(study.guide.cooling).shortest ?? undefined : undefined
  return {
    ratio: pressRatio(study),
    screwDiameter: study.machine?.screwDiameter,
    maxSurfaceSpeed: study.material?.maxSurfaceSpeed,
    coolingTime: c,
  }
}

function ScrewRecoveryResultView({ study }: { study: Study }) {
  const g = study.guide?.screwRecovery
  if (!g) return null
  const opts = screwRecoveryOpts(study)
  const r = screwRecovery(g, opts)
  const pUnit = unitLabel('pressure', study.units)
  const showBack = (v: number) => toDisplay(v, 'pressure', study.units)
  return (
    <>
      {r.points.length >= 2 ? (
        <ScatterChart
          title="Recovery-time range vs back pressure"
          points={r.points.map((pt) => ({
            x: showBack(pt.backPressure), y: pt.range, highlight: pt.ok,
            source: rowSource(pt.rowIndex, `${pressureText(pt.backPressure, study)} · ${fmt(pt.range)} s range · ${fmt(pt.mean)} s mean`,
              [[0, 'Back pressure'], [1, 'Shot 1'], [2, 'Shot 2'], [3, 'Shot 3']], pt.ok ? 'Within limit' : 'Outside limit'),
          }))}
          guideLabel={`Target range · under ${fmt(r.maxRange)} s`}
          xLabel={`Back pressure (${pUnit}${study.machine?.pressureDisplay === 'hydraulic' ? ' hydraulic' : ''})`}
          yLabel="Recovery time range (s)"
          connect
          band={[0, r.maxRange]}
          vline={r.suggestedBackPressure !== null ? { x: showBack(r.suggestedBackPressure), label: 'Suggested' } : undefined}
        />
      ) : (
        <p className="muted">Enter at least two back pressure steps with two or more recovery times each.</p>
      )}
      {r.points.length >= 2 && (
        <Suggestion tone={r.suggestedBackPressure !== null ? 'info' : 'warn'} headline={r.suggestedBackPressure !== null ? `Back pressure · ${pressureText(r.suggestedBackPressure, study)}` : undefined}>
          {r.suggestedBackPressure !== null
            ? `Lowest back pressure with recovery-time range under ${fmt(r.maxRange)} s: ${pressureText(r.suggestedBackPressure, study)}${opts.ratio !== 1 ? ` (${pressureText(r.suggestedBackPressure * opts.ratio, study)} plastic)` : ''}. Recovery time: mean ${r.meanRecovery !== null ? `${fmt(r.meanRecovery)} s` : '–'}, slowest ${r.slowestRecovery !== null ? `${fmt(r.slowestRecovery)} s` : '–'}.`
            : `No tested back pressure achieved a recovery-time range under ${fmt(r.maxRange)} s. Step back pressure higher in ~${pressureText(fromDisplay(100, 'pressure', 'imperial') / opts.ratio, study)} increments.`}
        </Suggestion>
      )}
      {r.surfaceSpeed !== null && (
        <Suggestion tone={r.surfaceSpeedOver ? 'warn' : 'info'}>
          Screw surface speed: <strong>{formatValue(r.surfaceSpeed, 'speed', study)}</strong>
          {opts.maxSurfaceSpeed !== undefined
            ? r.surfaceSpeedOver
              ? ` — exceeds material max of ${formatValue(opts.maxSurfaceSpeed, 'speed', study)}. Lower screw rpm to reduce shear heating.`
              : ` — within material max of ${formatValue(opts.maxSurfaceSpeed, 'speed', study)}.`
            : '.'}
        </Suggestion>
      )}
      {r.coolingMargin !== null && (
        <Suggestion tone={r.tightCooling ? 'warn' : 'info'}>
          {r.tightCooling
            ? `The slowest recovery leaves only ${fmt(r.coolingMargin)} s before cooling ends (${fmt(opts.coolingTime!)} s). Raise screw speed (within surface-speed limit) or extend cooling so recovery finishes at least 1 s early.`
            : `The slowest recovery finishes ${fmt(r.coolingMargin)} s before cooling ends (${fmt(opts.coolingTime!)} s).`}
        </Suggestion>
      )}
    </>
  )
}

function ScrewRecoveryStudy({ study, ws }: { study: Study; ws: Workspace }) {
  const g = study.guide?.screwRecovery ?? DEFAULTS.screwRecovery(study)
  type Row = (typeof g.rows)[number]
  const patch = (p: Partial<typeof g>) => patchGuide(ws, 'screwRecovery', DEFAULTS.screwRecovery(study), (x) => ({ ...x, ...p }))
  const opts = screwRecoveryOpts(study)
  const r = screwRecovery(g, opts)
  const startLo = fromDisplay(600, 'pressure', 'imperial') / opts.ratio
  const startHi = fromDisplay(750, 'pressure', 'imperial') / opts.ratio
  const applyBackPressure = () => {
    if (r.suggestedBackPressure === null) return
    const targetKey: GuideKey = study.guide?.cooling ? 'cooling' : 'screwRecovery'
    ws.update((s) => {
      const prev = s.guide?.[targetKey] ?? DEFAULTS[targetKey](s)
      return {
        ...s,
        guide: {
          ...s.guide,
          [targetKey]: { ...prev, settings: { ...(prev.settings ?? {}), back: r.suggestedBackPressure! } },
        },
      }
    })
  }
  return (
    <>
      <RatioNote study={study} />
      <p className="muted small">
        Recommended start range: {pressureText(startLo, study)} to {pressureText(startHi, study)} (600–750 psi plastic
        {opts.ratio !== 1 ? `, divided by ratio ${fmt(opts.ratio)}` : ''}), raised in ~{pressureText(fromDisplay(100, 'pressure', 'imperial') / opts.ratio, study)} steps.
      </p>
      <div className="row">
        <NumberField reading={readingId('screw', 0, 0)} label="Screw speed" value={g.rpm ?? undefined} quantity="rotation" units={study.units} min={0} onChange={(v) => patch({ rpm: v ?? null })} />
        <NumberField
          label="Max recovery range (s)"
          value={g.maxRange ?? DEFAULT_RECOVERY_RANGE}
          quantity="time"
          units={study.units}
          min={0.1}
          onChange={(v) => patch({ maxRange: v !== undefined && v > 0 ? v : undefined })}
        />
      </div>
      <RowsTable<Row>
        study={study}
        rows={g.rows}
        onChange={(rows) => patch({ rows })}
        newRow={() => ({ backPressure: null, times: [null, null, null] })}
        columns={[
          { label: `Back pressure${opts.ratio !== 1 ? ' (hydraulic)' : ''}`, quantity: 'pressure', get: (x) => x.backPressure, set: (x, v) => ({ ...x, backPressure: v }) },
          ...[0, 1, 2].map((i) => ({
            label: `Shot ${i + 1}`,
            quantity: 'time' as Quantity,
            get: (x: Row) => x.times[i] ?? null,
            set: (x: Row, v: number | null): Row => {
              const times = Array.from({ length: 3 }, (_, j) => x.times[j] ?? null)
              times[i] = v
              return { ...x, times }
            },
          })),
        ]}
      />
      <ScrewRecoveryResultView study={{ ...study, guide: { ...study.guide, screwRecovery: g } }} />
      {r.suggestedBackPressure !== null && (
        <div className="row">
          <button type="button" className="btn" onClick={applyBackPressure}>
            Set back pressure to {pressureText(r.suggestedBackPressure, study)}
          </button>
          <span className="muted small">Writes the value into the {study.guide?.cooling ? 'cooling study' : 'current study'} process settings.</span>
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
  screwRecovery: ScrewRecoveryStudy,
}

const RESULT_VIEWS: Record<GuideKey, (p: { study: Study }) => ReactNode> = {
  viscosity: ({ study }) => <ViscosityResultView study={study} report />,
  balance: BalanceResultView,
  pressureDrop: PressureDropResultView,
  gateSeal: GateSealResultView,
  cooling: CoolingResultView,
  window: WindowResultView,
  screwRecovery: ScrewRecoveryResultView,
}

const HIGHLIGHTS = {
  viscosity: ViscosityResultView,
  window: WindowResultView,
  gateSeal: GateSealResultView,
  cooling: CoolingResultView,
}

export function ReportChart({ study, k }: { study: Study; k: keyof typeof HIGHLIGHTS }) {
  const View = HIGHLIGHTS[k]
  return <View study={study} chartOnly />
}

/** A study's chart and suggestion, read-only (for the report). */
export function GuideResult({ study, k }: { study: Study; k: GuideKey }) {
  const View = RESULT_VIEWS[k]
  return <View study={study} />
}

export function GuidePanel({ ws, study, go, initialStudy, press }: { press: PressMode; ws: Workspace; study: Study; go?: (id: SectionId) => void; initialStudy?: GuideKey }) {
  const positionKey = `molding-doe:guide:${study.id}`
  const [active, setActive] = useState<GuideKey>(() => {
    if (initialStudy) return initialStudy
    try {
      const last = sessionStorage.getItem(positionKey)
      return GUIDE_STUDIES.find((s) => s.key === last)?.key ?? 'viscosity'
    } catch {
      return 'viscosity'
    }
  })
  const heading = useStepHeading(active, press.active)
  const checks = guideChecks(study, active)
  const { reading, check, entryProps } = usePressEntry(press.active, checks)
  useEffect(() => {
    try {
      sessionStorage.setItem(positionKey, active)
    } catch {
      // Navigation still works when browser storage is unavailable.
    }
  }, [active, positionKey])
  const index = GUIDE_STUDIES.findIndex((s) => s.key === active)
  const info = GUIDE_STUDIES[index]
  const next = GUIDE_STUDIES[index + 1]
  const View = VIEWS[active]
  const current = study.guide?.[active]
  const studies = GUIDE_STUDIES.map((s) => ({ ...s, status: statusOf(study, s.key) }))
  const status = studies[index].status
  const done = studies.filter((s) => s.status === 'done').length
  const setMeta = (p: { skipped?: boolean; notes?: string } & SettingsPatch) => patchGuide(ws, active, DEFAULTS[active](study) as never, (x) => ({ ...x, ...p }))
  const title = <h2 ref={heading} tabIndex={-1}>{info.title}</h2>
  const canMeasure = !current?.skipped && !(active === 'balance' && study.cavities === 1)
  return (
    <div className="guide">
      <nav className="card guide-nav" aria-label="Molding studies">
        <div className="guide-progress small">
          <strong>Studies</strong>
          <span className="muted">{done} of {studies.length} done</span>
        </div>
        <select aria-label="Active molding study" value={active} onChange={(e) => setActive(e.target.value as GuideKey)}>
          {studies.map((s, i) => (
            <option key={s.key} value={s.key}>{i + 1}. {s.title} · {STATUS_LABEL[s.status]}</option>
          ))}
        </select>
        <ol>
          {studies.map((s) => (
            <li key={s.key}>
              <button className={s.key === active ? 'guide-item active' : 'guide-item'} aria-current={s.key === active ? 'step' : undefined} onClick={() => setActive(s.key)}>
                <span>{s.title}</span>
                <span className={`status-tag ${s.status}`}>{STATUS_LABEL[s.status]}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>
      <section className="card" {...entryProps}>
        {press.active ? (
          <PressBar check={check} reading={reading} title={title} exit={press.toggle} jumpLabel={canMeasure ? 'Go to readings' : undefined}>
            {canMeasure && <RecordedSettings study={study} step={active} />}
          </PressBar>
        ) : (
          <div className="row spread">
            {title}
            <div className="row">
              <span className={`status-tag ${status}`}>{STATUS_LABEL[status]}</span>
              <button className="btn" onClick={press.toggle}>Press mode</button>
            </div>
          </div>
        )}
        {active === 'viscosity' ? (
          <>
            <p>Turn off hold pressure and time. Keep shot size and transfer fixed, then lower speed in 10–12 steps. Record fill time and peak pressure.</p>
            <p className="muted small">Check suitability for insert molding, PVC, optical or very small parts, and barrel usage below 20%.</p>
            <details className="method-details">
              <summary>Setup and procedure</summary>
              <p className="muted small">{info.why} {info.how}</p>
            </details>
          </>
        ) : (
          <>
            <p>{info.why}</p>
            <p className="muted small"><strong>How:</strong> {info.how}</p>
          </>
        )}
        {current?.skipped ? (
          <p className="muted">Skipped. The report will flag it.</p>
        ) : (
          <>
            <MeasurementReview key={`measurements-${active}`} checks={checks} notes={current?.notes ?? ''} onNotes={(notes) => setMeta({ notes })}>
              <View study={study} ws={ws} go={go} />
            </MeasurementReview>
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
            <button className="btn primary" onClick={() => setActive(next.key)}>
              Next: {next.title} →
            </button>
          ) : (
            go && (
              <button className="btn primary" onClick={() => go(doeEnabled(study) ? 'design' : 'qualification')}>
                Next: {doeEnabled(study) ? 'Design' : 'Qualification'} →
              </button>
            )
          )}
        </div>
      </section>
    </div>
  )
}

