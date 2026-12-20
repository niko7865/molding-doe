import type { GuideKey } from '../guide/studies'
import type { CustomSetting, Guide, Run, Study } from './schema'
import { GUIDE_ORDER } from './settings'
import { meansFromShotGrid, setShotValues } from './shots'

export type GuideConflictPart = 'rows' | 'series' | 'packHold' | 'notes' | 'skipped' | 'setting' | 'customSettings' | 'options'

/**
 * One field where the two copies disagree and neither side is empty.
 * Covers DOE run fields, scientific molding studies, and confirmation run values.
 */
export type Conflict =
  | { runId: string; runOrder: number; field: 'result'; responseId: string; cavity: number; mine: number; theirs: number }
  | { runId: string; runOrder: number; field: 'shotValue'; responseId: string; shot: number; cavity: number; mine: number; theirs: number }
  | { runId: string; runOrder: number; field: 'status'; mine: Run['status']; theirs: Run['status']; theirsAbortReason?: string }
  | { runId: string; runOrder: number; field: 'notes'; mine: string; theirs: string }
  | { field: 'guide'; studyKey: GuideKey; part: GuideConflictPart; settingKey?: string; mine: NonNullable<Guide[GuideKey]>; theirs: NonNullable<Guide[GuideKey]> }
  | { field: 'confirmation'; seriesKey: string; runIndex: number; mine: number; theirs: number }

export interface MergeResult {
  /** Mine with every non-conflicting value from theirs filled in. Conflicts keep my value until resolved. */
  merged: Study
  conflicts: Conflict[]
  /** How many values were copied in from theirs. */
  filled: number
}

export class MergeError extends Error {}

const GUIDE_OPTION_KEYS = ['threshold', 'xAxis', 'method', 'smooth', 'gate', 'allowable', 'tolerance', 'label', 'quantity', 'specLow', 'specHigh', 'temperature', 'rpm', 'maxRange'] as const

function sameNum(a: number | null | undefined, b: number | null | undefined): boolean {
  if (a == null && b == null) return true
  if (a == null || b == null) return false
  return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))
}

function rowHasData(r: unknown): boolean {
  if (Array.isArray(r)) return r.some((v) => v !== null && v !== undefined)
  if (typeof r !== 'object' || r === null) return false
  if ('weight' in r) return r.weight !== null || rowHasData((r as { others?: unknown }).others ?? [])
  if ('weights' in r) return rowHasData(r.weights)
  if ('value' in r) return r.value !== null
  if ('pressure' in r) return r.pressure !== null
  if ('temp' in r) return r.temp !== null || (r as { hold?: unknown }).hold !== null
  if ('backPressure' in r) return r.backPressure !== null || rowHasData((r as { times?: unknown }).times ?? [])
  return false
}

function sameRow(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    const len = Math.max(a.length, b.length)
    for (let i = 0; i < len; i++) if (!sameNum(a[i] ?? null, b[i] ?? null)) return false
    return true
  }
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return a === b
  const ra = a as Record<string, unknown>
  const rb = b as Record<string, unknown>
  const keys = new Set([...Object.keys(ra), ...Object.keys(rb)])
  for (const k of keys) {
    const va = ra[k] ?? null
    const vb = rb[k] ?? null
    if (Array.isArray(va) || Array.isArray(vb)) {
      if (!sameRow(va ?? [], vb ?? [])) return false
    } else if (typeof va === 'number' || typeof vb === 'number') {
      if (!sameNum(va as number | null, vb as number | null)) return false
    } else if (va !== vb) {
      return false
    }
  }
  return true
}

function sameRows(a: unknown[] | undefined, b: unknown[] | undefined): boolean {
  const ra = (a ?? []).filter(rowHasData)
  const rb = (b ?? []).filter(rowHasData)
  if (ra.length !== rb.length) return false
  return ra.every((row, i) => sameRow(row, rb[i]))
}

function normalizeCustom(list: CustomSetting[] | undefined) {
  return (list ?? [])
    .filter((c) => c.value !== undefined)
    .map((c) => ({ name: c.name.trim(), quantity: c.quantity, value: c.value! }))
    .sort((a, b) => a.quantity.localeCompare(b.quantity) || a.name.localeCompare(b.name))
}

function sameCustomSettings(a: CustomSetting[] | undefined, b: CustomSetting[] | undefined): boolean {
  const ca = normalizeCustom(a)
  const cb = normalizeCustom(b)
  if (ca.length !== cb.length) return false
  return ca.every((x, i) => x.name === cb[i].name && x.quantity === cb[i].quantity && sameNum(x.value, cb[i].value))
}

function hasGuideData(entry: Guide[GuideKey] | undefined): boolean {
  if (!entry) return false
  if (entry.skipped) return true
  if (entry.notes?.trim()) return true
  if (entry.settings && Object.keys(entry.settings).length > 0) return true
  if (entry.customSettings?.some((c) => c.value !== undefined)) return true
  if ('series' in entry && Array.isArray(entry.series) && entry.series.some(rowHasData)) return true
  if ('rows' in entry && Array.isArray(entry.rows)) return entry.rows.some(rowHasData)
  return false
}

function mergeGuideEntry(
  key: GuideKey,
  myEntry: NonNullable<Guide[GuideKey]>,
  theirEntry: NonNullable<Guide[GuideKey]>,
  conflicts: Conflict[],
): { entry: NonNullable<Guide[GuideKey]>; filled: number } {
  let filled = 0
  const next = { ...myEntry } as Record<string, unknown>
  const mine = myEntry as Record<string, unknown>
  const theirs = theirEntry as Record<string, unknown>

  if (Boolean(myEntry.skipped) !== Boolean(theirEntry.skipped)) {
    conflicts.push({ field: 'guide', studyKey: key, part: 'skipped', mine: myEntry, theirs: theirEntry })
  }

  const myNotes = (myEntry.notes ?? '').trim()
  const theirNotes = (theirEntry.notes ?? '').trim()
  if (theirNotes && !myNotes) {
    next.notes = theirEntry.notes
    filled++
  } else if (myNotes && theirNotes && myNotes !== theirNotes) {
    conflicts.push({ field: 'guide', studyKey: key, part: 'notes', mine: myEntry, theirs: theirEntry })
  }

  const mySettings = myEntry.settings ?? {}
  const theirSettings = theirEntry.settings ?? {}
  const settingKeys = new Set([...Object.keys(mySettings), ...Object.keys(theirSettings)])
  const mergedSettings = { ...mySettings }
  let settingsChanged = false
  for (const sk of settingKeys) {
    const mv = mySettings[sk]
    const tv = theirSettings[sk]
    if (tv === undefined) continue
    if (mv === undefined) {
      mergedSettings[sk] = tv
      settingsChanged = true
      filled++
    } else if (!sameNum(mv, tv)) {
      conflicts.push({ field: 'guide', studyKey: key, part: 'setting', settingKey: sk, mine: myEntry, theirs: theirEntry })
    }
  }
  if (settingsChanged) next.settings = mergedSettings

  const myHasCustom = (myEntry.customSettings ?? []).some((c) => c.value !== undefined)
  const theirHasCustom = (theirEntry.customSettings ?? []).some((c) => c.value !== undefined)
  if (!myHasCustom && theirHasCustom) {
    next.customSettings = theirEntry.customSettings
    filled++
  } else if (myHasCustom && theirHasCustom && !sameCustomSettings(myEntry.customSettings, theirEntry.customSettings)) {
    conflicts.push({ field: 'guide', studyKey: key, part: 'customSettings', mine: myEntry, theirs: theirEntry })
  }

  // Study rows, and the cavity balance's optional short-shot series, merge as whole tables.
  for (const part of ['rows', 'series'] as const) {
    const myRows = (mine[part] as unknown[] | undefined) ?? []
    const theirRows = (theirs[part] as unknown[] | undefined) ?? []
    const myHasRows = myRows.some(rowHasData)
    const theirHasRows = theirRows.some(rowHasData)
    if (!myHasRows && theirHasRows) {
      next[part] = theirs[part]
      filled++
    } else if (myHasRows && theirHasRows && !sameRows(myRows, theirRows)) {
      conflicts.push({ field: 'guide', studyKey: key, part, mine: myEntry, theirs: theirEntry })
    }
  }

  // The gate seal's optional pack and hold step merges as one block.
  const hasPackHold = (v: unknown) => {
    const ph = v as { packPressure?: number | null; packTime?: number | null; packOnlyWeight?: number | null; pressureRows?: unknown[]; timeRows?: unknown[] } | undefined
    return !!ph && ([ph.packPressure, ph.packTime, ph.packOnlyWeight].some((x) => x !== null && x !== undefined) || (ph.pressureRows ?? []).some(rowHasData) || (ph.timeRows ?? []).some(rowHasData))
  }
  if (hasPackHold(theirs.packHold)) {
    if (!hasPackHold(mine.packHold)) {
      next.packHold = theirs.packHold
      filled++
    } else if (JSON.stringify(mine.packHold) !== JSON.stringify(theirs.packHold)) {
      conflicts.push({ field: 'guide', studyKey: key, part: 'packHold', mine: myEntry, theirs: theirEntry })
    }
  }

  let optionConflict = false
  for (const opt of GUIDE_OPTION_KEYS) {
    const mv = mine[opt]
    const tv = theirs[opt]
    if (tv === undefined) continue
    if (mv === undefined) {
      next[opt] = tv
      filled++
    } else if (typeof mv === 'number' && typeof tv === 'number') {
      if (!sameNum(mv, tv)) optionConflict = true
    } else if (mv !== tv) {
      optionConflict = true
    }
  }
  if (optionConflict) {
    conflicts.push({ field: 'guide', studyKey: key, part: 'options', mine: myEntry, theirs: theirEntry })
  }

  return { entry: next as NonNullable<Guide[GuideKey]>, filled }
}

function sameOptimum(a: number[] | undefined, b: number[] | undefined): boolean {
  if (!a && !b) return true
  if (!a || !b || a.length !== b.length) return false
  return a.every((v, i) => Math.abs(v - b[i]) <= 1e-9)
}

/**
 * Merges results recorded in another copy of the same study (typically the press tablet's)
 * into mine: DOE runs (matched by id), scientific molding studies, and confirmation runs.
 * A value present on only one side is taken; values present on both sides that differ become
 * conflicts. The design itself (factors, settings) is never merged.
 */
export function mergeStudies(mine: Study, theirs: Study): MergeResult {
  if (mine.id !== theirs.id) {
    throw new MergeError(`"${theirs.name}" is a different study, so its results can't be merged into "${mine.name}".`)
  }
  const conflicts: Conflict[] = []
  let filled = 0
  const theirRuns = new Map(theirs.runs.map((r) => [r.id, r]))

  const runs = mine.runs.map((run): Run => {
    const other = theirRuns.get(run.id)
    if (!other) return run
    let changed = false
    const results: Run['results'] = {}
    const shotValues: NonNullable<Run['shotValues']> = { ...(run.shotValues ?? {}) }
    let hasShots = Boolean(run.shotValues && Object.keys(run.shotValues).length > 0)
    for (const [responseId, values] of Object.entries(run.results)) {
      const myGrid = run.shotValues?.[responseId]
      const theirGrid = other.shotValues?.[responseId]
      if (myGrid || theirGrid) {
        hasShots = true
        const nShots = Math.max(myGrid?.length ?? 0, theirGrid?.length ?? 0)
        const nCav = values.length
        const mergedGrid: (number | null)[][] = []
        for (let shot = 0; shot < nShots; shot++) {
          const row: (number | null)[] = []
          for (let cavity = 0; cavity < nCav; cavity++) {
            const v = myGrid?.[shot]?.[cavity] ?? null
            const o = theirGrid?.[shot]?.[cavity] ?? null
            if (o === null || sameNum(v, o)) {
              row.push(v)
            } else if (v === null) {
              filled++
              changed = true
              row.push(o)
            } else {
              conflicts.push({ runId: run.id, runOrder: run.order, field: 'shotValue', responseId, shot, cavity, mine: v, theirs: o })
              row.push(v)
            }
          }
          mergedGrid.push(row)
        }
        shotValues[responseId] = mergedGrid
        results[responseId] = meansFromShotGrid(mergedGrid, nCav)
        continue
      }
      const otherValues = other.results[responseId] ?? []
      results[responseId] = values.map((v, cavity) => {
        const o = otherValues[cavity] ?? null
        if (o === null || o === v) return v
        if (v === null) {
          filled++
          changed = true
          return o
        }
        conflicts.push({ runId: run.id, runOrder: run.order, field: 'result', responseId, cavity, mine: v, theirs: o })
        return v
      })
    }

    let status = run.status
    let abortReason = run.abortReason
    if (other.status !== run.status) {
      if (run.status === 'pending') {
        status = other.status
        abortReason = other.abortReason
        changed = true
      } else if (other.status !== 'pending') {
        conflicts.push({ runId: run.id, runOrder: run.order, field: 'status', mine: run.status, theirs: other.status, theirsAbortReason: other.abortReason })
      }
    }

    let notes = run.notes
    if (other.notes !== run.notes && other.notes !== '') {
      if (run.notes === '') {
        notes = other.notes
        changed = true
      } else {
        conflicts.push({ runId: run.id, runOrder: run.order, field: 'notes', mine: run.notes, theirs: other.notes })
      }
    }

    const withShots = hasShots ? { shotValues } : {}
    if (!changed) return { ...run, results, ...withShots }
    const updatedAt = other.updatedAt > run.updatedAt ? other.updatedAt : run.updatedAt
    return { ...run, results, ...withShots, status, abortReason, notes, updatedAt }
  })

  // Merge scientific molding studies granularly by part (rows, settings, notes, options).
  let guide = mine.guide
  for (const key of GUIDE_ORDER) {
    const myEntry = mine.guide?.[key]
    const theirEntry = theirs.guide?.[key]
    if (!hasGuideData(theirEntry)) continue
    if (!hasGuideData(myEntry)) {
      guide = { ...guide, [key]: theirEntry }
      filled++
    } else {
      const mergedEntry = mergeGuideEntry(key, myEntry!, theirEntry!, conflicts)
      filled += mergedEntry.filled
      guide = { ...guide, [key]: mergedEntry.entry }
    }
  }

  // Merge confirmation run results when both copies share the same optimum (or mine has none yet).
  let analysis = mine.analysis
  const theirConf = theirs.analysis?.confirmation
  if (theirConf && (sameOptimum(mine.analysis?.optimum, theirs.analysis?.optimum) || !mine.analysis?.optimum)) {
    const myConf = mine.analysis?.confirmation
    const nextValues: Record<string, (number | null)[]> = { ...(myConf?.values ?? {}) }
    let confChanged = false
    let maxRuns = Math.max(myConf?.runs ?? 0, theirConf.runs)
    for (const [seriesKey, theirArr] of Object.entries(theirConf.values)) {
      const myArr = nextValues[seriesKey] ?? []
      const len = Math.max(myArr.length, theirArr.length)
      const mergedArr: (number | null)[] = []
      for (let i = 0; i < len; i++) {
        const mv = myArr[i] ?? null
        const tv = theirArr[i] ?? null
        if (tv === null || tv === mv) {
          mergedArr.push(mv)
        } else if (mv === null) {
          mergedArr.push(tv)
          filled++
          confChanged = true
        } else {
          mergedArr.push(mv)
          conflicts.push({ field: 'confirmation', seriesKey, runIndex: i, mine: mv, theirs: tv })
        }
      }
      if (mergedArr.some((v) => v !== null)) {
        nextValues[seriesKey] = mergedArr
        maxRuns = Math.max(maxRuns, mergedArr.length)
      }
    }
    if (confChanged) {
      analysis = {
        series: mine.analysis?.series ?? theirs.analysis?.series ?? {},
        optimum: mine.analysis?.optimum ?? theirs.analysis?.optimum,
        confirmation: { runs: Math.max(1, maxRuns), values: nextValues },
      }
    }
  }

  return { merged: { ...mine, runs, guide, analysis }, conflicts, filled }
}

/** Applies the user's choice for one conflict. */
export function resolveConflict(study: Study, conflict: Conflict, pick: 'mine' | 'theirs'): Study {
  if (pick === 'mine') return study
  if (conflict.field === 'guide') {
    const current = { ...((study.guide?.[conflict.studyKey] ?? conflict.mine) as Record<string, unknown>) }
    const theirs = conflict.theirs as Record<string, unknown>
    switch (conflict.part) {
      case 'skipped':
        if (theirs.skipped === undefined) delete current.skipped
        else current.skipped = theirs.skipped
        break
      case 'notes':
        current.notes = theirs.notes
        break
      case 'rows':
        current.rows = theirs.rows
        break
      case 'series':
        current.series = theirs.series
        break
      case 'packHold':
        current.packHold = theirs.packHold
        break
      case 'customSettings':
        current.customSettings = theirs.customSettings
        break
      case 'setting':
        current.settings = {
          ...((current.settings as Record<string, number> | undefined) ?? {}),
          [conflict.settingKey!]: (theirs.settings as Record<string, number>)[conflict.settingKey!],
        }
        break
      case 'options':
        for (const opt of GUIDE_OPTION_KEYS) {
          if (theirs[opt] !== undefined) current[opt] = theirs[opt]
        }
        break
    }
    return { ...study, guide: { ...study.guide, [conflict.studyKey]: current as NonNullable<Guide[GuideKey]> } }
  }
  if (conflict.field === 'confirmation') {
    const a = study.analysis ?? { series: {} }
    const conf = a.confirmation ?? { runs: conflict.runIndex + 1, values: {} }
    const arr = [...(conf.values[conflict.seriesKey] ?? [])]
    while (arr.length <= conflict.runIndex) arr.push(null)
    arr[conflict.runIndex] = conflict.theirs
    return {
      ...study,
      analysis: { ...a, confirmation: { runs: Math.max(conf.runs, arr.length), values: { ...conf.values, [conflict.seriesKey]: arr } } },
    }
  }
  return {
    ...study,
    runs: study.runs.map((run) => {
      if (run.id !== conflict.runId) return run
      switch (conflict.field) {
        case 'result': {
          const values = [...run.results[conflict.responseId]]
          values[conflict.cavity] = conflict.theirs
          return { ...run, results: { ...run.results, [conflict.responseId]: values } }
        }
        case 'shotValue': {
          const nCav = run.results[conflict.responseId]?.length ?? study.cavities
          const existing = run.shotValues?.[conflict.responseId] ?? []
          const nShots = Math.max(existing.length, conflict.shot + 1)
          const grid = Array.from({ length: nShots }, (_, s) => {
            const row = Array.from({ length: nCav }, (_, c) => existing[s]?.[c] ?? null)
            if (s === conflict.shot) row[conflict.cavity] = conflict.theirs
            return row
          })
          return setShotValues(run, conflict.responseId, grid, nCav)
        }
        case 'status':
          return { ...run, status: conflict.theirs, abortReason: conflict.theirsAbortReason }
        case 'notes':
          return { ...run, notes: conflict.theirs }
      }
    }),
  }
}
