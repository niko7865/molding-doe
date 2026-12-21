import { z } from 'zod'
import { machineProfileSchema, materialSchema, newId, plasticPressureFactor, type MachineProfile, type Material, type Study } from './schema'
import { toDisplay, unitLabel } from './units'

export const LIBRARY_VERSION = 1

export const savedMachineSchema = z.object({
  id: z.string().min(1),
  updatedAt: z.string().min(1),
  profile: machineProfileSchema,
})

export const savedMaterialSchema = z.object({
  id: z.string().min(1),
  updatedAt: z.string().min(1),
  material: materialSchema,
})

export const libraryPackSchema = z.object({
  kind: z.literal('molding-doe-library'),
  version: z.literal(LIBRARY_VERSION),
  exportedAt: z.string(),
  machines: z.array(savedMachineSchema),
  materials: z.array(savedMaterialSchema),
})

export type SavedMachine = z.infer<typeof savedMachineSchema>
export type SavedMaterial = z.infer<typeof savedMaterialSchema>
export type LibraryPack = z.infer<typeof libraryPackSchema>

/** Deep copy of a press profile so study edits and library edits never share references. */
export function cloneMachineProfile(profile: MachineProfile): MachineProfile {
  return structuredClone(profile)
}

/** Deep copy of a material record so study edits and library edits never share references. */
export function cloneMaterial(material: Material): Material {
  return structuredClone(material)
}

export function createSavedMachine(profile: MachineProfile, now = new Date()): SavedMachine {
  return { id: newId(), updatedAt: now.toISOString(), profile: cloneMachineProfile(profile) }
}

export function createSavedMaterial(material: Material, now = new Date()): SavedMaterial {
  return { id: newId(), updatedAt: now.toISOString(), material: cloneMaterial(material) }
}

/** Case-insensitive trimmed name key for duplicate detection. */
export function normalizedName(name: string): string {
  return name.trim().toLowerCase()
}

export function hasMachineData(machine: MachineProfile | null | undefined): boolean {
  if (!machine) return false
  if (machine.name.trim()) return true
  return (
    machine.pressureDisplay === 'hydraulic' ||
    machine.intensificationRatio !== undefined ||
    machine.maxInjectionPressure !== undefined ||
    machine.maxInjectionSpeed !== undefined ||
    machine.maxShotVolume !== undefined ||
    machine.clampForce !== undefined ||
    machine.maxScrewRpm !== undefined ||
    machine.screwDiameter !== undefined
  )
}

export function hasMaterialData(material: Material | null | undefined): boolean {
  if (!material) return false
  if (material.name.trim() || material.supplier?.trim() || material.notes?.trim()) return true
  return (
    material.melt !== undefined ||
    material.mold !== undefined ||
    material.dryTemp !== undefined ||
    material.dryTime !== undefined ||
    material.maxMoisture !== undefined ||
    material.maxResidence !== undefined ||
    material.meltFlow !== undefined ||
    material.shrinkage !== undefined ||
    material.maxRegrind !== undefined ||
    material.maxSurfaceSpeed !== undefined
  )
}

/** How a press's pressure readout is described in warnings. */
export function pressureReadoutText(machine: MachineProfile | null | undefined): string {
  if (!machine || machine.pressureDisplay !== 'hydraulic') return 'plastic pressure'
  return machine.intensificationRatio !== undefined
    ? `hydraulic pressure at ${machine.intensificationRatio}:1`
    : 'hydraulic pressure with no intensification ratio'
}

/**
 * True when switching presses changes how pressures already entered in a study are read:
 * a different readout or a different intensification ratio. A study with no press reads as plastic.
 */
export function pressureSetupChanged(prev: MachineProfile | null | undefined, next: MachineProfile | null | undefined): boolean {
  return (
    (prev?.pressureDisplay ?? 'plastic') !== (next?.pressureDisplay ?? 'plastic') ||
    plasticPressureFactor(prev) !== plasticPressureFactor(next)
  )
}

/** True when the study holds entered pressure data whose values depend on the press readout setup. */
export function hasRecordedData(study: Study): boolean {
  if (study.runs.length > 0) return true
  if (study.factors.some((f) => f.quantity === 'pressure')) return true
  const g = study.guide
  if (!g) return false
  const hasSettings = Object.values(g).some(
    (entry) =>
      entry !== undefined &&
      ((entry.settings && Object.keys(entry.settings).length > 0) ||
        (entry.customSettings?.some((cs) => cs.quantity === 'pressure' && cs.value !== undefined) ?? false)),
  )
  if (hasSettings) return true
  if (g.viscosity?.rows.some((r) => r.pressure !== null)) return true
  if (g.pressureDrop?.rows.some((r) => r.pressure !== null)) return true
  if (g.window?.rows.some((r) => r.hold !== null)) return true
  if (g.screwRecovery?.rows.some((r) => r.backPressure !== null)) return true
  const ph = g.gateSeal?.packHold
  if (ph && ((ph.packPressure !== null && ph.packPressure !== undefined) || ph.pressureRows.some((r) => r.pressure !== null))) {
    return true
  }
  return false
}

export function serializeLibraryPack(machines: SavedMachine[], materials: SavedMaterial[], now = new Date()): string {
  const pack: LibraryPack = {
    kind: 'molding-doe-library',
    version: LIBRARY_VERSION,
    exportedAt: now.toISOString(),
    machines,
    materials,
  }
  return JSON.stringify(pack, null, 2)
}

export function parseLibraryPack(text: string): LibraryPack {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('This file is not valid JSON.')
  }
  const obj = raw as { kind?: unknown; version?: unknown } | null
  if (!obj || typeof obj !== 'object' || obj.kind !== 'molding-doe-library') {
    throw new Error('This file is not a molding-doe press and material library.')
  }
  if (obj.version !== LIBRARY_VERSION) {
    throw new Error(`Unsupported library version (${String(obj.version)}). Expected version ${LIBRARY_VERSION}.`)
  }
  const parsed = libraryPackSchema.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const path = issue?.path.length ? ` at ${issue.path.join('.')}` : ''
    throw new Error(`Invalid library file${path}: ${issue?.message ?? 'unknown schema error'}`)
  }
  return parsed.data
}

export interface LibraryMergeSummary {
  added: number
  updated: number
  unchanged: number
  nameMatches: number
}

function isNewer(candidateIso: string, currentIso: string): boolean {
  const a = Date.parse(candidateIso)
  const b = Date.parse(currentIso)
  if (Number.isFinite(a) && Number.isFinite(b)) return a > b
  return candidateIso > currentIso
}

function mergeById<T extends { id: string; updatedAt: string }>(
  existing: T[],
  incoming: T[],
  getName: (item: T) => string,
  cloneItem: (item: T) => T,
): { items: T[]; summary: LibraryMergeSummary } {
  const map = new Map<string, T>()
  const existingNames = new Set<string>()
  for (const item of existing) {
    map.set(item.id, cloneItem(item))
    const key = normalizedName(getName(item))
    if (key) existingNames.add(key)
  }
  let added = 0
  let updated = 0
  let unchanged = 0
  let nameMatches = 0

  for (const item of incoming) {
    const prev = map.get(item.id)
    if (!prev) {
      map.set(item.id, cloneItem(item))
      added++
      const key = normalizedName(getName(item))
      if (key && existingNames.has(key)) nameMatches++
      if (key) existingNames.add(key)
    } else if (isNewer(item.updatedAt, prev.updatedAt)) {
      map.set(item.id, cloneItem(item))
      updated++
    } else {
      unchanged++
    }
  }

  const items = [...map.values()].sort((a, b) =>
    getName(a).localeCompare(getName(b), undefined, { sensitivity: 'base', numeric: true }),
  )
  return { items, summary: { added, updated, unchanged, nameMatches } }
}

/**
 * Merges an imported library pack into the current library.
 * - Matching IDs: newest `updatedAt` wins.
 * - Different IDs with the same name: both entries are kept (counted in `nameMatches`).
 */
export function mergeLibraryPack(
  existing: { machines: SavedMachine[]; materials: SavedMaterial[] },
  incoming: Pick<LibraryPack, 'machines' | 'materials'>,
): { machines: SavedMachine[]; materials: SavedMaterial[]; summary: LibraryMergeSummary } {
  const machines = mergeById(
    existing.machines,
    incoming.machines,
    (m) => m.profile.name,
    (m) => ({ ...m, profile: cloneMachineProfile(m.profile) }),
  )
  const materials = mergeById(
    existing.materials,
    incoming.materials,
    (m) => m.material.name,
    (m) => ({ ...m, material: cloneMaterial(m.material) }),
  )
  return {
    machines: machines.items,
    materials: materials.items,
    summary: {
      added: machines.summary.added + materials.summary.added,
      updated: machines.summary.updated + materials.summary.updated,
      unchanged: machines.summary.unchanged + materials.summary.unchanged,
      nameMatches: machines.summary.nameMatches + materials.summary.nameMatches,
    },
  }
}

function fmtUnit(v: number, quantity: 'force' | 'volume' | 'pressure' | 'temperature' | 'length', units: Study['units']): string {
  const d = Number(toDisplay(v, quantity, units).toPrecision(4))
  const u = unitLabel(quantity, units)
  return u ? `${d} ${u}` : String(d)
}

function fmtTempRange(r: Material['melt'], units: Study['units']): string | null {
  if (!r) return null
  const u = unitLabel('temperature', units)
  const fmt = (v: number) => Number(toDisplay(v, 'temperature', units).toPrecision(4))
  if (r.low !== undefined && r.high !== undefined) return `${fmt(r.low)}–${fmt(r.high)} ${u}`
  if (r.low !== undefined) return `≥ ${fmt(r.low)} ${u}`
  if (r.high !== undefined) return `≤ ${fmt(r.high)} ${u}`
  return null
}

/** Compact one-line summary for a saved press profile. */
export function machineSubtitle(p: MachineProfile, units: Study['units']): string {
  const parts: string[] = []
  if (p.clampForce !== undefined) parts.push(fmtUnit(p.clampForce, 'force', units))
  if (p.maxShotVolume !== undefined) parts.push(`${fmtUnit(p.maxShotVolume, 'volume', units)} shot`)
  if (p.maxInjectionPressure !== undefined) parts.push(fmtUnit(p.maxInjectionPressure, 'pressure', units))
  if (p.pressureDisplay === 'hydraulic') {
    parts.push(p.intensificationRatio !== undefined ? `Hydraulic ${p.intensificationRatio}:1` : 'Hydraulic (no ratio)')
  } else if (p.pressureDisplay === 'plastic') {
    parts.push('Plastic readout')
  }
  if (p.screwDiameter !== undefined) parts.push(`Ø ${fmtUnit(p.screwDiameter, 'length', units)} screw`)
  return parts.length ? parts.join(' · ') : 'No limits entered'
}

/** Compact one-line summary for a saved resin datasheet. */
export function materialSubtitle(m: Material, units: Study['units']): string {
  const parts: string[] = []
  if (m.supplier?.trim()) parts.push(m.supplier.trim())
  const melt = fmtTempRange(m.melt, units)
  if (melt) parts.push(`Melt ${melt}`)
  const mold = fmtTempRange(m.mold, units)
  if (mold) parts.push(`Mold ${mold}`)
  if (m.dryTemp !== undefined) parts.push(`Dry ${fmtUnit(m.dryTemp, 'temperature', units)}`)
  if (m.maxResidence !== undefined) parts.push(`${m.maxResidence} min res.`)
  return parts.length ? parts.join(' · ') : 'No datasheet values entered'
}
