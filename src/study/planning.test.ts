import { expect, it } from 'vitest'
import { demoStudy } from './demo'
import { parseStudy, serializeStudy } from './file'
import { materialPlan } from './planning'
import { createStudy } from './schema'

it('estimates the demo from the active design and guide without counting cavities or measured shots twice', () => {
  const study = demoStudy()
  const plan = materialPlan(study)
  expect(plan.doe).toMatchObject({ runs: 31, perRun: 5, confirmation: 3, collected: 158, settling: 88 })
  expect(plan.rows.map(r => r.shots)).toEqual([24, 8, 8, 60, 32, 35, 20, 246])
  expect(plan.shots).toBe(433)
  expect(plan.seconds).toBe(433 * 24)
  expect(plan.netKg).toBeCloseTo((433 - 32 * 0.05 - 8 * 0.55) * 0.085)
  expect(plan.stageKg).toBeCloseTo(39.9245)
})

it('uses starter counts for new studies and never infers weight from volume', () => {
  const study = createStudy('Single cavity')
  study.shotVolume = 82
  const plan = materialPlan(study)
  expect(plan.rows.map(r => r.shots)).toEqual([30, 0, 8, 45, 32, 30, 20])
  expect(plan.doe).toBeNull()
  expect(plan.stageKg).toBeUndefined()
  expect(plan.seconds).toBeUndefined()
  expect(study.planning).toBeUndefined()
  study.planning = { shotGrams: 100, purgeKg: 2, reservePercent: 0 }
  const restored = materialPlan(parseStudy(serializeStudy(study)))
  expect(restored.stageKg).toBeCloseTo(restored.netKg! + 2)
  expect(restored.shots).toBe(plan.shots)
})

it('respects skipped studies and optional short-shot and pack-and-hold rows', () => {
  const study = demoStudy()
  study.guide = {
    viscosity: { rows: [], skipped: true },
    balance: { rows: [[null, null]], series: [{ fill: 10, weights: [] }] },
    gateSeal: { rows: [{ time: 1, weight: null }], packHold: { pressureRows: [{ pressure: null, weight: null }], timeRows: [] } },
  }
  const [viscosity, balance, , , gate] = materialPlan(study).rows
  expect(viscosity).toMatchObject({ excluded: 'Skipped', shots: 0 })
  expect(balance.shots).toBe(5)
  expect(balance.kg).toBeCloseTo((4 * 0.95 + 0.1) * 0.085)
  expect(gate.shots).toBe(12)
})

it('uses the largest sample requirement and omits archived, aborted, stale or disabled DOE runs', () => {
  const study = demoStudy()
  study.runs = study.runs.slice(0, 3)
  study.runs[0].archived = true
  study.runs[1].status = 'aborted'
  study.shotVolume = undefined
  study.responses.push({ id: 'fail', name: 'Rejects', kind: 'passfail', perCavity: true, quantity: 'none', shots: 20 })
  expect(materialPlan(study).doe).toMatchObject({ runs: 1, collected: 23, settling: 3, fallback: true })
  study.factors.pop()
  expect(materialPlan(study).rows.at(-1)).toMatchObject({ excluded: 'Update design', shots: 0 })
  study.doe = false
  expect(materialPlan(study).rows).toHaveLength(7)
})
