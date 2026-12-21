import { GUIDE_ORDER } from './settings'
import { parseStudy } from './file'
import type { Study } from './schema'

export const HISTORY_LIMIT = 20
export const CHECKPOINT_INTERVAL = 5 * 60_000

export interface Revision {
  createdAt: string
  label: string
  manual: boolean
  json: string
}

export function snapshot(study: Study, label: string, manual = false): Revision {
  return { createdAt: new Date().toISOString(), label, manual, json: JSON.stringify(study) }
}

export function readRevision(id: string, revision: Revision) {
  const study = parseStudy(revision.json)
  if (study.id !== id) throw new Error('This version belongs to a different study.')
  return study
}

// Always capture the state before a destructive edit, even inside the normal
// autosave delay. Ordinary typing and measurement entry share a time window.
export function changeReason(before: Study, after: Study): string | undefined {
  if (before.cavities !== after.cavities) return 'Before cavity count change'
  if (before.design !== after.design) return 'Before DOE design change'
  if (before.runs.length > after.runs.length) return 'Before run removal'
  if (before.factors.length > after.factors.length) return 'Before factor removal'
  if (before.responses !== after.responses && before.responses.some((r) =>
    !after.responses.some((next) => next.id === r.id && next.kind === r.kind && next.perCavity === r.perCavity && next.quantity === r.quantity)
  )) return 'Before response change'
  if (before.guide !== after.guide) {
    for (const key of GUIDE_ORDER) {
      const prev = before.guide?.[key]
      const next = after.guide?.[key]
      if (prev && (!next || next.rows.length < prev.rows.length)) return 'Before measurement removal'
    }
    const previousPack = before.guide?.gateSeal?.packHold
    const nextPack = after.guide?.gateSeal?.packHold
    if ((before.guide?.balance?.series?.length ?? 0) > (after.guide?.balance?.series?.length ?? 0) ||
      (previousPack && (!nextPack || previousPack.pressureRows.length > nextPack.pressureRows.length ||
        previousPack.timeRows.length > nextPack.timeRows.length))) return 'Before measurement removal'
  }
}
