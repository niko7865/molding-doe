import { useLayoutEffect, useRef } from 'react'

/** Move the reader to a new step without moving the page on measurement edits. */
export function useStepHeading(step: string, press = false) {
  const ref = useRef<HTMLHeadingElement>(null)
  const wasPress = useRef(press)
  useLayoutEffect(() => {
    const heading = ref.current
    if (!heading) return
    heading.focus({ preventScroll: true })
    if (press || wasPress.current) window.scrollTo(0, 0)
    else if (window.scrollY > 0) heading.scrollIntoView({ block: 'start' })
    wasPress.current = press
  }, [step, press])
  return ref
}
