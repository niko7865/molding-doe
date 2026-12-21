import { mergeStudies, MergeError, resolveConflict, sameJson, type MergeResult } from './merge'
import { newId, type Guide, type Run, type Study } from './schema'
import { GUIDE_ORDER } from './settings'

type Handoff = NonNullable<Study['handoff']>
export type Assignment = Pick<Handoff, 'technician' | 'instructions' | 'start'>
export type Choice = 'mine' | 'theirs'

export function preparePressCopy(study: Study, assignment: Assignment): Study {
  if (study.handoff) throw new MergeError('Prepare a press copy from the master study.')
  const preparedAt = new Date().toISOString()
  return {
    ...structuredClone(study),
    id: newId(),
    updatedAt: preparedAt,
    handoff: structuredClone({
      masterId: study.id, preparedAt,
      technician: assignment.technician.trim(), instructions: assignment.instructions.trim(), start: assignment.start,
      guide: study.guide,
      runs: study.runs.map(({ id, results, shotValues, notes, status, abortReason }) => ({ id, results, shotValues, notes, status, abortReason })),
    }),
  }
}

// Apply only fields edited at the press. For example, a technician's new notes
// must not reintroduce an old measurement table that the engineer has changed.
function changedGuide(master: Study, copy: Study, base: Handoff): Guide {
  const guide: Guide = {}
  for (const key of GUIDE_ORDER) {
    const original = base.guide?.[key]
    const incoming = copy.guide?.[key]
    if (!incoming || sameJson(original, incoming)) continue
    const current = master.guide?.[key]
    if (original && !current) throw new MergeError('A molding study edited at the press has been removed from the master. Check the study version.')
    const entry = { ...current } as Record<string, unknown>
    for (const [name, value] of Object.entries(incoming)) {
      if (name === 'settings') {
        const settings = { ...current?.settings }
        for (const [setting, reading] of Object.entries(incoming.settings ?? {})) {
          if (reading !== original?.settings?.[setting]) settings[setting] = reading
        }
        entry.settings = settings
      } else if (!original || !sameJson(value, (original as Record<string, unknown>)[name])) {
        entry[name] = value
      }
    }
    if (original?.skipped && !incoming.skipped) entry.skipped = false
    Object.assign(guide, { [key]: entry })
  }
  return guide
}

function changedRuns(master: Study, copy: Study, base: Handoff) {
  const current = new Map(master.runs.map((run) => [run.id, run]))
  const originals = new Map(base.runs.map((run) => [run.id, run]))
  const changes: Run[] = []
  for (const run of copy.runs) {
    const original = originals.get(run.id)
    if (!original) throw new MergeError(`Run ${run.order} was added on the press copy. Only runs issued by the master can be merged.`)
    if (sameJson(run.results, original.results) && sameJson(run.shotValues, original.shotValues)
      && run.notes === original.notes && run.status === original.status && run.abortReason === original.abortReason) continue

    const mine = current.get(run.id)
    if (!mine || mine.archived || !sameJson(mine.settings, run.settings)) {
      throw new MergeError(`Run ${run.order} no longer matches an active run with the same settings. Check the design before merging.`)
    }
    if (!sameJson(Object.keys(mine.results).sort(), Object.keys(run.results).sort())) {
      throw new MergeError(`Run ${run.order} has a different set of responses. Check the design before merging.`)
    }
    const results: Run['results'] = {}
    const shotValues: NonNullable<Run['shotValues']> = {}
    for (const [id, values] of Object.entries(run.results)) {
      const response = master.responses.find((r) => r.id === id)
      const other = copy.responses.find((r) => r.id === id)
      if (!response || !other || response.kind !== other.kind || response.quantity !== other.quantity ||
        response.perCavity !== other.perCavity || response.shots !== other.shots || mine.results[id]?.length !== values.length) {
        throw new MergeError(`Run ${run.order} has different responses or cavity counts. Check the design before merging.`)
      }
      const grid = run.shotValues?.[id]
      const valuesChanged = !sameJson(values, original.results[id])
      if ((!grid && mine.shotValues?.[id] && valuesChanged) || grid?.some((row) => row.length !== values.length)) {
        throw new MergeError(`Run ${run.order} has a different shot layout. Check the design before merging.`)
      }
      if (grid) {
        // Run entry seeds shot one from the original single reading for older files.
        const originalGrid = original.shotValues?.[id] ?? [original.results[id]]
        shotValues[id] = grid.map((row, s) => row.map((v, c) => v === originalGrid[s]?.[c] ? null : v))
      }
      results[id] = values.map((v, c) => v === original.results[id]?.[c] ? null : v)
    }
    changes.push({
      ...run, results, shotValues,
      notes: run.notes === original.notes ? '' : run.notes,
      status: run.status === original.status ? mine.status : run.status,
    })
  }
  return changes
}

export function previewMerge(master: Study, file: Study): MergeResult {
  if (master.handoff) throw new MergeError('Open the engineer’s master study to review returned results.')
  const base = file.handoff
  if (!base) return mergeStudies(master, file)
  if (base.masterId !== master.id) throw new MergeError('This press copy belongs to a different master study.')
  if (master.cavities !== file.cavities || (master.machine?.pressureDisplay ?? 'plastic') !== (file.machine?.pressureDisplay ?? 'plastic')
    || master.machine?.intensificationRatio !== file.machine?.intensificationRatio) {
    throw new MergeError('The cavity count or press pressure setup differs. Check the master and press copy before merging.')
  }
  // Handoffs carry the full study for reference, but only return molding studies
  // and DOE measurements. Design, specifications and sign-off stay with the master.
  return mergeStudies(master, {
    ...master,
    guide: changedGuide(master, file, base),
    runs: changedRuns(master, file, base),
    responses: [], qualification: undefined, analysis: undefined, baseline: undefined,
  })
}

export function applyMerge(preview: MergeResult, choices: (Choice | undefined)[]): Study {
  return preview.conflicts.reduce((study, conflict, index) => {
    const choice = choices[index]
    if (!choice) throw new MergeError('Choose which version to keep for every difference.')
    return resolveConflict(study, conflict, choice)
  }, preview.merged)
}
