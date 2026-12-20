import {
  boxBehnkenDesign,
  buildDesign,
  centralCompositeDesign,
  fractionalFactorialDesign,
  fractionOptions,
  fromCoded,
  fullFactorialDesign,
  newSeed,
  plackettBurmanDesign,
  plackettBurmanRuns,
  romanResolution,
  toCoded,
  type BaseDesign,
  type BuiltDesign,
} from '../stats'
import { checkMachineLimits, type LimitViolation } from './presets'
import { newId, type DesignSpec, type Run, type Study } from './schema'
import { effectiveShotsPerRun, meansFromShotGrid, responseUsesShots } from './shots'

export type DesignDraft = Omit<DesignSpec, 'factorIds' | 'createdAt'>

export interface DesignChoice {
  key: string
  label: string
  /** Base runs before center points and replicates. */
  runs: number
  purpose: string
  draft: Pick<DesignDraft, 'type' | 'generators' | 'pbRuns' | 'alpha'>
}

/** Every design that fits k factors, roughly from screening to response surface. */
export function designChoices(k: number): DesignChoice[] {
  const out: DesignChoice[] = []
  if (k >= 2 && k <= 7) {
    out.push({ key: 'full', label: `Full factorial 2^${k}`, runs: 2 ** k, purpose: 'Every main effect and interaction, no aliasing.', draft: { type: 'full-factorial' } })
  }
  for (const f of fractionOptions(k)) {
    out.push({
      key: `frac-${f.p}`,
      label: `Fractional factorial 2^(${k}-${f.p}), resolution ${romanResolution(f.resolution)}`,
      runs: f.runs,
      purpose:
        f.resolution >= 5
          ? 'Main effects and two-factor interactions are clear of each other.'
          : f.resolution === 4
            ? 'Main effects are clear; two-factor interactions are aliased with each other.'
            : 'Screening only: main effects are aliased with two-factor interactions.',
      draft: { type: 'fractional-factorial', generators: f.generators },
    })
  }
  const pb = k >= 4 ? plackettBurmanRuns(k) : null
  if (pb) {
    out.push({ key: `pb-${pb}`, label: `Plackett–Burman, ${pb} runs`, runs: pb, purpose: 'Screening many factors for main effects only.', draft: { type: 'plackett-burman', pbRuns: pb } })
  }
  if (k >= 3 && k <= 7) {
    out.push({ key: 'bbd', label: 'Box–Behnken', runs: boxBehnkenDesign(k).points.length, purpose: 'Curvature and optimization; never runs all factors at their extremes at once.', draft: { type: 'box-behnken' } })
  }
  if (k >= 2 && k <= 6) {
    const n = centralCompositeDesign(k).points.length
    out.push({ key: 'ccd-r', label: 'Central composite, rotatable', runs: n, purpose: 'Curvature and optimization; axial runs go beyond the low/high levels.', draft: { type: 'central-composite', alpha: 'rotatable' } })
    out.push({ key: 'ccd-f', label: 'Central composite, face-centered', runs: n, purpose: 'Curvature and optimization while staying inside the low/high levels.', draft: { type: 'central-composite', alpha: 'face-centered' } })
  }
  return out
}

export function choiceKey(d: Pick<DesignDraft, 'type' | 'generators' | 'pbRuns' | 'alpha'>, k: number): string | undefined {
  return designChoices(k).find(
    (c) =>
      c.draft.type === d.type &&
      (c.draft.generators ?? []).join() === (d.generators ?? []).join() &&
      c.draft.pbRuns === d.pbRuns &&
      c.draft.alpha === d.alpha,
  )?.key
}

export function defaultDraft(k: number): DesignDraft {
  const choices = designChoices(k)
  // Full factorial up to 4 factors; otherwise the smallest fraction that keeps main effects clear.
  const pick =
    (k <= 4 && choices.find((c) => c.key === 'full')) ||
    choices.filter((c) => c.draft.type === 'fractional-factorial' && !c.label.endsWith('III')).sort((a, b) => a.runs - b.runs)[0] ||
    choices[0]
  return {
    ...(pick?.draft ?? { type: 'full-factorial' }),
    centerPoints: 3,
    replicates: 1,
    shotsPerRun: 3,
    shotsToCollect: 5,
    blocking: { kind: 'none' },
    randomize: true,
    seed: newSeed(),
  }
}

export function baseDesignFor(draft: DesignDraft, k: number): BaseDesign {
  switch (draft.type) {
    case 'full-factorial':
      return fullFactorialDesign(k)
    case 'fractional-factorial':
      return fractionalFactorialDesign(k, draft.generators ?? [])
    case 'plackett-burman':
      return plackettBurmanDesign(k, draft.pbRuns)
    case 'box-behnken':
      return boxBehnkenDesign(k)
    case 'central-composite':
      return centralCompositeDesign(k, draft.alpha ?? 'rotatable')
  }
}

export interface DesignPreview {
  built: BuiltDesign
  runs: Run[]
  /** Runs that ask for more than the press allows. */
  violations: { order: number; items: LimitViolation[] }[]
  /** Factors whose axial settings go beyond the entered low/high levels. */
  beyondRange: string[]
}

export function emptyResults(study: Study): Run['results'] {
  return Object.fromEntries(study.responses.map((r) => [r.id, new Array(r.perCavity ? study.cavities : 1).fill(null)]))
}

export function emptyShotValues(study: Study, shotsPerRun: number): Run['shotValues'] | undefined {
  if (shotsPerRun <= 1) return undefined
  const entries = study.responses
    .filter(responseUsesShots)
    .map((r) => {
      const cols = r.perCavity ? study.cavities : 1
      return [r.id, Array.from({ length: shotsPerRun }, () => new Array(cols).fill(null))]
    })
  return entries.length > 0 ? Object.fromEntries(entries) : undefined
}

/** The runs a draft would produce, with actual setpoints, checked against the press. */
export function previewDesign(study: Study, draft: DesignDraft, now = new Date()): DesignPreview {
  const factors = study.factors
  const k = factors.length
  if (k < 2) throw new Error('Add at least two factors')
  const built = buildDesign(baseDesignFor(draft, k), {
    centerPoints: draft.centerPoints,
    replicates: draft.replicates,
    blocking: draft.blocking,
    randomize: draft.randomize,
    seed: draft.seed,
    hardToChange: factors.flatMap((f, j) => (f.hardToChange ? [j] : [])),
  })
  const ts = now.toISOString()
  const shotsPerRun = draft.shotsPerRun ?? 1
  const runs: Run[] = built.runs.map((r) => {
    const shotValues = emptyShotValues(study, shotsPerRun)
    return {
      id: newId(),
      order: r.order,
      std: r.std,
      coded: r.coded,
      kind: r.kind,
      block: r.block,
      wholePlot: r.wholePlot,
      settings: Object.fromEntries(factors.map((f, j) => [f.id, fromCoded(r.coded[j], f.low, f.high)])),
      results: emptyResults(study),
      ...(shotValues ? { shotValues } : {}),
      status: 'pending',
      notes: '',
      updatedAt: ts,
    }
  })
  const violations = runs
    .map((r) => ({ order: r.order, items: checkMachineLimits(factors, r.settings, study.machine, study.projectedArea) }))
    .filter((v) => v.items.length > 0)
  const beyondRange = factors.filter((_, j) => built.runs.some((r) => Math.abs(r.coded[j]) > 1 + 1e-9)).map((f) => f.name)
  return { built, runs, violations, beyondRange }
}

/** Replaces the study's runs with a new design. Callers confirm first if existing runs have results. */
export function applyDesign(study: Study, draft: DesignDraft, preview: DesignPreview, now = new Date()): Study {
  return {
    ...study,
    design: { ...draft, factorIds: study.factors.map((f) => f.id), createdAt: now.toISOString() },
    runs: preview.runs,
  }
}

/** Default block number for a custom run: reuse an active custom block if present, else start a new block. */
export function defaultCustomBlock(study: Study): number {
  const existing = study.runs.find((r) => !r.archived && r.kind === 'custom')
  if (existing) return existing.block ?? 1
  return Math.max(0, ...study.runs.map((r) => r.block ?? 1)) + 1
}

/** Creates a custom (non-planned / pre-DOE) run at actual metric factor setpoints. */
export function createCustomRun(
  study: Study,
  settings: Record<string, number>,
  opts: { block?: number; wholePlot?: number; notes?: string } = {},
  now = new Date(),
): Run {
  if (!study.design) throw new Error('Create a DOE design before adding custom runs.')
  const factors = study.design.factorIds.map((id) => study.factors.find((f) => f.id === id)!)
  const coded = factors.map((f) => toCoded(settings[f.id], f.low, f.high))
  const order = Math.max(0, ...study.runs.map((r) => r.order)) + 1
  const block = opts.block ?? defaultCustomBlock(study)
  const hasHtc = factors.some((f) => f.hardToChange) || study.runs.some((r) => r.wholePlot !== undefined)
  const wholePlot = hasHtc ? (opts.wholePlot ?? Math.max(0, ...study.runs.map((r) => r.wholePlot ?? 0)) + 1) : undefined
  const shotValues = emptyShotValues(study, effectiveShotsPerRun(study))
  return {
    id: newId(),
    order,
    coded,
    kind: 'custom',
    block,
    wholePlot,
    settings: Object.fromEntries(factors.map((f) => [f.id, settings[f.id]])),
    results: emptyResults(study),
    ...(shotValues ? { shotValues } : {}),
    status: 'pending',
    notes: opts.notes ?? '',
    updatedAt: now.toISOString(),
  }
}

export function hasResults(study: Study): boolean {
  return study.runs.some((r) => r.status !== 'pending' || Object.values(r.results).some((v) => v.some((x) => x !== null)))
}

/** Whether factors were added, removed or reordered since the runs were generated. */
export function designIsStale(study: Study): boolean {
  if (!study.design) return false
  return study.factors.map((f) => f.id).join() !== study.design.factorIds.join()
}

/**
 * Keeps every run's result arrays in step with the responses and cavity count: adds arrays for
 * new responses, drops removed ones, and pads or trims per-cavity values. Existing values are kept.
 */
export function syncResults(study: Study): Study {
  const shotsPerRun = effectiveShotsPerRun(study)
  const runs = study.runs.map((r) => {
    const results: Run['results'] = {}
    const shotValues: NonNullable<Run['shotValues']> = {}
    let hasShots = false
    for (const resp of study.responses) {
      const size = resp.perCavity ? study.cavities : 1
      const old = r.results[resp.id] ?? []
      const existingGrid = responseUsesShots(resp) ? r.shotValues?.[resp.id] : undefined
      if (existingGrid) {
        const gridHasValues = existingGrid.some((row) => row.some((v) => v !== null))
        const oldHasValues = old.some((v) => v !== null)
        const syncedGrid = existingGrid.map((row, sIdx) =>
          Array.from({ length: size }, (_, i) => (!gridHasValues && oldHasValues && sIdx === 0 ? (old[i] ?? null) : (row[i] ?? null))),
        )
        shotValues[resp.id] = syncedGrid
        results[resp.id] = meansFromShotGrid(syncedGrid, size)
        hasShots = true
      } else if (responseUsesShots(resp) && shotsPerRun > 1) {
        const syncedGrid = Array.from({ length: shotsPerRun }, (_, sIdx) =>
          Array.from({ length: size }, (_, c) => (sIdx === 0 ? (old[c] ?? null) : null)),
        )
        shotValues[resp.id] = syncedGrid
        results[resp.id] = meansFromShotGrid(syncedGrid, size)
        hasShots = true
      } else {
        results[resp.id] = Array.from({ length: size }, (_, i) => old[i] ?? null)
      }
    }
    const { shotValues: _oldShots, ...rest } = r
    return hasShots ? { ...rest, results, shotValues } : { ...rest, results }
  })
  return { ...study, runs }
}

const TYPE_LABEL: Record<string, string> = {
  'full-factorial': 'Full factorial',
  'fractional-factorial': 'Fractional factorial',
  'plackett-burman': 'Plackett–Burman',
  'box-behnken': 'Box–Behnken',
  'central-composite': 'Central composite',
}

/** "Central composite, face-centered, 27 runs (3 center points)" */
export function describeDesign(study: Study): string {
  const d = study.design
  if (!d) return 'No design yet'
  const k = d.factorIds.length
  const label = designChoices(k).find((c) => c.key === choiceKey(d, k))?.label ?? TYPE_LABEL[d.type] ?? d.type
  const extras = [
    d.centerPoints && !d.stages ? `${d.centerPoints} center point${d.centerPoints === 1 ? '' : 's'}` : '',
    d.replicates > 1 ? `${d.replicates} replicates` : '',
    (d.shotsPerRun ?? 1) > 1 ? `${d.shotsPerRun} shots/run` : '',
    d.blocking.kind !== 'none' ? `${new Set(study.runs.map((r) => r.block ?? 1)).size} blocks` : '',
  ].filter(Boolean)
  const stages = d.stages && d.stages.length > 1 ? `, built in ${d.stages.length} stages` : ''
  const archived = study.runs.filter((r) => r.archived).length
  const runs = archived ? `${study.runs.length - archived} runs in the current region plus ${archived} earlier` : `${study.runs.length} runs`
  return `${label}, ${runs}${extras.length ? ` (${extras.join(', ')})` : ''}${stages}`
}
