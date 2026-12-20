import { describe, expect, it } from 'vitest'
import { parseStudy, serializeStudy, StudyFileError, studyFileName } from './file'
import { createStudy, doeEnabled, SCHEMA_VERSION } from './schema'
import { makeTestStudy } from './testStudy'

describe('study file', () => {
  it('round-trips a study', () => {
    const s = makeTestStudy()
    expect(parseStudy(serializeStudy(s))).toEqual(s)
  })

  it('rejects text that is not JSON', () => {
    expect(() => parseStudy('not json')).toThrow(StudyFileError)
  })

  it('rejects JSON that is not a study', () => {
    expect(() => parseStudy('{"hello": 1}')).toThrow(/schema version/)
  })

  it('rejects a file from a newer app version', () => {
    expect(() => parseStudy(JSON.stringify({ ...makeTestStudy(), schemaVersion: 99 }))).toThrow(/newer version/)
  })

  it('names the damaged field', () => {
    const bad = { ...makeTestStudy(), cavities: 0 }
    expect(() => parseStudy(JSON.stringify(bad))).toThrow(/cavities/)
  })

  it('builds a safe file name', () => {
    expect(studyFileName({ ...makeTestStudy(), name: 'Housing: rev B/C' })).toBe('Housing- rev B-C.doe.json')
    expect(studyFileName({ ...makeTestStudy(), name: '  ' })).toBe('study.doe.json')
  })
})

describe('DOE stage flag', () => {
  it('is off for a new study and kept through save and open', () => {
    const s = createStudy('new')
    expect(doeEnabled(s)).toBe(false)
    expect(doeEnabled(parseStudy(serializeStudy({ ...s, doe: true })))).toBe(true)
  })

  it('treats files saved before the flag as DOE studies when they have runs', () => {
    // JSON.stringify drops undefined fields, as in a file written before the flag existed.
    expect(doeEnabled(parseStudy(JSON.stringify({ ...makeTestStudy(), doe: undefined })))).toBe(true)
    expect(doeEnabled(parseStudy(JSON.stringify({ ...createStudy('empty'), doe: undefined })))).toBe(false)
  })

  it('switching it off keeps the runs', () => {
    const s = { ...makeTestStudy(), doe: false }
    expect(doeEnabled(s)).toBe(false)
    expect(s.runs.length).toBeGreaterThan(0)
  })
})

describe('format 1 files', () => {
  it('upgrade the process window to melt temperature', () => {
    const v1 = {
      ...makeTestStudy(),
      schemaVersion: 1,
      guide: { window: { notes: 'x', rows: [{ melt: 230, hold: 450, outcome: 'good' }] } },
    }
    const s = parseStudy(JSON.stringify(v1))
    expect(s.schemaVersion).toBe(SCHEMA_VERSION)
    expect(s.guide!.window).toEqual({ notes: 'x', temperature: 'melt', rows: [{ temp: 230, hold: 450, outcome: 'good' }] })
  })
})

describe('format 2 files', () => {
  it('move a study intensification ratio onto the press', () => {
    const v2 = {
      ...makeTestStudy(),
      schemaVersion: 2,
      machine: { name: 'Press 3' },
      guide: {
        viscosity: { ratio: 10, rows: [] },
        pressureDrop: { ratio: 10, rows: [] },
      },
    }
    const s = parseStudy(JSON.stringify(v2))
    expect(s.machine).toEqual({ name: 'Press 3', pressureDisplay: 'hydraulic', intensificationRatio: 10 })
    expect(s.guide!.viscosity).toEqual({ rows: [] })
    expect(s.guide!.pressureDrop).toEqual({ rows: [] })
  })

  it('keep a hydraulic press ratio that is already set, and leave plastic studies alone', () => {
    const own = { ...makeTestStudy(), schemaVersion: 2, machine: { name: 'P', pressureDisplay: 'hydraulic', intensificationRatio: 12 }, guide: { viscosity: { ratio: 10, rows: [] } } }
    expect(parseStudy(JSON.stringify(own)).machine?.intensificationRatio).toBe(12)
    const plastic = { ...makeTestStudy(), schemaVersion: 2, machine: null, guide: { viscosity: { ratio: 1, rows: [] } } }
    expect(parseStudy(JSON.stringify(plastic)).machine).toBeNull()
  })

  it('create a press for a hydraulic ratio when the study had none', () => {
    const none = { ...makeTestStudy(), schemaVersion: 2, machine: null, guide: { pressureDrop: { ratio: 8, rows: [] } } }
    expect(parseStudy(JSON.stringify(none)).machine).toEqual({ name: '', pressureDisplay: 'hydraulic', intensificationRatio: 8 })
  })
})
