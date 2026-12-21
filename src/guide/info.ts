import { plasticPressureFactor, type Study } from '../study/schema'
import { guideStatus, type GuideKey, type GuideStatus } from './studies'

/** Shared by the entry sheets and the estimate before any readings exist. */
export const GUIDE_START = {
  speeds: 10,
  balanceShots: 5,
  segments: ['Nozzle (air shot)', 'End of runner', 'Past the gate', 'Part at transfer'],
  holdSeconds: [1, 2, 3, 4, 5, 6, 7, 8],
  coolingSteps: 6,
  backPressuresPsi: [600, 700, 800, 900],
}

export const GUIDE_STUDIES: { key: GuideKey; title: string; why: string; how: string }[] = [
  {
    key: 'viscosity',
    title: 'Viscosity curve',
    why: 'Finds the injection speeds where small speed changes no longer change how the melt flows, so fill is robust.',
    how: 'Hold pressure and time off, with a screw recovery (charge) delay about as long as the expected gate seal time. Near the fastest speed the press allows, set transfer so the fullest part is 95–98% full. Then lower the speed in 10–12 steps down to the slowest, keeping shot size and transfer fixed (parts get shorter as speed drops; that is expected), and at each speed record fill time and peak injection pressure. Skip or treat with care for insert molding, PVC, optical parts, under 20% barrel usage and very small parts.',
  },
  {
    key: 'balance',
    title: 'Cavity balance',
    why: 'Shows whether every cavity fills alike. A large imbalance means the cavities need different processes, which no process setting fixes.',
    how: 'Hold off, at the injection speed from the viscosity curve, with the fullest cavity about 95–98% full. Weigh each cavity’s part for at least two shots. To find the cause of an imbalance, also weigh a short-shot series at about 10% and 50% fill.',
  },
  {
    key: 'pressureDrop',
    title: 'Pressure drop',
    why: 'Checks that the press has pressure to spare. A pressure-limited process makes injection speed meaningless.',
    how: 'At the speed from the viscosity curve, record the peak injection pressure with the part almost full, then move transfer back to fill about 50% of the part, the gate, and each runner section. Finish with an air shot through the nozzle with the barrel pulled back. Enter the readings from the nozzle outward.',
  },
  {
    key: 'window',
    title: 'Process window',
    why: 'Maps where hold pressure and melt (or mold) temperature make good parts, so the process sits well inside a workable region with room to drift.',
    how: 'Use melt temperature for amorphous resins and mold temperature for semi-crystalline ones. Set hold time long enough that the gate is surely frozen. At the low temperature, raise hold pressure until parts are first good, then until the first flash or overpacking; repeat at the high temperature, re-setting transfer to the same fill-only weight. Judge each setting: good, short, flash, sink or another defect.',
  },
  {
    key: 'gateSeal',
    title: 'Gate seal',
    why: 'Finds the hold time after which the gate is frozen and extra hold adds nothing but cycle time.',
    how: 'Run at the high-pressure, high-temperature corner of the process window so the gate is sealed anywhere in it. Step hold time in 1 s increments, taking the same time off cooling each step so cycle time stays the same. Weigh each cavity’s part without the runner at each hold time.',
  },
  {
    key: 'cooling',
    title: 'Cooling time',
    why: 'Finds the shortest cooling time that still gives a stable, in-spec part.',
    how: 'At the process from the earlier studies, step cooling time down 1–2 s at a time from comfortably long, in semi-automatic, collecting three shots at each. Watch for pin push and warpage, and measure a critical dimension. Remember the part also cools during fill and hold.',
  },
  {
    key: 'screwRecovery',
    title: 'Screw recovery',
    why: 'Sets back pressure for consistent melt prep and checks screw surface speed and recovery time against cooling (Kulkarni p213–215).',
    how: 'Start back pressure at 600–750 psi plastic (converted by the intensification ratio if the press reads hydraulic) and raise it about 100 psi at a time until recovery time varies by less than 1 s across shots. Check that screw surface speed stays inside the resin limit and recovery finishes at least 1 s before cooling ends.',
  },
]

/**
 * Multiplier from a pressure as the press shows it to plastic pressure: the press's intensification
 * ratio on a hydraulic readout, else 1. A hydraulic press with no ratio entered falls back to 1
 * (the studies warn about it).
 */
export function pressRatio(study: Study): number {
  return plasticPressureFactor(study.machine) ?? 1
}

/** The press's max injection pressure as plastic pressure, bar (undefined when unknown). */
export function maxPressure(study: Study): number | undefined {
  const max = study.machine?.maxInjectionPressure
  const factor = plasticPressureFactor(study.machine)
  return max === undefined || factor === null ? undefined : max * factor
}

export function statusOf(study: Study, key: GuideKey): GuideStatus {
  return guideStatus(study.guide, key, study.cavities, maxPressure(study))
}

