import { useLayoutEffect, useRef } from 'react'

/** Move the reader to a new step without moving the page on measurement edits. */
export function useStepHeading(step: string) {
  const ref = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    const heading = ref.current
    if (!heading) return
    heading.focus({ preventScroll: true })
    if (window.scrollY > 0) heading.scrollIntoView({ block: 'start' })
  }, [step])
  return ref
}
