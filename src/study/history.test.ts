import { IDBFactory } from 'fake-indexeddb'
import { expect, it } from 'vitest'
import { serializeStudy } from './file'
import { changeReason, readRevision, snapshot } from './history'
import { IndexedDbStudyStore } from './storage'
import { makeTestStudy } from './testStudy'

it('upgrades existing browser studies without rewriting or losing the working copy', async () => {
  const factory = new IDBFactory()
  const study = makeTestStudy()
  await new Promise<void>((resolve, reject) => {
    const req = factory.open('molding-doe', 1)
    req.onupgradeneeded = () => {
      const old = req.result.createObjectStore('studies', { keyPath: 'id' })
      old.put({ id: study.id, name: study.name, updatedAt: study.updatedAt, runs: study.runs.length, json: serializeStudy(study) })
    }
    req.onerror = () => reject(req.error)
    req.onsuccess = () => { req.result.close(); resolve() }
  })
  const store = new IndexedDbStudyStore(factory)
  expect(await store.load(study.id)).toEqual(study)
  await store.save({ ...study, goal: 'Revised' }, snapshot(study, 'First trial', true))
  const reopened = new IndexedDbStudyStore(factory)
  expect((await reopened.load(study.id))?.goal).toBe('Revised')
  expect(readRevision(study.id, (await reopened.history(study.id))[0])).toEqual(study)
})

it('distinguishes destructive operations from routine editing', () => {
  const study = makeTestStudy()
  study.guide = { balance: { rows: [[1, 2]] } }
  expect(changeReason(study, { ...study, name: 'Editing' })).toBeUndefined()
  expect(changeReason(study, { ...study, guide: { balance: { rows: [[2, 2]] } } })).toBeUndefined()
  expect(changeReason(study, { ...study, guide: {} })).toMatch(/measurement removal/)
  expect(changeReason(study, { ...study, runs: [] })).toMatch(/run removal/)
  expect(changeReason(study, { ...study, responses: [] })).toMatch(/response change/)
  expect(changeReason(study, { ...study, cavities: 1 })).toMatch(/cavity count/)
})
