import { useState } from 'react'
import { materialPlan } from '../study/planning'
import type { Study } from '../study/schema'
import type { Workspace } from '../study/useWorkspace'
import { toDisplay } from '../study/units'
import { formatValue } from './format'
import { NumberField } from './NumberField'
import './materialPlan.css'

function duration(seconds: number | undefined) {
  if (seconds === undefined) return '—'
  const minutes = Math.round(seconds / 60)
  if (!minutes && seconds) return '<1 min'
  if (minutes < 60) return `${minutes} min`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

/** The same fixed rows and estimates appear on the dashboard and in the detailed report. */
export function MaterialPlan({ study, ws }: { study: Study; ws?: Workspace }) {
  const [byMass, setByMass] = useState(false)
  const plan = materialPlan(study)
  const { rows, doe, shotGrams, reservePercent, purgeKg, netKg } = plan
  const mass = byMass && shotGrams !== undefined
  const scale = Math.max(...rows.map(r => mass ? r.kg ?? 0 : r.shots))
  const unit = study.units === 'metric' ? 'kg' : 'lb'
  const unitsPerKg = unit === 'kg' ? 1 : toDisplay(1000, 'mass', 'imperial') / 16
  function weight(kg: number | undefined, suffix = true) {
    if (kg === undefined) return '—'
    const value = kg * unitsPerKg
    return (value > 0 && value < 0.01 ? '<0.01' : value.toFixed(2)) + (suffix ? ' ' + unit : '')
  }
  function patch(values: Study['planning']) {
    ws?.update(s => ({ ...s, planning: { ...s.planning, ...values } }))
  }
  const heading = ws ? 'dashboard-plan' : 'report-plan'
  return (
    <section className={`material-plan ${ws ? 'card' : 'report-section'}`} aria-labelledby={heading}>
      <div className="row spread">
        <h2 id={heading} tabIndex={ws ? undefined : -1}>Material &amp; cycle plan</h2>
        <span className="small muted">Rough estimate · Entire study</span>
      </div>
      {ws ? (
        <div className="plan-inputs">
          <NumberField label="Full shot weight" units={study.units} quantity="mass" min={0}
            value={shotGrams} onChange={v => {
              const next = v && v > 0 ? v : undefined
              if (next === undefined) setByMass(false)
              patch({ shotGrams: next })
            }} />
          <NumberField label="Cycle time" units={study.units} quantity="time" min={0}
            value={study.cycleTime} onChange={v => ws.update(s => ({ ...s, cycleTime: v && v > 0 ? v : undefined }))} />
          <NumberField label="Purge allowance" units={study.units} quantity="none" unit={unit} min={0}
            value={study.planning?.purgeKg === undefined ? undefined : purgeKg * unitsPerKg} placeholder="0"
            onChange={v => patch({ purgeKg: v === undefined || v < 0 ? undefined : v / unitsPerKg })} />
          <NumberField label="Resin reserve" units={study.units} quantity="none" unit="%" min={0}
            value={study.planning?.reservePercent} placeholder={String(reservePercent)}
            onChange={v => patch({ reservePercent: v === undefined || v < 0 ? undefined : v })} />
          <p className="small muted">Include all cavities and runners in one shot. Full shot weight and cycle time are shared with study setup.</p>
        </div>
      ) : (
        <p className="small muted">
          {shotGrams ? `${formatValue(shotGrams, 'mass', study)} per full shot` : 'Shot weight unknown'} · {reservePercent}% reserve · {weight(purgeKg)} purge
        </p>
      )}
      <dl className="plan-totals" aria-live="polite">
        <div>
          <dt>Resin to stage</dt>
          <dd>{weight(plan.stageKg)}</dd>
          <dd>{netKg === undefined ? 'Needs shot weight' : `${weight(netKg)} net + ${reservePercent}%${purgeKg ? ' + purge' : ''}`}</dd>
        </div>
        <div>
          <dt>Total shots</dt>
          <dd>{plan.shots}</dd>
          <dd>{plan.collected} collected · {plan.settling} settling</dd>
        </div>
        <div>
          <dt>Cycling time</dt>
          <dd>{duration(plan.seconds)}</dd>
          <dd>{study.cycleTime ? `${formatValue(study.cycleTime, 'time', study)} per cycle` : 'Needs cycle time'}</dd>
        </div>
      </dl>
      <div className="row spread">
        {ws ? (
          <div className="segmented small" role="group" aria-label="Compare studies by">
            <button type="button" aria-pressed={!mass} className={!mass ? 'active' : ''} onClick={() => setByMass(false)}>Shots</button>
            <button type="button" aria-pressed={mass} className={mass ? 'active' : ''} disabled={!shotGrams} onClick={() => setByMass(true)}>Resin ({unit})</button>
          </div>
        ) : <strong>Shots by study</strong>}
        <div className="plan-key small">
          <span><i className="plan-collected" />Collected</span>
          <span><i className="plan-settling" />Settling</span>
        </div>
      </div>
      <div className="plan-bars">
        <div className="plan-line small muted" aria-hidden="true">
          <span>Study</span><span className="plan-axis" /><span>Shots</span><span>Net {unit}</span>
        </div>
        {rows.map(row => {
          const width = scale ? 100 * (mass ? row.kg ?? 0 : row.shots) / scale : 0
          return (
            <div key={row.key} className={`plan-line${row.key === 'doe' ? ' plan-doe' : ''}`}>
              <span>{row.title}</span>
              {row.excluded ? <span className="plan-excluded muted small">{row.excluded}</span> : (
                <>
                  <span className="plan-track" aria-hidden="true">
                    <span style={{ width: width + '%' }}>
                      <i className="plan-collected" style={{ flex: row.collected }} />
                      <i className="plan-settling" style={{ flex: row.settling }} />
                    </span>
                  </span>
                  <span>{row.shots}<span className="sr-only"> shots, {row.collected} collected and {row.settling} settling</span></span>
                  <span>{weight(row.kg, false)}<span className="sr-only"> {unit} net</span></span>
                </>
              )}
            </div>
          )
        })}
      </div>
      <div className="plan-notes small muted">
        {doe && (doe.pending ? <p>DOE excluded from totals until an active design is available.</p> : (
          <p><strong>DOE</strong> · {doe.runs} runs × {doe.perRun} consecutive shots + {doe.confirmation} confirmation + {doe.settling} settling.
            {doe.fallback && ' Allows 3 settling shots when barrel capacity or shot volume is missing.'}</p>
        ))}
        <p>Uses starter counts until study rows are set. Net resin assumes 95% fill for viscosity and cavity balance, 45% for pressure drop and full shots elsewhere. Cycling excludes setup, heat-up and purge time.</p>
      </div>
    </section>
  )
}
