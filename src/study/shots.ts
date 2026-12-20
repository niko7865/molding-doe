import { shotsInBarrel } from './presets'
import type { Response, Run, Study } from './schema'

/** Continuous and rating responses support multiple shots (repetitions) per run; pass/fail keeps its own `shots` count. */
export function responseUsesShots(resp: Response): boolean {
  return resp.kind !== 'passfail'
}

/** Count the blank measurement cells shown in run mode. */
export function missingValues(run: Run, study: Study): number {
  return study.responses.reduce((n, resp) => {
    const grid = responseUsesShots(resp) ? run.shotValues?.[resp.id] : undefined
    if (grid) return n + grid.reduce((acc, row) => acc + row.filter((v) => v === null).length, 0)
    return n + (run.results[resp.id] ?? []).filter((v) => v === null).length
  }, 0)
}

/** Configured measured shots per run for the design (defaults to 1 for older studies). */
export function effectiveShotsPerRun(study: Study): number {
  return study.design?.shotsPerRun ?? 1
}

/** Arithmetic mean per cavity column across non-null finite shots (null when a cavity has no values). */
export function meansFromShotGrid(grid: (number | null)[][], cavities: number): (number | null)[] {
  const out: (number | null)[] = []
  for (let c = 0; c < cavities; c++) {
    let sum = 0
    let count = 0
    for (const row of grid) {
      const v = row[c]
      if (typeof v === 'number' && Number.isFinite(v)) {
        sum += v
        count++
      }
    }
    out.push(count > 0 ? sum / count : null)
  }
  return out
}

/**
 * Single shared write helper for updating a run's shotValues grid: keeps `run.results[responseId]`
 * in sync as the per-cavity mean so the two never drift apart.
 */
export function setShotValues(run: Run, responseId: string, grid: (number | null)[][], cavities: number): Run {
  return {
    ...run,
    shotValues: { ...(run.shotValues ?? {}), [responseId]: grid },
    results: { ...run.results, [responseId]: meansFromShotGrid(grid, cavities) },
  }
}

/**
 * Shot-to-shot (within-run) standard deviation from a `[shot][cavity]` grid.
 * - Single-cavity / single-column: sample SD across shots.
 * - Multi-cavity: pooled within-cavity SD sqrt(sum((n_c - 1) * s_c^2) / sum(n_c - 1)) so
 *   cavity-to-cavity imbalance does not contaminate shot-to-shot repeatability.
 */
export function withinRunSd(grid: (number | null)[][] | undefined): number | null {
  if (!grid || grid.length < 2) return null
  const colCount = Math.max(0, ...grid.map((row) => row.length))
  if (colCount === 0) return null

  let ssTotal = 0
  let dfTotal = 0
  for (let c = 0; c < colCount; c++) {
    const vals: number[] = []
    for (const row of grid) {
      const v = row[c]
      if (typeof v === 'number' && Number.isFinite(v)) vals.push(v)
    }
    if (vals.length < 2) continue
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length
    let ss = 0
    for (const v of vals) ss += (v - mean) ** 2
    ssTotal += ss
    dfTotal += vals.length - 1
  }
  if (dfTotal <= 0) return null
  return Math.sqrt(ssTotal / dfTotal)
}

export interface DiscardGuidance {
  kind: 'first' | 'none' | 'pressure' | 'barrel' | 'temperature'
  /** Recommended shots to discard, or null when barrel shot count is unknown. */
  shots: number | null
  waitSetpoint: boolean
  label: string
}

/**
 * Discard count before collecting shots for `run` relative to `prev` (Kulkarni p258–259):
 * - First run or temperature change: wait for setpoint, then discard shots in the barrel.
 * - No change: 0 shots.
 * - Pressure only: 2 shots.
 * - Time, speed, distance, rotation, or custom factors: discard shots in the barrel.
 */
export function discardGuidance(study: Study, run: Run, prev: Run | null): DiscardGuidance {
  const rawBarrel = shotsInBarrel(study.shotVolume, study.machine?.maxShotVolume)
  const barrelCeil = rawBarrel !== undefined ? Math.ceil(rawBarrel) : null
  const barrelLabel = barrelCeil !== null ? `${barrelCeil} shot${barrelCeil === 1 ? '' : 's'} (barrel)` : 'barrel shots'

  if (!prev) {
    return {
      kind: 'first',
      shots: barrelCeil,
      waitSetpoint: true,
      label: `Wait setpoint + ${barrelLabel}`,
    }
  }

  const changed = study.factors.filter((f) => {
    const cur = run.settings[f.id]
    const before = prev.settings[f.id]
    if (cur === undefined || before === undefined) return false
    return Math.abs(cur - before) > 1e-9
  })

  if (changed.length === 0) {
    return { kind: 'none', shots: 0, waitSetpoint: false, label: 'No change (0 shots)' }
  }
  if (changed.some((f) => f.quantity === 'temperature')) {
    return {
      kind: 'temperature',
      shots: barrelCeil,
      waitSetpoint: true,
      label: `Wait setpoint + ${barrelLabel}`,
    }
  }
  if (changed.every((f) => f.quantity === 'pressure')) {
    return { kind: 'pressure', shots: 2, waitSetpoint: false, label: '2 shots (pressure)' }
  }
  return { kind: 'barrel', shots: barrelCeil, waitSetpoint: false, label: barrelLabel }
}

/**
 * Minimum cycles between kept shots for fresh melt (Johnson p215, eq. 9.1):
 * N = 2 × (barrel volume + hot runner volume) ÷ shot volume.
 */
export function cyclesBetweenShots(study: Study): number | null {
  const maxShot = study.machine?.maxShotVolume
  const shotVol = study.shotVolume
  if (maxShot === undefined || shotVol === undefined) return null
  if (!Number.isFinite(maxShot) || !Number.isFinite(shotVol) || maxShot <= 0 || shotVol <= 0) return null
  const hotRunner = study.hotRunnerVolume !== undefined && Number.isFinite(study.hotRunnerVolume) && study.hotRunnerVolume > 0 ? study.hotRunnerVolume : 0
  return Math.ceil((2 * (maxShot + hotRunner)) / shotVol)
}
