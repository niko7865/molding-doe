import { describe, expect, it } from 'vitest'
import { demoStudy } from './demo'
import { parseStudy, serializeStudy } from './file'
import { applyMerge, preparePressCopy, previewMerge } from './handoff'
import type { Study } from './schema'
import { setShotValues } from './shots'
import { makeTestStudy } from './testStudy'

function issue(master: Study) {
  return parseStudy(serializeStudy(preparePressCopy(master, { technician: ' B shift ', instructions: 'Record the first lot', start: 'run' })))
}

describe('technician handoff', () => {
  it('keeps independent file identities and ignores unchanged results and unrelated tablet edits', () => {
    const master = demoStudy()
    const file = issue(master)
    expect(file.id).not.toBe(master.id)
    expect(file.handoff).toMatchObject({ masterId: master.id, technician: 'B shift', start: 'run' })
    file.responses[0].specLow = 400
    file.qualification = undefined
    file.factors[0].low = 12
    const saved = serializeStudy(master)
    const review = previewMerge(master, file)
    expect([review.filled, review.conflicts.length]).toEqual([0, 0])
    expect(review.merged).toEqual(master)
    expect(serializeStudy(master)).toBe(saved)
    expect(() => previewMerge(file, master)).toThrow(/master study/)
    expect(() => previewMerge(makeTestStudy(), file)).toThrow(/different master/)
  })

  it('keeps the original readings independent and returns partial molding study entries', () => {
    const master = makeTestStudy()
    master.guide = { balance: { rows: [] } }
    const file = preparePressCopy(master, { technician: '', instructions: '', start: 'balance' })
    file.guide!.balance!.series = [{ fill: 35, weights: [null, null] }]
    file.guide!.gateSeal = { rows: [{ time: 2, weight: null }] }
    file.guide!.viscosity = { rows: [{ speed: 30, fillTime: null, pressure: null }] }
    file.runs[0].results.weight[0] = 10
    expect(master.guide).toEqual({ balance: { rows: [] } })
    expect(file.handoff?.runs[0].results.weight[0]).toBeNull()
    const review = previewMerge(master, file)
    expect(review.merged.guide).toEqual(file.guide)
    expect(review.merged.runs[0].results.weight).toEqual([10, null])
  })

  it('keeps a legacy single reading when the press records an additional shot', () => {
    const master = makeTestStudy()
    master.runs[0].results.weight = [12, 13]
    const file = issue(master)
    master.runs[0].results.weight[0] = 14
    file.runs[0] = setShotValues(file.runs[0], 'weight', [[12, 13], [16, null]], 2)
    const review = previewMerge(master, file)
    expect(review.conflicts).toEqual([])
    expect(review.merged.runs[0].shotValues?.weight).toEqual([[14, 13], [16, null]])
    expect(review.merged.runs[0].results.weight).toEqual([15, 13])
  })

  it('previews additions, blocks incomplete decisions and protects engineer-only changes', () => {
    const master = makeTestStudy()
    master.runs[0].results.weight = [12, null]
    master.runs[0].notes = 'Existing note'
    const file = issue(master)
    master.runs[0].notes = 'Engineer update'
    master.runs[0].results.weight[0] = 13
    file.runs[0].results.weight = [14, 15]
    file.runs[0].status = 'done'
    const saved = serializeStudy(master)
    const review = previewMerge(master, file)
    expect(serializeStudy(master)).toBe(saved)
    expect(review.conflicts).toMatchObject([{ field: 'result', mine: 13, theirs: 14 }])
    expect(() => applyMerge(review, [])).toThrow(/every difference/)
    expect(applyMerge(review, ['mine']).runs[0].results.weight).toEqual([13, 15])
    const merged = applyMerge(review, ['theirs'])
    expect(merged.runs[0]).toMatchObject({ notes: 'Engineer update', status: 'done', results: { weight: [14, 15] } })
    expect(merged.handoff).toBeUndefined()
    expect(previewMerge(merged, file).conflicts).toEqual([])
  })

  it('retains shot provenance and recomputes means when both copies edit a shot', () => {
    const master = demoStudy()
    const file = issue(master)
    const update = (study: Study, weight: number) => {
      const run = study.runs[0]
      const grid = run.shotValues!.weight.map((row) => [...row])
      grid[1][0] = weight
      study.runs[0] = setShotValues(run, 'weight', grid, 2)
    }
    update(master, 38)
    update(file, 38.2)
    const review = previewMerge(master, file)
    expect(review.conflicts).toMatchObject([{ field: 'shotValue', cavity: 0, shot: 1, mine: 38, theirs: 38.2 }])
    const result = applyMerge(review, ['theirs'])
    expect(result.runs[0].results.weight).toEqual(file.runs[0].results.weight)
  })

  it('shows table conflicts and leaves independently edited notes and settings in the master', () => {
    const master = makeTestStudy()
    master.guide = { balance: { rows: [[10, 11]], settings: { melt: 205 }, notes: 'Initial' } }
    const file = issue(master)
    master.guide.balance!.settings!.melt = 215
    master.guide.balance!.notes = 'New note'
    master.guide.balance!.rows[0][1] = 12
    file.guide!.balance!.rows[0][1] = 13
    const review = previewMerge(master, file)
    expect(review.conflicts).toMatchObject([{ field: 'guide', part: 'rows' }])
    expect(applyMerge(review, ['theirs']).guide?.balance).toMatchObject({ rows: [[10, 13]], notes: 'New note', settings: { melt: 215 } })
  })

  it('rejects changed run settings, cavity counts, and unrecognized runs before merging', () => {
    const master = makeTestStudy()
    const file = issue(master)
    file.runs[0].results.weight[0] = 12
    expect(() => previewMerge({ ...master, cavities: 3 }, file)).toThrow(/cavity count/)
    expect(() => previewMerge({ ...master, runs: [] }, file)).toThrow(/active run/)
    file.runs[0].settings = {}
    expect(() => previewMerge(master, file)).toThrow(/same settings/)
    file.runs[0].id = 'unknown'
    expect(() => previewMerge(master, file)).toThrow(/added/)
  })

  it('allows master to upgrade an untouched response to shot values without blocking notes-only returns', () => {
    const master = makeTestStudy()
    master.runs[0].results.weight = [12, 13]
    const file = issue(master)
    master.runs[0] = setShotValues(master.runs[0], 'weight', [[12, 13], [14, 15]], 2)
    file.runs[0].notes = 'Observed slight splay'
    const review = previewMerge(master, file)
    expect(review.conflicts).toEqual([])
    expect(review.merged.runs[0].shotValues?.weight).toEqual([[12, 13], [14, 15]])
    expect(review.merged.runs[0].notes).toBe('Observed slight splay')
  })

  it('merges or conflicts on abortReason updates for already-aborted runs', () => {
    const master = makeTestStudy()
    master.runs[0].status = 'aborted'
    master.runs[0].abortReason = ''
    const file = issue(master)
    file.runs[0].abortReason = 'Short shot at low pressure'
    const filled = previewMerge(master, file)
    expect(filled.conflicts).toEqual([])
    expect(filled.merged.runs[0].abortReason).toBe('Short shot at low pressure')

    master.runs[0].abortReason = 'Heater fault'
    const conflicted = previewMerge(master, file)
    expect(conflicted.conflicts).toMatchObject([
      { field: 'status', mine: 'aborted', theirs: 'aborted', theirsAbortReason: 'Short shot at low pressure' },
    ])
    expect(applyMerge(conflicted, ['theirs']).runs[0].abortReason).toBe('Short shot at low pressure')
  })

  it('keeps a legacy run unchanged when keeping master on every shotValue conflict', () => {
    const master = makeTestStudy()
    master.runs[0].results.weight = [12, 13]
    const file = issue(master)
    file.runs[0] = setShotValues(file.runs[0], 'weight', [[14, 15]], 2)
    const review = previewMerge(master, file)
    expect(review.filled).toBe(0)
    expect(review.conflicts.map((c) => c.field)).toEqual(['shotValue', 'shotValue'])
    expect(applyMerge(review, ['mine', 'mine'])).toEqual(master)
  })
})
