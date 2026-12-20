import { useContext, useState, type KeyboardEvent } from 'react'
import { readingId } from './measurementChecks'
import { ReviewContext } from './readingContext'

export interface ChartSource {
  label: string
  aggregate?: boolean
  detail: string
  fields: { id: string; label: string }[]
}

export function rowSource(row: number, detail: string, fields: [number, string][], label?: string): ChartSource {
  return {
    label: label ? `Row ${row + 1} · ${label}` : `Row ${row + 1}`,
    detail,
    fields: fields.map(([column, name]) => ({ id: readingId('main', row, column), label: name })),
  }
}

// Only the entry screen supplies a review context. Report and analysis charts stay static.
export function useChartSelection(items: { source?: ChartSource }[]) {
  const checks = useContext(ReviewContext)
  const [chosen, setChosen] = useState<string>()
  if (!checks || !items.length) return
  const points = items.flatMap(({ source }) => {
    if (!source?.fields.length) return []
    const flagged = source.aggregate ? undefined : source.fields.find((field) => checks.has(field.id))
    return [{
      ...source,
      key: source.fields[0].id + ':' + source.label,
      check: flagged && checks.get(flagged.id),
    }]
  })
  if (points.length !== items.length) return
  const flagged = points.flatMap((p, i) => p.check ? [i] : [])
  const found = points.findIndex((p) => p.key === chosen)
  const index = found >= 0 ? found : flagged[0] ?? 0

  function select(i: number) {
    setChosen(points[i].key)
  }
  function attributes(i: number) {
    const point = points[i]
    return {
      role: 'button',
      tabIndex: i === index ? 0 : -1,
      'aria-label': [point.label, point.detail, point.check?.reason].filter(Boolean).join('. '),
      'aria-pressed': i === index,
      'data-point': i,
      onClick: () => select(i),
      onKeyDown: (event: KeyboardEvent<SVGGElement>) => {
        let next: number
        switch (event.key) {
          case 'Enter': case ' ': next = i; break
          case 'ArrowLeft': case 'ArrowUp': next = Math.max(i - 1, 0); break
          case 'ArrowRight': case 'ArrowDown': next = Math.min(i + 1, points.length - 1); break
          case 'Home': next = 0; break
          case 'End': next = points.length - 1; break
          default: return
        }
        event.preventDefault()
        select(next)
        event.currentTarget.ownerSVGElement?.querySelector<SVGGElement>(`[data-point="${next}"]`)?.focus({ preventScroll: true })
      },
    }
  }
  return { points, index, flagged, select, attributes }
}

export type ChartSelection = NonNullable<ReturnType<typeof useChartSelection>>
