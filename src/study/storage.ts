import { parseStudy, serializeStudy } from './file'
import { HISTORY_LIMIT, snapshot, type Revision } from './history'
import {
  cloneMachineProfile,
  cloneMaterial,
  savedMachineSchema,
  savedMaterialSchema,
  type SavedMachine,
  type SavedMaterial,
} from './library'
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

export interface LibraryStore {
  listMachines(): Promise<SavedMachine[]>
  listMaterials(): Promise<SavedMaterial[]>
  saveMachine(entry: SavedMachine): Promise<void>
  saveMaterial(entry: SavedMaterial): Promise<void>
  removeMachine(id: string): Promise<void>
  removeMaterial(id: string): Promise<void>
  replaceAll(machines: SavedMachine[], materials: SavedMaterial[]): Promise<void>
  hasSeededMaterials(): Promise<boolean>
  seedMaterials(entries: SavedMaterial[], overwrite?: boolean): Promise<SavedMaterial[]>
}

function workingName(study: Study) {
  return study.handoff ? `${study.name} · Press copy${study.handoff.technician ? ' · ' + study.handoff.technician : ''}` : study.name
}

const DB_NAME = 'molding-doe'
const DB_VERSION = 3
const STORE = 'studies'
const HISTORY = 'revisions'
const MACHINES = 'machines'
const MATERIALS = 'materials'
const META = 'meta'
const SEEDED_KEY = 'materialsSeeded'

function byName<T>(items: T[], getName: (x: T) => string): T[] {
  return items.sort((a, b) => getName(a).localeCompare(getName(b), undefined, { sensitivity: 'base', numeric: true }))
}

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

function openAppDb(factory: IDBFactory = indexedDB): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = factory.open(DB_NAME, DB_VERSION)
    open.onupgradeneeded = () => {
      const db = open.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' })
      if (!db.objectStoreNames.contains(HISTORY)) {
        const history = db.createObjectStore(HISTORY, { autoIncrement: true })
        history.createIndex('studyId', 'studyId')
      }
      if (!db.objectStoreNames.contains(MACHINES)) db.createObjectStore(MACHINES, { keyPath: 'id' })
      if (!db.objectStoreNames.contains(MATERIALS)) db.createObjectStore(MATERIALS, { keyPath: 'id' })
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'key' })
    }
    let blocked = false
    open.onblocked = () => {
      blocked = true
      reject(new Error('Close other tabs of this app and reload to update local storage.'))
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

export class IndexedDbStudyStore implements StudyStore {
  private db: Promise<IDBDatabase>

  constructor(factory: IDBFactory | Promise<IDBDatabase> = indexedDB) {
    this.db = factory instanceof Promise ? factory : openAppDb(factory)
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

export class IndexedDbLibraryStore implements LibraryStore {
  private db: Promise<IDBDatabase>

  constructor(factory: IDBFactory | Promise<IDBDatabase> = indexedDB) {
    this.db = factory instanceof Promise ? factory : openAppDb(factory)
  }

  async listMachines(): Promise<SavedMachine[]> {
    const rows = await request((await this.db).transaction(MACHINES, 'readonly').objectStore(MACHINES).getAll() as IDBRequest<unknown[]>)
    const out: SavedMachine[] = []
    for (const r of rows) {
      const parsed = savedMachineSchema.safeParse(r)
      if (parsed.success) out.push(parsed.data)
    }
    return byName(out, (m) => m.profile.name)
  }

  async listMaterials(): Promise<SavedMaterial[]> {
    const rows = await request((await this.db).transaction(MATERIALS, 'readonly').objectStore(MATERIALS).getAll() as IDBRequest<unknown[]>)
    const out: SavedMaterial[] = []
    for (const r of rows) {
      const parsed = savedMaterialSchema.safeParse(r)
      if (parsed.success) out.push(parsed.data)
    }
    return byName(out, (m) => m.material.name)
  }

  async saveMachine(entry: SavedMachine): Promise<void> {
    const tx = (await this.db).transaction(MACHINES, 'readwrite')
    tx.objectStore(MACHINES).put({ ...entry, profile: cloneMachineProfile(entry.profile) })
    await committed(tx)
  }

  async saveMaterial(entry: SavedMaterial): Promise<void> {
    const tx = (await this.db).transaction(MATERIALS, 'readwrite')
    tx.objectStore(MATERIALS).put({ ...entry, material: cloneMaterial(entry.material) })
    await committed(tx)
  }

  async removeMachine(id: string): Promise<void> {
    const tx = (await this.db).transaction(MACHINES, 'readwrite')
    tx.objectStore(MACHINES).delete(id)
    await committed(tx)
  }

  async removeMaterial(id: string): Promise<void> {
    const tx = (await this.db).transaction(MATERIALS, 'readwrite')
    tx.objectStore(MATERIALS).delete(id)
    await committed(tx)
  }

  async replaceAll(machines: SavedMachine[], materials: SavedMaterial[]): Promise<void> {
    const tx = (await this.db).transaction([MACHINES, MATERIALS], 'readwrite')
    const machineStore = tx.objectStore(MACHINES)
    const materialStore = tx.objectStore(MATERIALS)
    machineStore.clear()
    materialStore.clear()
    for (const m of machines) machineStore.put({ ...m, profile: cloneMachineProfile(m.profile) })
    for (const m of materials) materialStore.put({ ...m, material: cloneMaterial(m.material) })
    await committed(tx)
  }

  async hasSeededMaterials(): Promise<boolean> {
    const row = await request(
      (await this.db).transaction(META, 'readonly').objectStore(META).get(SEEDED_KEY) as IDBRequest<{ key: string; value: boolean } | undefined>,
    )
    return Boolean(row?.value)
  }

  async seedMaterials(entries: SavedMaterial[], overwrite = false): Promise<SavedMaterial[]> {
    const tx = (await this.db).transaction([MATERIALS, META], 'readwrite')
    const materialStore = tx.objectStore(MATERIALS)
    const metaStore = tx.objectStore(META)
    const existingReq = materialStore.getAll() as IDBRequest<unknown[]>
    existingReq.onsuccess = () => {
      const existingIds = new Set<string>()
      for (const r of existingReq.result) {
        const parsed = savedMaterialSchema.safeParse(r)
        if (parsed.success) existingIds.add(parsed.data.id)
      }
      for (const entry of entries) {
        if (overwrite || !existingIds.has(entry.id)) {
          materialStore.put({ ...entry, material: cloneMaterial(entry.material) })
        }
      }
      metaStore.put({ key: SEEDED_KEY, value: true })
    }
    await committed(tx)
    return this.listMaterials()
  }
}

export class MemoryLibraryStore implements LibraryStore {
  private machines = new Map<string, SavedMachine>()
  private materials = new Map<string, SavedMaterial>()
  private seededMaterials = false

  async listMachines(): Promise<SavedMachine[]> {
    return byName(
      [...this.machines.values()].map((m) => ({ ...m, profile: cloneMachineProfile(m.profile) })),
      (m) => m.profile.name,
    )
  }

  async listMaterials(): Promise<SavedMaterial[]> {
    return byName(
      [...this.materials.values()].map((m) => ({ ...m, material: cloneMaterial(m.material) })),
      (m) => m.material.name,
    )
  }

  async saveMachine(entry: SavedMachine): Promise<void> {
    this.machines.set(entry.id, { ...entry, profile: cloneMachineProfile(entry.profile) })
  }

  async saveMaterial(entry: SavedMaterial): Promise<void> {
    this.materials.set(entry.id, { ...entry, material: cloneMaterial(entry.material) })
  }

  async removeMachine(id: string): Promise<void> {
    this.machines.delete(id)
  }

  async removeMaterial(id: string): Promise<void> {
    this.materials.delete(id)
  }

  async replaceAll(machines: SavedMachine[], materials: SavedMaterial[]): Promise<void> {
    this.machines = new Map(machines.map((m) => [m.id, { ...m, profile: cloneMachineProfile(m.profile) }]))
    this.materials = new Map(materials.map((m) => [m.id, { ...m, material: cloneMaterial(m.material) }]))
  }

  async hasSeededMaterials(): Promise<boolean> {
    return this.seededMaterials
  }

  async seedMaterials(entries: SavedMaterial[], overwrite = false): Promise<SavedMaterial[]> {
    for (const entry of entries) {
      if (overwrite || !this.materials.has(entry.id)) {
        this.materials.set(entry.id, { ...entry, material: cloneMaterial(entry.material) })
      }
    }
    this.seededMaterials = true
    return this.listMaterials()
  }
}

export function openAppStores(): { studyStore: StudyStore; libraryStore: LibraryStore; persistent: boolean } {
  try {
    if (typeof indexedDB !== 'undefined') {
      const db = openAppDb(indexedDB)
      return { studyStore: new IndexedDbStudyStore(db), libraryStore: new IndexedDbLibraryStore(db), persistent: true }
    }
  } catch {
    // Fall through to the in-memory stores.
  }
  return { studyStore: new MemoryStudyStore(), libraryStore: new MemoryLibraryStore(), persistent: false }
}

export function openStudyStore(): { store: StudyStore; persistent: boolean } {
  const { studyStore, persistent } = openAppStores()
  return { store: studyStore, persistent }
}
