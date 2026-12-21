import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import { DEFAULT_MATERIAL_SPECS, defaultSavedMaterials } from './defaultMaterials'
import { snapshot } from './history'
import {
  cloneMachineProfile,
  cloneMaterial,
  createSavedMachine,
  createSavedMaterial,
  hasMachineData,
  hasMaterialData,
  hasRecordedData,
  machineSubtitle,
  materialSubtitle,
  mergeLibraryPack,
  parseLibraryPack,
  pressureReadoutText,
  pressureSetupChanged,
  savedMaterialSchema,
  serializeLibraryPack,
} from './library'
import {
  IndexedDbLibraryStore,
  IndexedDbStudyStore,
  MemoryLibraryStore,
  type LibraryStore,
} from './storage'
import { createStudy, type Study } from './schema'
import { makeTestStudy } from './testStudy'

const stores: [string, () => LibraryStore][] = [
  ['IndexedDB', () => new IndexedDbLibraryStore(new IDBFactory())],
  ['memory', () => new MemoryLibraryStore()],
]

describe.each(stores)('%s library store', (_, make) => {
  it('saves, sorts by name, updates, removes, and replaces all entries', async () => {
    const store = make()
    const m2 = createSavedMachine({ name: 'Press 10', clampForce: 1000 })
    const m1 = createSavedMachine({ name: 'Press 2', clampForce: 2000, pressureDisplay: 'hydraulic', intensificationRatio: 10 })
    const matB = createSavedMaterial({ name: 'PC/ABS', supplier: 'Covestro', melt: { low: 240, high: 270 } })
    const matA = createSavedMaterial({ name: 'ABS', melt: { low: 220, high: 250 } })

    await store.saveMachine(m2)
    await store.saveMachine(m1)
    await store.saveMaterial(matB)
    await store.saveMaterial(matA)

    expect((await store.listMachines()).map((m) => m.profile.name)).toEqual(['Press 2', 'Press 10'])
    expect((await store.listMaterials()).map((m) => m.material.name)).toEqual(['ABS', 'PC/ABS'])

    await store.saveMachine({ ...m1, profile: { ...m1.profile, maxScrewRpm: 150 } })
    expect((await store.listMachines())[0].profile.maxScrewRpm).toBe(150)

    await store.removeMachine(m2.id)
    expect((await store.listMachines()).map((m) => m.id)).toEqual([m1.id])

    await store.replaceAll([m2], [matB])
    expect((await store.listMachines()).map((m) => m.id)).toEqual([m2.id])
    expect((await store.listMaterials()).map((m) => m.id)).toEqual([matB.id])
  })

  it('seeds default materials once without overwriting user edits unless overwrite is true', async () => {
    const store = make()
    expect(await store.hasSeededMaterials()).toBe(false)
    const defaults = defaultSavedMaterials()
    const seeded = await store.seedMaterials(defaults, false)
    expect(seeded).toHaveLength(26)
    expect(await store.hasSeededMaterials()).toBe(true)

    const abs = seeded.find((m) => m.id === 'im-dfm-abs')!
    await store.saveMaterial({ ...abs, material: { ...abs.material, supplier: 'Custom Supplier' } })
    const custom = createSavedMaterial({ name: 'Custom Blend' })
    await store.saveMaterial(custom)

    const nonOverwrite = await store.seedMaterials(defaults, false)
    expect(nonOverwrite.find((m) => m.id === 'im-dfm-abs')?.material.supplier).toBe('Custom Supplier')
    expect(nonOverwrite.some((m) => m.id === custom.id)).toBe(true)

    const overwritten = await store.seedMaterials(defaults, true)
    expect(overwritten.find((m) => m.id === 'im-dfm-abs')?.material.supplier).toBeUndefined()
    expect(overwritten.some((m) => m.id === custom.id)).toBe(true)
  })
})

describe('IM_DFM default material presets', () => {
  it('defines 26 valid, unique generic resin profiles with coherent ranges', () => {
    const defaults = defaultSavedMaterials()
    expect(defaults).toHaveLength(26)
    expect(new Set(defaults.map((d) => d.id)).size).toBe(26)
    expect(DEFAULT_MATERIAL_SPECS.map((d) => d.material.name)).toContain('ABS')
    expect(DEFAULT_MATERIAL_SPECS.map((d) => d.material.name)).toContain('PEEK')
    expect(DEFAULT_MATERIAL_SPECS.map((d) => d.material.name)).toContain('LCP 30% carbon fiber')
    for (const entry of defaults) {
      expect(savedMaterialSchema.safeParse(entry).success).toBe(true)
      const m = entry.material
      expect(m.melt!.low!).toBeLessThan(m.melt!.high!)
      expect(m.mold!.low!).toBeLessThan(m.mold!.high!)
      expect(m.mold!.high!).toBeLessThan(m.melt!.low!)
      expect(m.shrinkage!.low!).toBeLessThan(m.shrinkage!.high!)
      expect(m.dryTime!.low!).toBeLessThan(m.dryTime!.high!)
      expect(m.dryTemp!).toBeGreaterThan(0)
      expect(m.maxMoisture!).toBeGreaterThan(0)
      expect(m.maxResidence!).toBeGreaterThan(0)
      expect(m.meltFlow!).toBeGreaterThan(0)
      expect(m.maxRegrind!).toBeGreaterThan(0)
      expect(m.maxSurfaceSpeed!).toBeGreaterThan(0)
      expect(m.notes).toBeTruthy()
    }
  })
})

describe('IndexedDB v2 to v3 migration', () => {
  it('preserves existing studies and revisions while adding machine and material stores', async () => {
    const factory = new IDBFactory()
    const study = makeTestStudy()
    const rev = snapshot(study, 'Initial')

    await new Promise<void>((resolve, reject) => {
      const open = factory.open('molding-doe', 2)
      open.onupgradeneeded = () => {
        const db = open.result
        db.createObjectStore('studies', { keyPath: 'id' })
        const history = db.createObjectStore('revisions', { autoIncrement: true })
        history.createIndex('studyId', 'studyId')
      }
      open.onsuccess = () => {
        const db = open.result
        const tx = db.transaction(['studies', 'revisions'], 'readwrite')
        tx.objectStore('studies').put({
          id: study.id,
          name: study.name,
          updatedAt: study.updatedAt,
          runs: study.runs.length,
          json: JSON.stringify(study),
        })
        tx.objectStore('revisions').add({ ...rev, studyId: study.id })
        tx.oncomplete = () => {
          db.close()
          resolve()
        }
        tx.onerror = () => reject(tx.error)
      }
      open.onerror = () => reject(open.error)
    })

    const studyStore = new IndexedDbStudyStore(factory)
    const libraryStore = new IndexedDbLibraryStore(factory)

    expect(await studyStore.load(study.id)).toEqual(study)
    expect(await studyStore.history(study.id)).toHaveLength(1)
    expect(await libraryStore.listMachines()).toEqual([])
    expect(await libraryStore.listMaterials()).toEqual([])

    const press = createSavedMachine({ name: 'Engel 200', clampForce: 1779 })
    await libraryStore.saveMachine(press)
    expect((await libraryStore.listMachines()).map((m) => m.profile.name)).toEqual(['Engel 200'])
  })
})

describe('library pack serialization and merging', () => {
  it('round-trips valid packs and rejects invalid ones', () => {
    const machine = createSavedMachine({ name: 'Press 7', clampForce: 1779, maxShotVolume: 180 })
    const material = createSavedMaterial({ name: 'PP', melt: { low: 200, high: 240 } })
    const json = serializeLibraryPack([machine], [material])
    const parsed = parseLibraryPack(json)
    expect(parsed.machines).toEqual([machine])
    expect(parsed.materials).toEqual([material])

    expect(() => parseLibraryPack('not json')).toThrow(/not valid JSON/i)
    expect(() => parseLibraryPack(JSON.stringify({ kind: 'other', version: 1 }))).toThrow(/not a molding-doe/i)
    expect(() => parseLibraryPack(JSON.stringify({ kind: 'molding-doe-library', version: 99, exportedAt: '', machines: [], materials: [] }))).toThrow(/Unsupported library version/i)
  })

  it('merges by ID with newest updatedAt winning and keeps both on name collisions with different IDs', () => {
    const olderLocal = { id: 'm1', updatedAt: '2026-01-01T00:00:00.000Z', profile: { name: 'Press 1', clampForce: 1000 } }
    const newerLocal = { id: 'm2', updatedAt: '2026-03-01T00:00:00.000Z', profile: { name: 'Press 2', clampForce: 2000 } }
    const sameLocal = { id: 'm3', updatedAt: '2026-02-01T00:00:00.000Z', profile: { name: 'Press 3', clampForce: 3000 } }

    const incomingNewer = { id: 'm1', updatedAt: '2026-02-01T00:00:00.000Z', profile: { name: 'Press 1', clampForce: 1200 } }
    const incomingOlder = { id: 'm2', updatedAt: '2026-01-15T00:00:00.000Z', profile: { name: 'Press 2 old', clampForce: 1500 } }
    const incomingSame = { id: 'm3', updatedAt: '2026-02-01T00:00:00.000Z', profile: { name: 'Press 3', clampForce: 3000 } }
    const incomingNewCollision = { id: 'm4', updatedAt: '2026-02-10T00:00:00.000Z', profile: { name: 'press 1', clampForce: 1500 } }

    const res = mergeLibraryPack(
      { machines: [olderLocal, newerLocal, sameLocal], materials: [] },
      { machines: [incomingNewer, incomingOlder, incomingSame, incomingNewCollision], materials: [] },
    )

    expect(res.summary).toEqual({ added: 1, updated: 1, unchanged: 2, nameMatches: 1 })
    expect(res.machines.find((m) => m.id === 'm1')?.profile.clampForce).toBe(1200)
    expect(res.machines.find((m) => m.id === 'm2')?.profile.clampForce).toBe(2000)
    expect(res.machines.find((m) => m.id === 'm4')?.profile.clampForce).toBe(1500)
    expect(res.machines).toHaveLength(4)
  })

  it('deep-clones profiles and materials and formats subtitles', () => {
    const p = { name: 'Engel', pressureDisplay: 'hydraulic' as const, intensificationRatio: 10, maxShotVolume: 180 }
    const pCopy = cloneMachineProfile(p)
    pCopy.name = 'Changed'
    expect(p.name).toBe('Engel')

    const mat = { name: 'ABS', supplier: 'INEOS', melt: { low: 220, high: 250 } }
    const matCopy = cloneMaterial(mat)
    matCopy.melt!.low = 999
    expect(mat.melt.low).toBe(220)

    expect(hasMachineData({ name: '' })).toBe(false)
    expect(hasMachineData({ name: 'P1' })).toBe(true)
    expect(hasMaterialData({ name: '' })).toBe(false)
    expect(hasMaterialData({ name: '', melt: { low: 200 } })).toBe(true)

    expect(machineSubtitle(p, 'metric')).toContain('Hydraulic 10:1')
    expect(materialSubtitle(mat, 'metric')).toContain('INEOS')
  })
})

describe('default material display', () => {
  it('shows the °F values the defaults were written in, without rounding drift', () => {
    const abs = defaultSavedMaterials().find((m) => m.id === 'im-dfm-abs')!
    expect(materialSubtitle(abs.material, 'metric')).toBe('Melt 425–485 °F · Mold 120–175 °F · Dry 180 °F · 10 min res.')
  })
})

describe('press pressure setup changes', () => {
  const plastic = { name: 'A', pressureDisplay: 'plastic' as const }
  const hyd10 = { name: 'B', pressureDisplay: 'hydraulic' as const, intensificationRatio: 10 }
  const hyd12 = { name: 'C', pressureDisplay: 'hydraulic' as const, intensificationRatio: 12 }

  it('flags a different readout or ratio, and treats no press as plastic', () => {
    expect(pressureSetupChanged(plastic, { name: 'D' })).toBe(false)
    expect(pressureSetupChanged(null, plastic)).toBe(false)
    expect(pressureSetupChanged(null, hyd10)).toBe(true)
    expect(pressureSetupChanged(plastic, hyd10)).toBe(true)
    expect(pressureSetupChanged(hyd10, hyd12)).toBe(true)
    expect(pressureSetupChanged(hyd10, { ...hyd10, name: 'E' })).toBe(false)
  })

  it('describes the readout', () => {
    expect(pressureReadoutText(null)).toBe('plastic pressure')
    expect(pressureReadoutText(hyd10)).toBe('hydraulic pressure at 10:1')
    expect(pressureReadoutText({ name: 'F', pressureDisplay: 'hydraulic' })).toBe('hydraulic pressure with no intensification ratio')
  })

  it('only counts studies that hold entered pressure data', () => {
    const study = createStudy('S')
    expect(hasRecordedData(study)).toBe(false)
    expect(hasRecordedData({ ...study, guide: { viscosity: { rows: [] } } as Study['guide'] })).toBe(false)
    expect(hasRecordedData({ ...study, qualification: { checklist: [] } })).toBe(false)
    expect(
      hasRecordedData({
        ...study,
        guide: { viscosity: { rows: [{ speed: 50, fillTime: 1, pressure: 500 }] } } as Study['guide'],
      }),
    ).toBe(true)
    expect(
      hasRecordedData({
        ...study,
        guide: { window: { temperature: 'melt', rows: [{ temp: 230, hold: 400, outcome: 'good' }] } } as Study['guide'],
      }),
    ).toBe(true)
    expect(
      hasRecordedData({
        ...study,
        factors: [{ id: 'f1', name: 'Hold pressure', quantity: 'pressure', low: 300, high: 600, hardToChange: false }],
      }),
    ).toBe(true)
  })
})
