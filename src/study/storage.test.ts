import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import { readRevision, snapshot, HISTORY_LIMIT } from './history'
import { IndexedDbStudyStore, MemoryStudyStore, type StudyStore } from './storage'
import { makeTestStudy } from './testStudy'

const stores: [string, () => StudyStore][] = [
  ['IndexedDB', () => new IndexedDbStudyStore(new IDBFactory())],
  ['memory', () => new MemoryStudyStore()],
]

describe.each(stores)('%s study store', (_, make) => {
  it('retains the newest points independently for each study and removes them with the study', async () => {
    const store = make()
    const a = makeTestStudy()
    const b = makeTestStudy()
    await store.save(b, snapshot(b, 'Other study'))
    for (let i = 0; i <= HISTORY_LIMIT; i++) {
      a.name = `Trial ${i}`
      await store.save(a, snapshot(a, a.name, true))
    }
    const history = await store.history(a.id)
    expect(history).toHaveLength(HISTORY_LIMIT)
    expect(history[0]).toMatchObject({ label: a.name, manual: true })
    expect(readRevision(a.id, history.at(-1)!).name).toBe('Trial 1')
    expect(() => readRevision(b.id, history[0])).toThrow(/different study/)
    await store.remove(a.id)
    expect(await store.history(a.id)).toEqual([])
    expect(await store.history(b.id)).toHaveLength(1)
  })

  it('protects the existing copy on same-study import and skips identical imports', async () => {
    const store = make()
    const a = makeTestStudy()
    await store.save(a, 'import')
    await store.save(a, 'import')
    expect(await store.history(a.id)).toEqual([])
    await store.save({ ...a, name: 'Imported' }, 'import')
    const history = await store.history(a.id)
    expect(history).toHaveLength(1)
    expect(history[0].label).toBe('Before file import')
    expect(readRevision(a.id, history[0])).toEqual(a)
    expect((await store.load(a.id))?.name).toBe('Imported')
  })

  it('saves, lists newest first, loads and removes', async () => {
    const store = make()
    const a = { ...makeTestStudy(), name: 'A', updatedAt: '2026-01-01T00:00:00.000Z' }
    const b = { ...makeTestStudy(), name: 'B', updatedAt: '2026-02-01T00:00:00.000Z' }
    await store.save(a)
    await store.save(b)
    expect((await store.list()).map((s) => s.name)).toEqual(['B', 'A'])
    expect(await store.load(a.id)).toEqual(a)

    await store.save({ ...a, name: 'A2', updatedAt: '2026-03-01T00:00:00.000Z' })
    expect((await store.list()).map((s) => s.name)).toEqual(['A2', 'B'])

    await store.remove(b.id)
    expect(await store.load(b.id)).toBeNull()
    expect(await store.list()).toHaveLength(1)
  })
})
