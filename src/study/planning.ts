import { GUIDE_START, GUIDE_STUDIES } from '../guide/info'
import type { GuideKey } from '../guide/studies'
import { designIsStale } from './design'
import { doeEnabled, type Study } from './schema'
import { discardGuidance, effectiveShotsPerRun } from './shots'

// Planning allowances, not measurements. Each cycle makes all cavities at once.
function guideShots(study: Study, key: GuideKey) {
  const g = study.guide
  const n = g?.[key]?.rows.length
  function steps(count: number, samples: number, settling: number, fill = 1) {
    return { collected: count * samples, settling: count * settling, fill }
  }
  switch (key) {
    case 'viscosity': return steps(n || GUIDE_START.speeds, 1, 2, 0.95)
    case 'balance': {
      const shots = n || GUIDE_START.balanceShots
      const series = g?.balance?.series ?? []
      const partial = series.reduce((sum, r) => sum + Math.max(0, Math.min(100, r.fill ?? 50)) / 100, 0)
      // Three initial settling shots at the regular fill-only setting.
      return steps(1, shots + series.length, 3, ((shots + 3) * 0.95 + partial) / (shots + 3 + series.length))
    }
    case 'pressureDrop': return steps(n || GUIDE_START.segments.length, 1, 1, 0.45)
    case 'window': return steps(n || 9, 2, 3) // Starter grid is three temperatures by three pressures.
    case 'gateSeal': {
      const pack = g?.gateSeal?.packHold
      const extra = pack ? 1 + pack.pressureRows.length + pack.timeRows.length : 0
      return steps((n || GUIDE_START.holdSeconds.length) + extra, 2, 2)
    }
    case 'cooling': return steps(n || GUIDE_START.coolingSteps, 3, 2)
    case 'screwRecovery': return steps(n || GUIDE_START.backPressuresPsi.length, 3, 2)
  }
}

function doeShots(study: Study) {
  if (!doeEnabled(study)) return null
  const runs = study.runs.filter(r => !r.archived && r.status !== 'aborted').sort((a, b) => a.order - b.order)
  if (designIsStale(study)) return { pending: 'Update design' } as const
  if (!runs.length) return { pending: 'No active runs' } as const

  // Responses and measured shots share the collection, so take the largest requirement.
  const perRun = study.responses.reduce((count, r) => r.kind === 'passfail' ? Math.max(count, r.shots ?? 1) : count,
    Math.max(effectiveShotsPerRun(study), study.design?.shotsToCollect ?? 1))
  const confirmation = study.analysis?.confirmation?.runs ?? 3
  let fallback = false
  let settling = 0
  for (const [i, run] of runs.entries()) {
    const { shots } = discardGuidance(study, run, runs[i - 1] ?? null)
    if (shots === null) fallback = true
    settling += shots ?? 3
  }
  return { runs: runs.length, perRun, confirmation, fallback, collected: runs.length * perRun + confirmation, settling, fill: 1 }
}

interface PlanRow {
  key: GuideKey | 'doe'
  title: string
  excluded?: string
  collected: number
  settling: number
  shots: number
  kg?: number
}

/** Estimate the entire current plan, including completed steps, never actual consumption. */
export function materialPlan(study: Study) {
  const { shotGrams, purgeKg = 0, reservePercent = 10 } = study.planning ?? {}
  const rows: PlanRow[] = []
  function add(key: PlanRow['key'], title: string, counts: ReturnType<typeof guideShots> | null, excluded?: string) {
    const { collected, settling, fill } = counts ?? { collected: 0, settling: 0, fill: 0 }
    const shots = collected + settling
    const kg = shotGrams === undefined || excluded ? undefined : shots * fill * shotGrams / 1000
    rows.push({ key, title, excluded, collected, settling, shots, kg })
  }
  for (const { key, title } of GUIDE_STUDIES) {
    const reason = study.guide?.[key]?.skipped ? 'Skipped' : key === 'balance' && study.cavities === 1 ? 'Single cavity' : undefined
    add(key, title, reason ? null : guideShots(study, key), reason)
  }
  const doe = doeShots(study)
  if (doe) add('doe', 'DOE', doe.pending ? null : doe, doe.pending)

  const collected = rows.reduce((sum, r) => sum + r.collected, 0)
  const settling = rows.reduce((sum, r) => sum + r.settling, 0)
  const shots = collected + settling
  const seconds = study.cycleTime === undefined ? undefined : shots * study.cycleTime
  const netKg = shotGrams === undefined ? undefined : rows.reduce((sum, r) => sum + (r.kg ?? 0), 0)
  const stageKg = netKg === undefined ? undefined : netKg * (1 + reservePercent / 100) + purgeKg
  return { rows, doe, collected, settling, shots, seconds, netKg, stageKg, shotGrams, purgeKg, reservePercent }
}
