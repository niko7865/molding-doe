import { createContext, useContext } from 'react'
import type { MeasurementCheck } from './measurementChecks'

export const ReviewContext = createContext<ReadonlyMap<string, MeasurementCheck> | null>(null)

export function goToReading(id: string) {
  const field = document.getElementById(id)
  if (!field) return
  const target = field.querySelector('button') ?? field
  target.focus({ preventScroll: true })
  target.scrollIntoView({ block: 'center', inline: 'center' })
}

export function useReadingAttributes() {
  const checks = useContext(ReviewContext)
  return (id?: string) => {
    if (!id) return {}
    const check = checks?.get(id)
    return {
      id,
      title: check?.reason,
      'data-check': check?.kind,
      'aria-describedby': check ? `${id}-reason` : undefined,
    }
  }
}
