import { useState } from 'react'
import type { ChartSelection } from './chartSelection'
import { goToReading } from './readingContext'
import './studyChart.css'

export function ChartInspector({ selection }: { selection: ChartSelection }) {
  const { points, index, select, flagged } = selection
  const point = points[index]
  const [choice, setChoice] = useState<string>()
  const field = point.fields.find((f) => f.id === choice) ?? point.fields.find((f) => f.id === point.check?.id) ?? point.fields[0]
  const nextCheck = flagged.find((i) => i > index) ?? flagged[0]

  return (
    <div className="chart-inspector no-print">
      <div className="chart-selection">
        <div aria-live="polite" aria-atomic="true">
          <strong>{point.label}</strong>
          <p>{point.detail}</p>
        </div>
        {points.length > 1 && (
          <div className="chart-stepper">
            <button type="button" className="btn" aria-label="Previous point" disabled={index === 0} onClick={() => select(index - 1)}>‹</button>
            <span>{index + 1} / {points.length}</span>
            <button type="button" className="btn" aria-label="Next point" disabled={index === points.length - 1} onClick={() => select(index + 1)}>›</button>
          </div>
        )}
      </div>
      {point.check && <p className="chart-check small">{point.check.location} · {point.check.reason}</p>}
      <div className="chart-actions">
        {flagged.length > 0 && (
          <button type="button" className="link chart-check" onClick={() => {
            setChoice(undefined)
            select(nextCheck)
          }}>
            <span aria-hidden="true">◇</span> {flagged.length} {flagged.length === 1 ? 'point' : 'points'} to check
          </button>
        )}
        {point.fields.length > 1 && (
          <select aria-label="Source reading" value={field.id} onChange={(e) => setChoice(e.target.value)}>
            {point.fields.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
        )}
        <button type="button" className="btn" onClick={() => goToReading(field.id)}>Show reading <span aria-hidden="true">↑</span></button>
      </div>
    </div>
  )
}
