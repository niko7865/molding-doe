import { useState, type FocusEvent, type KeyboardEvent } from 'react'
import type { MeasurementCheck } from './measurementChecks'

export interface PressMode {
  active: boolean
  toggle: () => void
}

// Use the rendered row order so optional tables and extra shots stay in sequence.
// Each rating scale is a single reading. Leave notes and setup fields alone.
function readings(section: HTMLElement) {
  return Array.from(section.querySelectorAll<HTMLElement>(
    '.measurements input[type="number"], .measurements select, .response input[type="number"], .response [role="group"]',
  ))
}

function focusReading(field: HTMLElement) {
  const target = field.querySelector<HTMLElement>('button[aria-pressed="true"]') ?? field.querySelector('button') ?? field
  target.focus({ preventScroll: true })
  target.scrollIntoView({ block: 'center', inline: 'center' })
}

export function jumpToReading(section: HTMLElement) {
  const fields = readings(section)
  const blank = fields.find((field) => field instanceof HTMLInputElement
    ? field.value === ''
    : field.getAttribute('role') === 'group' && !field.querySelector('[aria-pressed="true"]'))
  const target = blank ?? fields[0] ?? section.querySelector<HTMLElement>('.measurements + button, .measurements + .row button')
  if (target) focusReading(target)
}

function advanceReading(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'Enter' || event.nativeEvent.isComposing || !(event.target instanceof HTMLInputElement)) return
  const fields = readings(event.currentTarget)
  const index = fields.indexOf(event.target)
  if (index < 0) return
  event.preventDefault()
  const next = fields[index + (event.shiftKey ? -1 : 1)]
  if (next) focusReading(next)
  else if (!event.shiftKey) event.target.blur()
}

// Keep the column and units in view even when the table heading has scrolled away.
function readingLabel({ target }: FocusEvent<HTMLElement>) {
  if (!target.closest('input, select, [role="group"]')) return ''
  if (!target.closest('.measurements, .response') && !target.id.startsWith('reading-')) return ''
  const name = target.closest('fieldset')?.dataset.response
  const field = target.closest('[role="group"]') ?? target
  const label = field.getAttribute('aria-label') ?? field.closest('label')?.querySelector('span')?.textContent
  if (!label) return ''
  return name && !label.startsWith(name) ? `${name} · ${label}` : label
}

export function usePressEntry(active: boolean, checks: MeasurementCheck[]) {
  const [focus, setFocus] = useState<{ id: string; label: string }>()
  const entryProps = active ? {
    onKeyDown: advanceReading,
    onFocus: (event: FocusEvent<HTMLElement>) => setFocus({
      id: (event.target.closest('[role="group"]') ?? event.target).id,
      label: readingLabel(event),
    }),
    onBlur: () => setFocus(undefined),
  } : {}
  return { reading: focus?.label ?? '', check: checks.find((item) => item.id === focus?.id)?.reason, entryProps }
}
