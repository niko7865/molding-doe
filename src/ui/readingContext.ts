import { createContext, useContext } from 'react'
import type { MeasurementCheck } from './measurementChecks'

export const ReviewContext = createContext<ReadonlyMap<string, MeasurementCheck>>(new Map())

export function useReadingAttributes() {
  const checks = useContext(ReviewContext)
  return (id?: string) => {
    if (!id) return {}
    const check = checks.get(id)
    return {
      id,
      title: check?.reason,
      'data-check': check?.kind,
      'aria-describedby': check ? `${id}-reason` : undefined,
    }
  }
}
