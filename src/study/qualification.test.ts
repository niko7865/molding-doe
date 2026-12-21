import { describe, expect, it } from 'vitest'
import { demoStudy } from './demo'
import { evaluateTempMap, finalProcessSheet, flowFromDisplay, flowToDisplay, flowUnit, qualificationFlow } from './qualification'
import { createStudy, type Study } from './schema'

describe('mold qualification', () => {
  it('evaluates mold surface temperature points against setpoint ± spread', () => {
    const s: Study = {
      ...createStudy('tempMap'),
      qualification: {
        tempSetpoint: 60,
        tempSpread: 5,
        tempPoints: [
          { id: '1', half: 'moving', location: 'Gate', measured: 63 },
          { id: '2', half: 'stationary', location: 'Far corner', measured: 52 },
          { id: '3', half: 'moving', location: 'Center', measured: null },
        ],
      },
    }
    const ev = evaluateTempMap(s)
    expect(ev.setpoint).toBe(60)
    expect(ev.spread).toBe(5)
    expect(ev.flaggedCount).toBe(1)
    expect(ev.rows[0]).toMatchObject({ delta: 3, outOfSpec: false })
    expect(ev.rows[1]).toMatchObject({ delta: -8, outOfSpec: true })
    expect(ev.rows[2]).toMatchObject({ delta: null, outOfSpec: false })
  })

  it('populates complete flow, process sheet, water lines, and temperature map on the demo study', () => {
    const demo = demoStudy()
    const flow = qualificationFlow(demo)
    expect(flow.map((s) => s.id)).toEqual(['studies', 'doe', 'tolerances', 'capability', 'signoff'])
    expect(flow.find((s) => s.id === 'studies')?.status).toBe('done')
    expect(flow.find((s) => s.id === 'doe')?.status).toBe('done')
    expect(flow.find((s) => s.id === 'capability')?.status).toBe('done')
    expect(flow.find((s) => s.id === 'signoff')?.status).toBe('done')

    const sheet = finalProcessSheet(demo)
    expect(sheet.settings.length).toBeGreaterThan(0)
    expect(sheet.tolerances?.factors.length).toBe(demo.factors.length)

    const tempMap = evaluateTempMap(demo)
    expect(tempMap.rows).toHaveLength(6)
    expect(tempMap.flaggedCount).toBe(0)
  })

  it('marks DOE & confirmation done when an active run is aborted and all others are finished and confirmed', () => {
    const demo = demoStudy()
    demo.runs[0].status = 'aborted'
    demo.runs[0].abortReason = 'Flash'
    const flow = qualificationFlow(demo)
    expect(flow.find((s) => s.id === 'doe')?.status).toBe('done')
  })
})

describe('water flow units', () => {
  it('stores L/min and shows US gpm for imperial studies', () => {
    expect(flowUnit('metric')).toBe('L/min')
    expect(flowUnit('imperial')).toBe('gpm')
    expect(flowToDisplay(3.785411784, 'imperial')).toBeCloseTo(1, 12)
    expect(flowFromDisplay(1, 'imperial')).toBeCloseTo(3.785411784, 12)
    expect(flowToDisplay(6.5, 'metric')).toBe(6.5)
  })
})
