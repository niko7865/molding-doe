import { seededRandom } from '../stats'
import { optimizeStudy } from './analysis'
import { applyDesign, previewDesign, type DesignDraft } from './design'
import { previewGrowth } from './growth'
import { factorFromPreset } from './presets'
import { DEFAULT_TEMP_SPREAD_C, defaultChecklist } from './qualification'
import { createStudy, type Run, type Study } from './schema'
import { setShotValues } from './shots'
import { fromDisplay } from './units'

// The demo is written in the units the presses show, so it reads in round numbers; storage is metric.
const psi = (v: number) => fromDisplay(v, 'pressure', 'imperial')
const degF = (v: number) => fromDisplay(v, 'temperature', 'imperial')
const tons = (v: number) => fromDisplay(v, 'force', 'imperial')

/**
 * A worked example: a two-cavity housing on a 200 ton press. After the molding studies, melt
 * temperature, hold pressure, hold time and mold temperature were screened with a half fraction,
 * folded over, then grown into a face-centered central composite design in three blocks.
 * The results come from a known model plus noise, so the demo doubles as an end-to-end test.
 */

/** True process behavior in coded units: [melt, hold pressure, hold time, mold temp]. */
export const DEMO_MODEL = {
  weight: ([a, b, c, d]: number[], cavity: number) => 38.2 + 0.1 * a + 0.3 * b + 0.18 * c + 0.05 * d - 0.12 * b * b - 0.1 * c * c + 0.06 * b * c - 0.08 * cavity,
  dimension: ([a, b, c, d]: number[], cavity: number) => 52.42 - 0.012 * a + 0.03 * b + 0.016 * c - 0.024 * d + 0.01 * a * d - 0.014 * b * b + 0.01 * cavity,
  flash: ([a, b]: number[]) => 1.9 + 0.55 * a + 0.9 * b + 0.3 * a * b,
}

/** Process settings in °F and psi, as written on the setup sheet; hold is off for the fill-only studies. */
function setup(p: { melt?: number; hold?: number }) {
  const temps = { melt: p.melt ?? 460, nozzle: 450, barrelFront: 450, barrelRear: 420, moldMoving: 140, moldFixed: 140 }
  const pressures = { injectionLimit: 26000, back: 100, ...(p.hold !== undefined ? { hold: p.hold } : {}) }
  return {
    ...Object.fromEntries(Object.entries(temps).map(([k, v]) => [k, degF(v)])),
    ...Object.fromEntries(Object.entries(pressures).map(([k, v]) => [k, psi(v)])),
  }
}

/** The molding studies as a process engineer would have recorded them on this mold. */
const DEMO_GUIDE: Study['guide'] = {
  viscosity: {
    settings: setup({}),
    notes: 'Fill to about 95% with hold off; plastic pressure from the press screen.',
    rows: [
      [4, 10.2, 4100],
      [10, 3.9, 7500],
      [20, 2.0, 10000],
      [35, 1.18, 12200],
      [50, 0.84, 14600],
      [70, 0.61, 18000],
      [90, 0.48, 21800],
      [110, 0.4, 25500],
    ].map(([speed, fillTime, pressure]) => ({ speed, fillTime, pressure: psi(pressure) })),
  },
  balance: {
    settings: setup({}),
    rows: [
      [17.62, 17.21],
      [17.58, 17.25],
      [17.65, 17.19],
      [17.6, 17.24],
      [17.63, 17.22],
    ],
  },
  pressureDrop: {
    settings: setup({ hold: 8000 }),
    rows: [
      { segment: 'Nozzle (air shot)', pressure: psi(2600) },
      { segment: 'End of runner', pressure: psi(7500) },
      { segment: 'Past the gate', pressure: psi(12500) },
      { segment: 'Part at transfer', pressure: psi(18000) },
    ],
  },
  gateSeal: {
    gate: 'cold',
    settings: setup({ hold: 8000 }),
    rows: [1, 2, 3, 4, 5, 6, 7, 8].map((time, i) => ({
      time,
      weight: [36.9, 37.45, 37.82, 38.05, 38.17, 38.19, 38.2, 38.19][i],
      others: [[36.52, 37.07, 37.44, 37.67, 37.79, 37.81, 37.82, 37.81][i]],
    })),
  },
  cooling: {
    label: 'Boss height',
    // Melt crept up 5 °F after a barrel zone was retuned.
    settings: setup({ melt: 465, hold: 8000 }),
    quantity: 'length',
    specLow: 52.4,
    specHigh: 52.5,
    rows: [6, 8, 10, 12, 14, 16, 18].map((time, i) => ({ time, value: [52.31, 52.36, 52.4, 52.43, 52.44, 52.45, 52.45][i] })),
  },
  window: {
    temperature: 'melt',
    settings: Object.fromEntries(Object.entries(setup({})).filter(([k]) => !['melt', 'nozzle', 'barrelFront', 'barrelRear'].includes(k))),
    customSettings: [{ id: 'demo-hot-runner', name: 'Hot runner tip', quantity: 'temperature', value: degF(470) }],
    rows: [
      [430, 6000, 'short'],
      [430, 8000, 'short'],
      [430, 10000, 'sink'],
      [450, 6500, 'good'],
      [450, 9500, 'good'],
      [475, 6000, 'sink'],
      [475, 8000, 'good'],
      [475, 10000, 'flash'],
      [500, 6500, 'good'],
      [500, 9500, 'good'],
      [520, 8000, 'flash'],
      [520, 6000, 'sink'],
    ].map(([temp, hold, outcome]) => ({ temp: degF(temp as number), hold: psi(hold as number), outcome: outcome as 'good' | 'short' | 'flash' | 'sink' })),
  },
  screwRecovery: {
    rpm: 90,
    maxRange: 1,
    settings: Object.fromEntries(Object.entries(setup({ melt: 465, hold: 8000 })).filter(([k]) => k !== 'back')),
    rows: [
      { backPressure: psi(600), times: [9.8, 8.2, 9.1] },
      { backPressure: psi(700), times: [9.3, 8.1, 8.9] },
      { backPressure: psi(800), times: [8.4, 8.6, 8.5] },
      { backPressure: psi(900), times: [8.7, 8.8, 8.6] },
    ],
  },
}

const NOISE = { weight: 0.02, dimension: 0.004, flash: 0.35 }

function normal(random: () => number): number {
  const u = Math.max(random(), 1e-12)
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random())
}

export function demoStudy(now = new Date()): Study {
  const random = seededRandom(20261018)
  const factors = [
    { ...factorFromPreset('melt_temp'), low: degF(450), high: degF(500) },
    { ...factorFromPreset('hold_pressure'), low: psi(6500), high: psi(9500) },
    { ...factorFromPreset('hold_time'), low: 3, high: 7 },
    { ...factorFromPreset('mold_temp'), low: degF(120), high: degF(175), hardToChange: false },
  ]
  let s: Study = {
    ...createStudy('Housing boss height (demo)', now),
    goal: 'Hold the 52.45 mm boss height on both cavities without flash, with a fully packed part.',
    cavities: 2,
    shotVolume: 82,
    projectedArea: 180,
    cycleTime: 24,
    planning: { shotGrams: 85, reservePercent: 10 },
    machine: { name: 'Press 7 (200 ton)', maxInjectionPressure: psi(26000), maxInjectionSpeed: 200, maxShotVolume: 220, clampForce: tons(200), maxScrewRpm: 180, screwDiameter: 45 },
    material: {
      name: 'ABS, general purpose (demo grade)',
      supplier: 'Demo Polymers',
      melt: { low: degF(430), high: degF(520) },
      mold: { low: degF(120), high: degF(180) },
      dryTemp: degF(180),
      dryTime: { low: 2, high: 4 },
      maxMoisture: 0.1,
      maxResidence: 10,
      meltFlow: 22,
      shrinkage: { low: 0.4, high: 0.7 },
      maxRegrind: 20,
      maxSurfaceSpeed: 300,
      notes: 'Desiccant dryer at -40 °F dew point. Melt flow at 220 °C / 10 kg.',
    },
    doe: true,
    factors,
    responses: [
      { id: 'weight', name: 'Part weight', kind: 'continuous', quantity: 'mass', perCavity: true, specLow: 37.8, target: 38.1, specHigh: 38.4 },
      { id: 'dimension', name: 'Boss height', kind: 'continuous', quantity: 'length', perCavity: true, specLow: 52.4, target: 52.45, specHigh: 52.5 },
      { id: 'flash', name: 'Flash', kind: 'rating', quantity: 'none', perCavity: false },
    ],
    baseline: {
      dimension: [
        52.448, 52.452, 52.445, 52.456, 52.451, 52.443, 52.454, 52.449, 52.447, 52.458,
        52.45, 52.444, 52.453, 52.446, 52.455, 52.452, 52.448, 52.459, 52.442, 52.451,
        52.449, 52.454, 52.446, 52.453, 52.45, 52.447, 52.455, 52.448, 52.452, 52.449,
      ],
    },
  }
  s.guide = DEMO_GUIDE
  // Stage 1: a half-fraction screening design with center points.
  const draft: DesignDraft = {
    type: 'fractional-factorial',
    generators: ['D=ABC'],
    centerPoints: 3,
    replicates: 1,
    shotsPerRun: 3,
    shotsToCollect: 5,
    blocking: { kind: 'none' },
    randomize: true,
    seed: 4471,
  }
  s = applyDesign(s, draft, previewDesign(s, draft, now), now)
  const round = (v: number, step: number) => Math.round(v / step) * step
  // Each stage ran on a different day; the later ones came out slightly heavier (centered around 0).
  const dayShift = (r: Run) => ((r.stage ?? 1) - 2) * 0.02
  const measure = (r: Run): Run => {
    if (r.status !== 'pending') return r
    const x = r.coded!
    const cavities = [0, 1]
    const shots = [0, 1, 2]
    let next: Run = {
      ...r,
      status: 'done',
      notes: r.order === 1 ? 'Purged 10 shots after material change before collecting.' : r.order === 9 ? 'Short shot on first shot after the change; discarded.' : '',
    }
    const weightGrid = shots.map(() => cavities.map((c) => round(DEMO_MODEL.weight(x, c) + dayShift(r) + NOISE.weight * normal(random), 0.01)))
    const dimGrid = shots.map(() => cavities.map((c) => round(DEMO_MODEL.dimension(x, c) + NOISE.dimension * normal(random), 0.001)))
    const flashGrid = shots.map(() => [Math.min(5, Math.max(1, Math.round(DEMO_MODEL.flash(x) + NOISE.flash * normal(random))))])
    next = setShotValues(next, 'weight', weightGrid, 2)
    next = setShotValues(next, 'dimension', dimGrid, 2)
    next = setShotValues(next, 'flash', flashGrid, 1)
    return next
  }
  s.runs = s.runs.map(measure)
  // Stage 2: the center points showed curvature and D was aliased with ABC, so fold over…
  s = previewGrowth(s, { kind: 'foldover', centerPoints: 2, randomize: true, seed: 4472 }, now).study
  s.runs = s.runs.map(measure)
  // Stage 3: …then add face-centered axial points to fit the curvature.
  s = previewGrowth(s, { kind: 'axial', alpha: 'face-centered', centerPoints: 2, randomize: true, seed: 4473 }, now).study
  s.runs = s.runs.map(measure)

  s.analysis = {
    series: {
      'dimension:mean': { auto: true, goal: { kind: 'target', low: 52.4, target: 52.45, high: 52.5 }, importance: 5 },
      'flash:value': { auto: true, goal: { kind: 'minimize', low: 1, high: 3 }, importance: 4 },
      'weight:mean': { auto: true, goal: { kind: 'maximize', low: 37.8, high: 38.3 }, importance: 2 },
    },
  }
  const optimum = optimizeStudy(s).result.x
  const confirm = (f: (x: number[], c: number) => number, sd: number, step: number) =>
    [0, 1, 2].map(() => round((f(optimum, 0) + f(optimum, 1)) / 2 + (sd / Math.SQRT2) * normal(random), step))
  s.analysis.optimum = optimum
  s.analysis.confirmation = {
    runs: 3,
    values: {
      'dimension:mean': confirm(DEMO_MODEL.dimension, NOISE.dimension, 0.001),
      'flash:value': [0, 1, 2].map(() => Math.min(5, Math.max(1, Math.round(DEMO_MODEL.flash(optimum) + NOISE.flash * normal(random))))),
      'weight:mean': confirm(DEMO_MODEL.weight, NOISE.weight, 0.005),
    },
  }
  s.qualification = {
    checklist: defaultChecklist().map((item) => ({ ...item, done: true, date: '2026-10-20', initials: 'NM' })),
    waterLines: [
      { id: 'wl-1', half: 'moving', circuit: 'M1', portIn: 'A1', portOut: 'A2', flowRate: 6.5, supplyTemp: degF(140) },
      { id: 'wl-2', half: 'moving', circuit: 'M2', portIn: 'A3', portOut: 'A4', flowRate: 6.2, supplyTemp: degF(140) },
      { id: 'wl-3', half: 'stationary', circuit: 'S1', portIn: 'B1', portOut: 'B2', flowRate: 6.8, supplyTemp: degF(140) },
      { id: 'wl-4', half: 'stationary', circuit: 'S2', portIn: 'B3', portOut: 'B4', flowRate: 6.4, supplyTemp: degF(140) },
    ],
    tempSetpoint: degF(140),
    tempSpread: DEFAULT_TEMP_SPREAD_C,
    tempPoints: [
      { id: 'tp-1', half: 'moving', location: 'Cavity 1 boss', measured: degF(141) },
      { id: 'tp-2', half: 'moving', location: 'Cavity 2 boss', measured: degF(139) },
      { id: 'tp-3', half: 'moving', location: 'Core center', measured: degF(143) },
      { id: 'tp-4', half: 'stationary', location: 'Cavity 1 face', measured: degF(140) },
      { id: 'tp-5', half: 'stationary', location: 'Cavity 2 face', measured: degF(138) },
      { id: 'tp-6', half: 'stationary', location: 'Sprue area', measured: degF(145) },
    ],
    signOff: {
      approvedBy: 'Niko Manos',
      date: '2026-10-20',
      notes: 'Released with alarm limits set at 50% of tolerances.',
    },
  }
  return s
}
