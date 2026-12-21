import { useCallback, useEffect, useRef, useState } from 'react'
import { downloadBlob } from '../export/download'
import { defaultSavedMaterials } from './defaultMaterials'
import {
  cloneMachineProfile,
  cloneMaterial,
  createSavedMachine,
  createSavedMaterial,
  mergeLibraryPack,
  parseLibraryPack,
  serializeLibraryPack,
  type LibraryMergeSummary,
  type SavedMachine,
  type SavedMaterial,
} from './library'
import type { MachineProfile, Material } from './schema'
import type { LibraryStore } from './storage'

export function useLibrary(store: LibraryStore, persistent: boolean) {
  const [machines, setMachines] = useState<SavedMachine[]>([])
  const [materials, setMaterials] = useState<SavedMaterial[]>([])
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mounted = useRef(true)
  const version = useRef(0)

  const refresh = useCallback(async () => {
    const myVersion = ++version.current
    try {
      const [m, mat] = await Promise.all([store.listMachines(), store.listMaterials()])
      if (!mounted.current || myVersion !== version.current) return
      setMachines(m)
      setMaterials(mat)
      setLoaded(true)
    } catch (e) {
      if (mounted.current && myVersion === version.current) {
        setError(String(e instanceof Error ? e.message : e))
        setLoaded(true)
      }
    }
  }, [store])

  useEffect(() => {
    mounted.current = true
    let cancelled = false
    const myVersion = ++version.current
    Promise.all([store.listMachines(), store.listMaterials(), store.hasSeededMaterials()])
      .then(async ([m, mat, seeded]) => {
        const finalMaterials = seeded ? mat : await store.seedMaterials(defaultSavedMaterials(), false)
        if (cancelled || !mounted.current || myVersion !== version.current) return
        setMachines(m)
        setMaterials(finalMaterials)
        setLoaded(true)
      })
      .catch((e) => {
        if (cancelled || !mounted.current || myVersion !== version.current) return
        setError(String(e instanceof Error ? e.message : e))
        setLoaded(true)
      })
    return () => {
      cancelled = true
      mounted.current = false
    }
  }, [store])

  const saveMachine = useCallback(
    async (profile: MachineProfile, existingId?: string): Promise<SavedMachine> => {
      const entry: SavedMachine = existingId
        ? { id: existingId, updatedAt: new Date().toISOString(), profile: cloneMachineProfile(profile) }
        : createSavedMachine(profile)
      await store.saveMachine(entry)
      await refresh()
      return entry
    },
    [store, refresh],
  )

  const saveMaterial = useCallback(
    async (material: Material, existingId?: string): Promise<SavedMaterial> => {
      const entry: SavedMaterial = existingId
        ? { id: existingId, updatedAt: new Date().toISOString(), material: cloneMaterial(material) }
        : createSavedMaterial(material)
      await store.saveMaterial(entry)
      await refresh()
      return entry
    },
    [store, refresh],
  )

  const duplicateMachine = useCallback(
    async (entry: SavedMachine): Promise<SavedMachine> => {
      const copy = createSavedMachine({ ...entry.profile, name: `${entry.profile.name.trim() || 'Press'} (copy)` })
      await store.saveMachine(copy)
      await refresh()
      return copy
    },
    [store, refresh],
  )

  const duplicateMaterial = useCallback(
    async (entry: SavedMaterial): Promise<SavedMaterial> => {
      const copy = createSavedMaterial({ ...entry.material, name: `${entry.material.name.trim() || 'Material'} (copy)` })
      await store.saveMaterial(copy)
      await refresh()
      return copy
    },
    [store, refresh],
  )

  const removeMachine = useCallback(
    async (id: string) => {
      await store.removeMachine(id)
      await refresh()
    },
    [store, refresh],
  )

  const removeMaterial = useCallback(
    async (id: string) => {
      await store.removeMaterial(id)
      await refresh()
    },
    [store, refresh],
  )

  const exportPack = useCallback(() => {
    downloadBlob(serializeLibraryPack(machines, materials), 'application/json', 'molding-doe-library.json')
  }, [machines, materials])

  const importPack = useCallback(
    async (file: File): Promise<LibraryMergeSummary | null> => {
      try {
        const incoming = parseLibraryPack(await file.text())
        const [curMachines, curMaterials] = await Promise.all([store.listMachines(), store.listMaterials()])
        const merged = mergeLibraryPack({ machines: curMachines, materials: curMaterials }, incoming)
        await store.replaceAll(merged.machines, merged.materials)
        version.current++
        if (mounted.current) {
          setMachines(merged.machines)
          setMaterials(merged.materials)
          setError(null)
        }
        return merged.summary
      } catch (e) {
        if (mounted.current) setError(`${file.name}: ${e instanceof Error ? e.message : String(e)}`)
        return null
      }
    },
    [store],
  )

  const restoreDefaultMaterials = useCallback(
    async (
      confirmOverwrite: (counts: { missing: number; modified: number }) => Promise<boolean>,
    ): Promise<{ restored: number; reset: number } | null> => {
      const defaults = defaultSavedMaterials()
      const current = await store.listMaterials()
      const byId = new Map(current.map((m) => [m.id, m]))
      let missing = 0
      let modified = 0
      for (const def of defaults) {
        const prev = byId.get(def.id)
        if (!prev) missing++
        else if (JSON.stringify(prev.material) !== JSON.stringify(def.material)) modified++
      }
      if (missing === 0 && modified === 0) return { restored: 0, reset: 0 }
      if (modified > 0) {
        const ok = await confirmOverwrite({ missing, modified })
        if (!ok) return null
      }
      const next = await store.seedMaterials(defaults, modified > 0)
      version.current++
      if (mounted.current) {
        setMaterials(next)
        setError(null)
      }
      return { restored: missing, reset: modified }
    },
    [store],
  )

  return {
    machines,
    materials,
    loaded,
    persistent,
    error,
    dismissError: () => setError(null),
    refresh,
    saveMachine,
    saveMaterial,
    duplicateMachine,
    duplicateMaterial,
    removeMachine,
    removeMaterial,
    restoreDefaultMaterials,
    exportPack,
    importPack,
  }
}

export type LibraryState = ReturnType<typeof useLibrary>
