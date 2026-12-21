import { parseStudy, serializeStudy } from './file'
import { HISTORY_LIMIT, snapshot, type Revision } from './history'
import type { Study } from './schema'

/** Summary shown in the "recent studies" list without loading every study. */
export interface StudySummary {
  id: string
  name: string
  updatedAt: string
  runs: number
}

/**
 * Where the browser keeps working copies of studies. This is a safety net against a closed tab,
 * not the system of record: the study file is what people share.
 */
export interface StudyStore {
  list(): Promise<StudySummary[]>
  load(id: string): Promise<Study | null>
  save(study: Study, point?: Revision | 'import'): Promise<void>
  history(id: string): Promise<Revision[]>
  remove(id: string): Promise<void>
}

function workingName(study: Study) {
  return study.handoff ? `${study.name} · Press copy${study.handoff.technician ? ' · ' + study.handoff.technician : ''}` : study.name
}

const DB_NAME = 'molding-doe'
const STORE = 'studies'
const HISTORY = 'revisions'

function importedPoint(previous: Study | null, study: Study) {
  if (previous && serializeStudy(previous) !== serializeStudy(study)) return snapshot(previous, 'Before file import')
}

function committed(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error ?? new Error('Storage write aborted'))
  })
}

interface Row extends StudySummary {
  json: string
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export class IndexedDbStudyStore implements StudyStore {
  private db: Promise<IDBDatabase>

  constructor(factory: IDBFactory = indexedDB) {
    this.db = new Promise((resolve, reject) => {
      const open = factory.open(DB_NAME, 2)
      open.onupgradeneeded = () => {
        const db = open.result
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' })
        if (!db.objectStoreNames.contains(HISTORY)) {
          const history = db.createObjectStore(HISTORY, { autoIncrement: true })
          history.createIndex('studyId', 'studyId')
        }
      }
      let blocked = false
      open.onblocked = () => {
        blocked = true
        reject(new Error('Close other tabs of this app and reload to enable revision history.'))
      }
      open.onsuccess = () => {
        const db = open.result
        db.onversionchange = () => db.close()
        if (blocked) db.close()
        else resolve(db)
      }
      open.onerror = () => reject(open.error)
    })
  }

  private async store(mode: IDBTransactionMode): Promise<IDBObjectStore> {
    return (await this.db).transaction(STORE, mode).objectStore(STORE)
  }

  async list(): Promise<StudySummary[]> {
    const rows = await request((await this.store('readonly')).getAll() as IDBRequest<Row[]>)
    return rows
      .map(({ id, name, updatedAt, runs }) => ({ id, name, updatedAt, runs }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  async load(id: string): Promise<Study | null> {
    const row = await request((await this.store('readonly')).get(id) as IDBRequest<Row | undefined>)
    return row ? parseStudy(row.json) : null
  }

  async history(id: string): Promise<Revision[]> {
    const store = (await this.db).transaction(HISTORY).objectStore(HISTORY)
    const rows = await request(store.index('studyId').getAll(id) as IDBRequest<Revision[]>)
    return rows.reverse()
  }

  async save(study: Study, point?: Revision | 'import'): Promise<void> {
    const row: Row = {
      id: study.id,
      name: workingName(study),
      updatedAt: study.updatedAt,
      runs: study.runs.length,
      json: serializeStudy(study),
    }
    // The replacement and its recovery point commit together or roll back together.
    const tx = (await this.db).transaction(point ? [STORE, HISTORY] : STORE, 'readwrite')
    const store = tx.objectStore(STORE)
    const append = (revision: Revision) => {
      const history = tx.objectStore(HISTORY)
      history.add({ ...revision, studyId: study.id })
      const keys = history.index('studyId').getAllKeys(study.id)
      keys.onsuccess = () => {
        for (const key of keys.result.slice(0, -HISTORY_LIMIT)) history.delete(key)
      }
    }
    if (point === 'import') {
      const old = store.get(study.id) as IDBRequest<Row | undefined>
      old.onsuccess = () => {
        const revision = importedPoint(old.result ? parseStudy(old.result.json) : null, study)
        if (revision) append(revision)
      }
    } else if (point) append(point)
    store.put(row)
    await committed(tx)
  }

  async remove(id: string): Promise<void> {
    const tx = (await this.db).transaction([STORE, HISTORY], 'readwrite')
    tx.objectStore(STORE).delete(id)
    const history = tx.objectStore(HISTORY)
    const keys = history.index('studyId').getAllKeys(id)
    keys.onsuccess = () => {
      for (const key of keys.result) history.delete(key)
    }
    await committed(tx)
  }
}

/** Used when IndexedDB is unavailable (private windows in some browsers); nothing survives a reload. */
export class MemoryStudyStore implements StudyStore {
  private rows = new Map<string, Study>()
  private revisions = new Map<string, Revision[]>()

  async list(): Promise<StudySummary[]> {
    return [...this.rows.values()]
      .map((study) => ({ id: study.id, name: workingName(study), updatedAt: study.updatedAt, runs: study.runs.length }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  async load(id: string): Promise<Study | null> {
    return this.rows.get(id) ?? null
  }

  async history(id: string): Promise<Revision[]> {
    return structuredClone(this.revisions.get(id) ?? [])
  }

  async save(study: Study, point?: Revision | 'import'): Promise<void> {
    const revision = point === 'import' ? importedPoint(this.rows.get(study.id) ?? null, study) : point
    if (revision) {
      const history = this.revisions.get(study.id) ?? []
      this.revisions.set(study.id, [revision, ...history].slice(0, HISTORY_LIMIT))
    }
    this.rows.set(study.id, structuredClone(study))
  }

  async remove(id: string): Promise<void> {
    this.rows.delete(id)
    this.revisions.delete(id)
  }
}

export function openStudyStore(): { store: StudyStore; persistent: boolean } {
  try {
    if (typeof indexedDB !== 'undefined') return { store: new IndexedDbStudyStore(), persistent: true }
  } catch {
    // Fall through to the in-memory store.
  }
  return { store: new MemoryStudyStore(), persistent: false }
}
