import { gateSealWeight, type GuideKey } from '../guide/studies'
import type { Run, Study } from '../study/schema'
import { effectiveShotsPerRun, responseUsesShots } from '../study/shots'
import { toDisplay, unitLabel, UNITS, type Quantity } from '../study/units'
import { formatValue } from './format'

export interface MeasurementCheck {
  id: string
  location: string
  value: string
  kind: 'blank' | 'range' | 'units' | 'outlier'
  reason: string
}

interface Cell {
  label: string
  value: number | null | undefined
  quantity: Quantity
  positive?: boolean
  maximum?: number
  reference?: number
  repeats?: string
  integer?: boolean
}

export function readingId(table: string, row: number, column: number) {
  return `reading-${table}-${row}-${column}`
}

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function nominal(spec: { target?: number; specLow?: number; specHigh?: number }) {
  const { target, specLow, specHigh } = spec
  if (target !== undefined) return target
  if (specLow !== undefined && specHigh !== undefined && specLow <= specHigh) return (specLow + specHigh) / 2
}

// A unit hint requires a large mismatch AND a close match in the other unit.
// Ordinary out-of-spec results can be intentional in an experiment.
function unitHint(study: Study, quantity: Quantity, value: number, reference: number) {
  if (!reference || Math.abs(value - reference) < Math.abs(reference) * 0.5) return
  const def = UNITS[quantity]
  if (def.metric === def.imperial) return
  const expected = unitLabel(quantity, study.units)
  const entered = toDisplay(value, quantity, study.units)
  const alternate = expected === def.metric ? def.fromImperial(entered) : entered
  if (Math.abs(alternate - reference) > Math.abs(reference) * 0.05) return
  const other = expected === def.metric ? def.imperial : def.metric
  return `Check units. This field uses ${expected}. In ${other}, the number would be close to ${formatValue(reference, quantity, study)}.`
}

function checker(study: Study) {
  const checks: MeasurementCheck[] = []
  const groups = new Map<string, { id: string; location: string; quantity: Quantity; raw: number }[]>()

  function row(table: string, index: number, title: string, cells: Cell[], started = cells.some((c) => c.value != null)) {
    cells.forEach((cell, column) => {
      const { value, quantity, maximum, reference, repeats } = cell
      const id = readingId(table, index, column)
      const location = [title, cell.label].filter(Boolean).join(' · ')
      const warn = (kind: MeasurementCheck['kind'], reason: string) => checks.push({
        id, location, kind, reason, value: value == null ? '' : formatValue(value, quantity, study),
      })
      if (value == null) {
        if (started) warn('blank', 'This reading is missing from the row.')
        return
      }
      if (cell.positive && value <= 0) return warn('range', 'Expected a value greater than zero.')
      if (quantity === 'temperature' && value < -273.15) return warn('range', 'This temperature is below absolute zero.')
      if (value < 0 && (cell.integer || (quantity !== 'none' && quantity !== 'temperature'))) return warn('range', 'Expected zero or a positive value.')
      if (cell.integer && !Number.isInteger(value)) return warn('range', 'Expected a whole number.')
      if (maximum !== undefined && value > maximum + 1e-9) {
        return warn('range', `Above the maximum of ${formatValue(maximum, quantity, study)}. Check the value and units.`)
      }
      const hint = reference === undefined ? undefined : unitHint(study, quantity, value, reference)
      if (hint) return warn('units', hint)
      if (repeats) {
        const group = groups.get(repeats) ?? []
        group.push({ id, location, quantity, raw: value })
        groups.set(repeats, group)
      }
    })
  }

  function results() {
    // Only compare repeated measurements under the same conditions. The 10% floor
    // keeps tiny rounding differences from looking extreme when the MAD is zero.
    for (const group of groups.values()) {
      if (group.length < 3) continue
      const middle = median(group.map((c) => c.raw))
      const mad = median(group.map((c) => Math.abs(c.raw - middle)))
      const threshold = Math.max(Math.abs(middle) * 0.1, 6 * mad)
      for (const { id, location, quantity, raw } of group) {
        if (Math.abs(raw - middle) <= threshold + 1e-9) continue
        const hint = unitHint(study, quantity, raw, middle)
        checks.push({
          id, location, value: formatValue(raw, quantity, study), kind: hint ? 'units' : 'outlier',
          reason: hint ?? `Possible outlier. The median of these ${group.length} repeats is ${formatValue(middle, quantity, study)}.`,
        })
      }
    }
    return checks
  }
  return { row, results }
}

export function guideChecks(study: Study, key: GuideKey) {
  const g = study.guide
  if (!g?.[key] || g[key].skipped || (key === 'balance' && study.cavities === 1)) return []
  const { row, results } = checker(study)
  const title = (i: number) => `Row ${i + 1}`
  const weight = (value: Cell['value'], label = 'Part weight'): Cell => ({ label, value, quantity: 'mass', positive: true })
  const peak = (value: Cell['value']): Cell => ({ label: 'Peak pressure', value, quantity: 'pressure', positive: true, maximum: study.machine?.maxInjectionPressure })
  const cavities = (fn: (c: number) => Cell) => Array.from({ length: study.cavities }, (_, c) => fn(c))

  switch (key) {
    case 'viscosity':
      g.viscosity?.rows.forEach((r, i) => row('main', i, title(i), [
        { label: 'Injection speed', value: r.speed, quantity: 'speed', positive: true, maximum: study.machine?.maxInjectionSpeed },
        { label: 'Fill time', value: r.fillTime, quantity: 'time', positive: true }, peak(r.pressure),
      ]))
      break
    case 'balance':
      g.balance?.rows.forEach((r, i) => row('main', i, title(i), cavities((c) => ({
        ...weight(r[c], `Cavity ${c + 1}`), repeats: String(c),
      }))))
      g.balance?.series?.forEach((r, i) => row('series', i, `Short shot ${i + 1}`, [
        { label: 'Fill (%)', value: r.fill, quantity: 'none', positive: true, maximum: 100 },
        ...cavities((c) => weight(r.weights[c], `Cavity ${c + 1}`)),
      ]))
      break
    case 'pressureDrop':
      g.pressureDrop?.rows.forEach((r, i) => row('main', i, r.segment || title(i), [peak(r.pressure)]))
      break
    case 'window':
      g.window?.rows.forEach((r, i) => row('main', i, title(i), [
        { label: 'Temperature', value: r.temp, quantity: 'temperature' },
        { label: 'Hold pressure', value: r.hold, quantity: 'pressure' },
      ]))
      break
    case 'gateSeal': {
      // The app prefills a schedule of times. A time alone is not a started row.
      g.gateSeal?.rows.forEach((r, i) => {
        const weights = cavities((c) => weight(gateSealWeight(r, c), `Cavity ${c + 1} weight`))
        row('main', i, title(i), [{ label: 'Hold time', value: r.time, quantity: 'time' }, ...weights], weights.some((c) => c.value != null))
      })
      const pack = g.gateSeal?.packHold
      if (pack) row('pack', 0, 'Pack and hold', [
        { label: 'Pack pressure', value: pack.packPressure, quantity: 'pressure' },
        { label: 'Pack time', value: pack.packTime, quantity: 'time' },
        weight(pack.packOnlyWeight, 'Pack-only weight'),
      ], false)
      pack?.pressureRows.forEach((r, i) => row('pressure', i, `Pressure step ${i + 1}`, [
        { label: 'Hold pressure', value: r.pressure, quantity: 'pressure' }, weight(r.weight),
      ]))
      pack?.timeRows.forEach((r, i) => row('time', i, `Time step ${i + 1}`, [
        { label: 'Hold time', value: r.time, quantity: 'time' }, weight(r.weight),
      ]))
      break
    }
    case 'cooling': {
      const cooling = g.cooling
      cooling?.rows.forEach((r, i) => row('main', i, title(i), [
        { label: 'Cooling time', value: r.time, quantity: 'time' },
        { label: cooling.label || 'Measurement', value: r.value, quantity: cooling.quantity, reference: nominal(cooling) },
      ]))
      break
    }
    case 'screwRecovery':
      row('screw', 0, 'Screw recovery', [
        { label: 'Screw speed', value: g.screwRecovery?.rpm, quantity: 'rotation', maximum: study.machine?.maxScrewRpm },
      ])
      g.screwRecovery?.rows.forEach((r, i) => row('main', i, title(i), [
        { label: 'Back pressure', value: r.backPressure, quantity: 'pressure' },
        ...[0, 1, 2].map((s): Cell => ({ label: `Shot ${s + 1}`, value: r.times[s], quantity: 'time', positive: true, repeats: String(i) })),
      ], r.times.some((v) => v != null)))
  }
  return results()
}

export function runChecks(study: Study, run: Run) {
  if (run.archived || run.status === 'aborted') return []
  const { row, results } = checker(study)
  study.responses.forEach((resp) => {
    const values = run.results[resp.id] ?? []
    const grid = responseUsesShots(resp) ? run.shotValues?.[resp.id] : undefined
    const multi = responseUsesShots(resp) && (!!grid || effectiveShotsPerRun(study) > 1)
    const count = values.length || (resp.perCavity ? study.cavities : 1)
    const shots = grid ?? [values]
    shots.forEach((shot, s) => {
      const label = multi ? `${resp.name} · Shot ${s + 1}` : resp.name
      const cells = Array.from({ length: count }, (_, c): Cell => {
        const base = { label: count > 1 ? `Cavity ${c + 1}` : '', value: shot[c] }
        if (resp.kind !== 'continuous') return {
          ...base, quantity: 'none', integer: true, maximum: resp.kind === 'rating' ? 5 : resp.shots, positive: resp.kind === 'rating',
        }
        return {
          ...base, quantity: resp.quantity, reference: nominal(resp),
          repeats: readingId(resp.id, 0, c), positive: resp.quantity === 'mass' || resp.quantity === 'time',
        }
      })
      row(resp.id, s, label, cells, run.status === 'done' || cells.some((c) => c.value != null))
    })
  })
  return results()
}
