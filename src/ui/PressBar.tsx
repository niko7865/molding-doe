import type { ReactNode } from 'react'
import type { GuideKey } from '../guide/studies'
import type { Study } from '../study/schema'
import { SETTINGS, variedSettings } from '../study/settings'
import { formatValue } from './format'
import { jumpToReading } from './pressEntry'

export function PressBar({ title, children, exit, jumpLabel, reading, check }: {
  title: ReactNode
  reading: string
  check?: string
  children?: ReactNode
  exit: () => void
  jumpLabel?: string
}) {
  return (
    <div className="press-bar">
      <div className="row spread">
        {title}
        <div className="row no-print">
          {jumpLabel && (
            <button className="btn primary" onClick={(e) => jumpToReading(e.currentTarget.closest('section')!)}>
              {jumpLabel}
            </button>
          )}
          <button className="btn" onClick={exit}>Exit press mode</button>
        </div>
      </div>
      {children}
      {jumpLabel && (
        <p className={check ? 'press-reading small has-check' : 'press-reading small'}>
          {reading || 'Enter moves forward · Shift + Enter moves back'}
          {check && <span> · {check}</span>}
        </p>
      )}
    </div>
  )
}

export function RecordedSettings({ study, step }: { study: Study; step: GuideKey }) {
  const current = study.guide?.[step]
  const varied = variedSettings(study, step)
  const settings = [
    ...SETTINGS.filter((s) => !varied.includes(s.key)).map((s) => ({ ...s, value: current?.settings?.[s.key] })),
    ...(current?.customSettings ?? []).map((s) => ({ key: s.id, label: s.name || 'Unnamed setting', quantity: s.quantity, value: s.value })),
  ]
  const recorded = settings.flatMap(({ value, key, label, quantity }) => value === undefined ? [] : [
    <div className="setpoint" key={key}>
      <span className="small">{label}</span>
      <strong>{formatValue(value, quantity, study)}</strong>
    </div>,
  ])
  return recorded.length ? <div className="setpoints" role="group" aria-label="Recorded settings">{recorded}</div> : null
}
