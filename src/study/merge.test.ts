import { describe, expect, it } from 'vitest'
import { MergeError, mergeStudies, resolveConflict } from './merge'
import type { Run, Study } from './schema'
import { setShotValues } from './shots'
import { makeTestStudy } from './testStudy'

function withRun(study: Study, id: string, change: Partial<Run>): Study {
  return { ...study, runs: study.runs.map((r) => (r.id === id ? { ...r, ...change } : r)) }
}

describe('mergeStudies', () => {
  it('fills values that only the other copy has', () => {
    const mine = makeTestStudy()
    const theirs = withRun(mine, 'r1', {
      results: { weight: [12.1, 12.3], flash: [1, 2] },
      status: 'done',
      notes: 'short shot on first 2',
      updatedAt: '2026-01-02T00:00:00.000Z',
    })
    const { merged, conflicts, filled } = mergeStudies(mine, theirs)
    expect(conflicts).toEqual([])
    expect(filled).toBe(4)
    expect(merged.runs[0]).toMatchObject({
      results: { weight: [12.1, 12.3], flash: [1, 2] },
      status: 'done',
      notes: 'short shot on first 2',
      updatedAt: '2026-01-02T00:00:00.000Z',
    })
    expect(merged.runs[1]).toEqual(mine.runs[1])
  })

  it('keeps my values when the other copy is empty', () => {
    const mine = withRun(makeTestStudy(), 'r1', { results: { weight: [12, 12], flash: [1, 1] }, status: 'done' })
    const theirs = makeTestStudy()
    const { merged, conflicts, filled } = mergeStudies(mine, { ...theirs, id: mine.id })
    expect(filled).toBe(0)
    expect(conflicts).toEqual([])
    expect(merged.runs[0].results.weight).toEqual([12, 12])
    expect(merged.runs[0].status).toBe('done')
  })

  it('reports differing values as conflicts and keeps mine until resolved', () => {
    const base = makeTestStudy()
    const mine = withRun(base, 'r2', { results: { weight: [12, null], flash: [null, null] }, status: 'done', notes: 'a' })
    const theirs = withRun(base, 'r2', {
      results: { weight: [12.5, 12.2], flash: [null, null] },
      status: 'aborted',
      abortReason: 'heater fault',
      notes: 'b',
    })
    const { merged, conflicts, filled } = mergeStudies(mine, theirs)
    expect(filled).toBe(1)
    expect(conflicts.map((c) => c.field)).toEqual(['result', 'status', 'notes'])
    expect(merged.runs[1].results.weight).toEqual([12, 12.2])

    let resolved = merged
    for (const c of conflicts) resolved = resolveConflict(resolved, c, 'theirs')
    expect(resolved.runs[1]).toMatchObject({
      results: { weight: [12.5, 12.2] },
      status: 'aborted',
      abortReason: 'heater fault',
      notes: 'b',
    })
    expect(resolveConflict(merged, conflicts[0], 'mine')).toBe(merged)
  })

  it('refuses to merge a different study', () => {
    expect(() => mergeStudies(makeTestStudy(), makeTestStudy())).toThrow(MergeError)
  })

  it('merges scientific molding studies and confirmation runs, flagging differing entries as conflicts', () => {
    const base = makeTestStudy()
    const mine: Study = {
      ...base,
      guide: {
        gateSeal: { rows: [{ time: 1, weight: 30 }, { time: 2, weight: 31 }, { time: 3, weight: 31 }] },
      },
      analysis: {
        series: {},
        optimum: [0, 0],
        confirmation: { runs: 2, values: { 'weight:mean': [12.1, null] } },
      },
    }
    const theirs: Study = {
      ...base,
      guide: {
        viscosity: { rows: [{ speed: 20, fillTime: 2, pressure: 500 }, { speed: 50, fillTime: 0.8, pressure: 700 }, { speed: 80, fillTime: 0.5, pressure: 900 }] },
        gateSeal: { rows: [{ time: 1, weight: 30.2 }, { time: 2, weight: 31.1 }, { time: 3, weight: 31.1 }] },
      },
      analysis: {
        series: {},
        optimum: [0, 0],
        confirmation: { runs: 2, values: { 'weight:mean': [12.3, 12.2] } },
      },
    }
    const { merged, conflicts, filled } = mergeStudies(mine, theirs)
    expect(filled).toBe(2) // viscosity study + 2nd confirmation run
    expect(merged.guide?.viscosity?.rows).toHaveLength(3)
    expect(merged.analysis?.confirmation?.values['weight:mean']).toEqual([12.1, 12.2])
    expect(conflicts.map((c) => c.field)).toEqual(['guide', 'confirmation'])

    let resolved = merged
    for (const c of conflicts) resolved = resolveConflict(resolved, c, 'theirs')
    expect(resolved.guide?.gateSeal?.rows[0].weight).toBe(30.2)
    expect(resolved.analysis?.confirmation?.values['weight:mean']).toEqual([12.3, 12.2])
  })

  it('merges non-conflicting sub-fields within the same molding study and ignores key order', () => {
    const base = makeTestStudy()
    const mine: Study = {
      ...base,
      guide: {
        viscosity: {
          notes: 'Engineer setup',
          settings: { melt: 235 },
          rows: [{ speed: null, fillTime: null, pressure: null }],
        },
        gateSeal: {
          notes: '',
          rows: [{ time: 1, weight: 30 }, { time: 2, weight: 31 }],
        },
      },
    }
    const theirs: Study = {
      ...base,
      guide: {
        viscosity: {
          settings: { moldMoving: 60 },
          rows: [
            { speed: 20, fillTime: 2, pressure: 500 },
            { speed: 50, fillTime: 0.8, pressure: 700 },
            { speed: 80, fillTime: 0.5, pressure: 900 },
          ],
        },
        gateSeal: {
          rows: [{ weight: 30, time: 1 }, { weight: 31, time: 2 }],
        },
      },
    }
    const { merged, conflicts, filled } = mergeStudies(mine, theirs)
    expect(conflicts).toEqual([])
    expect(filled).toBe(2) // viscosity moldMoving setting + viscosity rows
    expect(merged.guide?.viscosity?.notes).toBe('Engineer setup')
    expect(merged.guide?.viscosity?.settings).toEqual({ melt: 235, moldMoving: 60 })
    expect(merged.guide?.viscosity?.rows).toHaveLength(3)
  })

  it('reports targeted setting and notes conflicts and preserves non-conflicting parts on resolve', () => {
    const base = makeTestStudy()
    const mine: Study = {
      ...base,
      guide: {
        viscosity: {
          notes: 'Lot A',
          settings: { melt: 235, moldMoving: 55 },
          rows: [{ speed: 20, fillTime: 2, pressure: 500 }],
        },
      },
    }
    const theirs: Study = {
      ...base,
      guide: {
        viscosity: {
          notes: 'Lot B',
          settings: { melt: 240, nozzle: 230 },
          rows: [{ speed: 20, fillTime: 2, pressure: 500 }],
        },
      },
    }
    const { merged, conflicts, filled } = mergeStudies(mine, theirs)
    expect(filled).toBe(1) // nozzle filled in
    expect(conflicts.map((c) => (c.field === 'guide' ? `${c.part}:${c.settingKey ?? ''}` : c.field))).toEqual(['notes:', 'setting:melt'])
    const resolved = resolveConflict(merged, conflicts[1], 'theirs')
    expect(resolved.guide?.viscosity?.settings).toEqual({ melt: 240, moldMoving: 55, nozzle: 230 })
    expect(resolved.guide?.viscosity?.notes).toBe('Lot A')
  })

  it('reports balance.series conflict separately without overwriting mine.rows when theirs.rows is empty', () => {
    const base = makeTestStudy()
    const mine: Study = {
      ...base,
      guide: {
        balance: {
          rows: [[10, 9.5]],
          series: [{ fill: 10, weights: [1.1, 0.9] }],
        },
      },
    }
    const theirs: Study = {
      ...base,
      guide: {
        balance: {
          rows: [],
          series: [{ fill: 10, weights: [1.0, 1.0] }],
        },
      },
    }
    const { merged, conflicts } = mergeStudies(mine, theirs)
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0].field === 'guide' && conflicts[0].part).toBe('series')
    const resolved = resolveConflict(merged, conflicts[0], 'theirs')
    expect(resolved.guide?.balance?.rows).toEqual([[10, 9.5]])
    expect(resolved.guide?.balance?.series).toEqual([{ fill: 10, weights: [1.0, 1.0] }])
  })

  it('takes their pack and hold step when mine has none, and reports a conflict when both differ', () => {
    const base = makeTestStudy()
    const rows = [{ time: 1, weight: 30 }, { time: 2, weight: 31 }, { time: 3, weight: 31.2 }]
    const ph = (packTime: number) => ({ packTime, packOnlyWeight: 31, pressureRows: [{ pressure: 500, weight: 31 }], timeRows: [] })
    const mine: Study = { ...base, guide: { gateSeal: { rows } } }
    const theirs: Study = { ...base, guide: { gateSeal: { rows, gate: 'hot', packHold: ph(4) } } }
    const filledIn = mergeStudies(mine, theirs)
    expect(filledIn.conflicts).toHaveLength(0)
    expect(filledIn.merged.guide?.gateSeal?.packHold?.packTime).toBe(4)
    expect(filledIn.merged.guide?.gateSeal?.gate).toBe('hot')

    const both = mergeStudies({ ...base, guide: { gateSeal: { rows, packHold: ph(5) } } }, theirs)
    const c = both.conflicts.find((x) => x.field === 'guide' && x.part === 'packHold')!
    expect(c).toBeDefined()
    expect(resolveConflict(both.merged, c, 'theirs').guide?.gateSeal?.packHold?.packTime).toBe(4)
  })

  it('reports distinct rows and series conflicts when both differ and resolves them independently', () => {
    const base = makeTestStudy()
    const mine: Study = {
      ...base,
      guide: {
        balance: {
          rows: [[10, 9.5]],
          series: [{ fill: 10, weights: [1.1, 0.9] }],
        },
      },
    }
    const theirs: Study = {
      ...base,
      guide: {
        balance: {
          rows: [[10.2, 9.8]],
          series: [{ fill: 20, weights: [2.1, 1.9] }],
        },
      },
    }
    const { merged, conflicts } = mergeStudies(mine, theirs)
    expect(conflicts.map((c) => (c.field === 'guide' ? c.part : c.field))).toEqual(['rows', 'series'])
    const resolvedRows = resolveConflict(merged, conflicts[0], 'theirs')
    expect(resolvedRows.guide?.balance?.rows).toEqual([[10.2, 9.8]])
    expect(resolvedRows.guide?.balance?.series).toEqual([{ fill: 10, weights: [1.1, 0.9] }])
    const resolvedSeries = resolveConflict(merged, conflicts[1], 'theirs')
    expect(resolvedSeries.guide?.balance?.rows).toEqual([[10, 9.5]])
    expect(resolvedSeries.guide?.balance?.series).toEqual([{ fill: 20, weights: [2.1, 1.9] }])
  })

  it('merges shotValues cell by cell and keeps run.results synced as per-cavity means', () => {
    const base = makeTestStudy()
    const mine = {
      ...base,
      runs: base.runs.map((r) =>
        r.id === 'r1'
          ? setShotValues(
              r,
              'weight',
              [
                [10, 20],
                [12, null],
              ],
              2,
            )
          : r,
      ),
    }
    const theirs = {
      ...base,
      runs: base.runs.map((r) =>
        r.id === 'r1'
          ? setShotValues(
              r,
              'weight',
              [
                [10, 21],
                [12, 24],
              ],
              2,
            )
          : r,
      ),
    }
    const { merged, conflicts, filled } = mergeStudies(mine, theirs)
    expect(filled).toBe(1)
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0]).toMatchObject({ field: 'shotValue', runId: 'r1', responseId: 'weight', shot: 0, cavity: 1, mine: 20, theirs: 21 })
    expect(merged.runs[0].shotValues?.weight).toEqual([
      [10, 20],
      [12, 24],
    ])
    expect(merged.runs[0].results.weight).toEqual([11, 22])

    const resolved = resolveConflict(merged, conflicts[0], 'theirs')
    expect(resolved.runs[0].shotValues?.weight).toEqual([
      [10, 21],
      [12, 24],
    ])
    expect(resolved.runs[0].results.weight).toEqual([11, 22.5])
  })
})

describe('merging study-level records filled in at the press', () => {
  it('fills spec limits and baselines only their copy has, and reports differing ones', () => {
    const mine = makeTestStudy()
    const theirs: Study = {
      ...mine,
      responses: mine.responses.map((r) => (r.id === 'weight' ? { ...r, specLow: 11.5, specHigh: 12.5, monitored: false } : r)),
      baseline: { weight: [12, 12.1, 11.9] },
    }
    const first = mergeStudies(mine, theirs)
    expect(first.conflicts).toEqual([])
    expect(first.merged.responses.find((r) => r.id === 'weight')).toMatchObject({ specLow: 11.5, specHigh: 12.5, monitored: false })
    expect(first.merged.baseline).toEqual({ weight: [12, 12.1, 11.9] })

    const differing: Study = {
      ...theirs,
      responses: theirs.responses.map((r) => (r.id === 'weight' ? { ...r, specHigh: 12.6 } : r)),
      baseline: { weight: [12, 12.2] },
    }
    const second = mergeStudies(first.merged, differing)
    expect(second.conflicts.map((c) => c.field).sort()).toEqual(['baseline', 'spec'])
    let resolved = second.merged
    for (const c of second.conflicts) resolved = resolveConflict(resolved, c, 'theirs')
    expect(resolved.responses.find((r) => r.id === 'weight')!.specHigh).toBe(12.6)
    expect(resolved.baseline!.weight).toEqual([12, 12.2])
  })

  it('takes checklist ticks, temperatures and water-line flows made at the press', () => {
    const base = makeTestStudy()
    const mine: Study = {
      ...base,
      qualification: {
        checklist: [
          { id: 'c1', label: 'Material dried', done: false },
          { id: 'c2', label: 'Water lines documented', done: true, date: '2026-12-19', initials: 'NM' },
        ],
        waterLines: [{ id: 'w1', half: 'moving', circuit: 'M1', portIn: 'A1', portOut: 'A2' }],
        tempPoints: [{ id: 't1', half: 'moving', location: 'Cavity 1', measured: null }],
      },
    }
    const theirs: Study = {
      ...base,
      qualification: {
        checklist: [
          { id: 'c1', label: 'Material dried', done: true, date: '2026-12-20', initials: 'JS' },
          { id: 'c2', label: 'Water lines documented', done: true, date: '2026-12-20', initials: 'JS' },
          { id: 'c3', label: 'Added at the press', done: false },
        ],
        waterLines: [{ id: 'w1', half: 'moving', circuit: 'M1', portIn: 'A1', portOut: 'A2', flowRate: 6.5, supplyTemp: 60 }],
        tempPoints: [{ id: 't1', half: 'moving', location: 'Cavity 1', measured: 61 }],
        tempSetpoint: 60,
      },
    }
    const { merged, conflicts } = mergeStudies(mine, theirs)
    const q = merged.qualification!
    expect(q.checklist!.find((c) => c.id === 'c1')).toMatchObject({ done: true, initials: 'JS' })
    expect(q.checklist!.map((c) => c.id)).toEqual(['c1', 'c2', 'c3'])
    expect(q.waterLines![0]).toMatchObject({ flowRate: 6.5, supplyTemp: 60 })
    expect(q.tempPoints![0].measured).toBe(61)
    expect(q.tempSetpoint).toBe(60)
    // Both copies ticked c2 with different dates and initials: mine stays until the user picks.
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0]).toMatchObject({ field: 'qualification', part: 'checklist', id: 'c2' })
    const resolved = resolveConflict(merged, conflicts[0], 'theirs')
    expect(resolved.qualification!.checklist!.find((c) => c.id === 'c2')!.initials).toBe('JS')
  })

  it('keeps process tolerance preferences when merging confirmation runs', () => {
    const base = makeTestStudy()
    const mine: Study = { ...base, analysis: { series: {}, tolerances: { alarmFraction: 0.4 } } }
    const theirs: Study = { ...base, analysis: { series: {}, confirmation: { runs: 1, values: { 'weight:mean': [12] } } } }
    const { merged } = mergeStudies(mine, theirs)
    expect(merged.analysis!.confirmation!.values['weight:mean']).toEqual([12])
    expect(merged.analysis!.tolerances).toEqual({ alarmFraction: 0.4 })
  })

  it('flags a conflict rather than overwriting an edited checklist label when the other copy ticked the old label', () => {
    const base = makeTestStudy()
    const mine: Study = { ...base, qualification: { checklist: [{ id: 'c1', label: 'Dry resin at 180 F', done: false }] } }
    const theirs: Study = { ...base, qualification: { checklist: [{ id: 'c1', label: 'Material dried', done: true, date: '2026-12-20', initials: 'JS' }] } }
    const { merged, conflicts } = mergeStudies(mine, theirs)
    expect(merged.qualification!.checklist![0].label).toBe('Dry resin at 180 F')
    expect(merged.qualification!.checklist![0].done).toBe(false)
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0]).toMatchObject({ field: 'qualification', part: 'checklist', id: 'c1' })
  })
})
