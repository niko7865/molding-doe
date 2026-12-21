import { z } from 'zod'

export const SCHEMA_VERSION = 3

const quantity = z.enum([
  'temperature',
  'pressure',
  'speed',
  'time',
  'volume',
  'force',
  'rotation',
  'mass',
  'length',
  'area',
  'none',
])

/** Press capability. Every limit is optional; missing ones are simply not checked. All in metric. */
export const machineProfileSchema = z.object({
  name: z.string(),
  /**
   * What the press's pressure readout shows: plastic (melt) pressure, or hydraulic pressure that
   * the screw multiplies by the intensification ratio. Missing (older files) means plastic.
   */
  pressureDisplay: z.enum(['plastic', 'hydraulic']).optional(),
  /** Screw intensification ratio (plastic ÷ hydraulic pressure), used when the press shows hydraulic pressure. */
  intensificationRatio: z.number().positive().optional(),
  /** Maximum injection pressure as the press shows it (plastic or hydraulic, per pressureDisplay), bar. */
  maxInjectionPressure: z.number().positive().optional(),
  /** Maximum injection speed, mm/s. */
  maxInjectionSpeed: z.number().positive().optional(),
  /** Maximum shot volume, cm³. */
  maxShotVolume: z.number().positive().optional(),
  /** Clamp force, kN. */
  clampForce: z.number().positive().optional(),
  /** Maximum screw speed, rpm. */
  maxScrewRpm: z.number().positive().optional(),
  /** Screw diameter, mm. Optional, for screw surface-speed check. */
  screwDiameter: z.number().positive().optional(),
})

/**
 * Resin datasheet values. Everything is optional; temperatures in °C like the rest of the study.
 * Ranges hold a low and a high, either of which may be blank.
 */
const range = z.object({ low: z.number().optional(), high: z.number().optional() })
export const materialSchema = z.object({
  /** Resin and grade, e.g. "ABS, general purpose". */
  name: z.string(),
  supplier: z.string().optional(),
  /** Recommended melt (stock) temperature, °C. */
  melt: range.optional(),
  /** Recommended mold surface temperature, °C. */
  mold: range.optional(),
  /** Drying temperature, °C. */
  dryTemp: z.number().optional(),
  /** Drying time, hours. */
  dryTime: range.optional(),
  /** Maximum moisture content before molding, percent by weight. */
  maxMoisture: z.number().optional(),
  /** Maximum time the melt may sit in the barrel, minutes. */
  maxResidence: z.number().optional(),
  /** Melt flow rate, g/10 min, at the datasheet's test conditions. */
  meltFlow: z.number().optional(),
  /** Mold shrinkage, percent. */
  shrinkage: range.optional(),
  /** Maximum regrind, percent. */
  maxRegrind: z.number().optional(),
  /** Maximum recommended screw surface speed, mm/s. */
  maxSurfaceSpeed: z.number().positive().optional(),
  notes: z.string().optional(),
})

export const factorSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Key into FACTOR_PRESETS when the factor came from the library. */
  preset: z.string().optional(),
  quantity,
  /** Low and high levels, stored in metric. */
  low: z.number(),
  high: z.number(),
  /** Slow to stabilize (e.g. mold temperature); runs are grouped by it. */
  hardToChange: z.boolean(),
})

export const responseSchema = z.object({
  id: z.string(),
  name: z.string(),
  /**
   * continuous: a measurement (weight, dimension, cycle time).
   * rating: a 1–5 defect severity.
   * passfail: the number of defective shots out of `shots`.
   */
  kind: z.enum(['continuous', 'rating', 'passfail']),
  quantity,
  /** Shots inspected per run, for passfail responses. */
  shots: z.number().int().positive().optional(),
  /** Measured once per cavity, or once per shot (e.g. cycle time). */
  perCavity: z.boolean(),
  /** Optional lower spec limit (stored metric) for capability, sample size, and process tolerances. */
  specLow: z.number().optional(),
  /** Optional upper spec limit (stored metric) for capability, sample size, and process tolerances. */
  specHigh: z.number().optional(),
  /** Optional nominal target (stored metric). */
  target: z.number().optional(),
  /** Press-monitored output (e.g. peak pressure, cushion, fill time) used for monitoring limits. */
  monitored: z.boolean().optional(),
})

export const runSchema = z.object({
  id: z.string(),
  /** Position in the randomized run order, starting at 1. */
  order: z.number().int().positive(),
  /** Factor id → setpoint, metric. */
  settings: z.record(z.string(), z.number()),
  /** Response id → one value per cavity (or a single value when not per cavity); null = not yet measured. Mean of shotValues when present. */
  results: z.record(z.string(), z.array(z.number().nullable())),
  /** Optional raw repetitions grid: response id → [shot][cavity]; null = not yet measured. */
  shotValues: z.record(z.string(), z.array(z.array(z.number().nullable()))).optional(),
  status: z.enum(['pending', 'done', 'aborted']),
  abortReason: z.string().optional(),
  notes: z.string(),
  /** ISO timestamp of the last change to this run. */
  updatedAt: z.string(),
  /** Standard (unrandomized) order from the design. */
  std: z.number().int().positive().optional(),
  /** Coded levels in the order of design.factorIds; the analysis fits to these. */
  coded: z.array(z.number()).optional(),
  kind: z.enum(['factorial', 'center', 'axial', 'edge', 'custom']).optional(),
  block: z.number().int().positive().optional(),
  /** Which stage of a sequentially grown design added this run (see design.stages), 1-based. */
  stage: z.number().int().positive().optional(),
  /** From an earlier region that the current factor ranges no longer cover; kept but not analyzed. */
  archived: z.boolean().optional(),
  wholePlot: z.number().int().positive().optional(),
})

const goalSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  z.object({ kind: z.literal('maximize'), low: z.number(), high: z.number() }),
  z.object({ kind: z.literal('minimize'), low: z.number(), high: z.number() }),
  z.object({ kind: z.literal('target'), low: z.number(), target: z.number(), high: z.number() }),
])

/** Per analyzed series (see analysis.ts series keys): model choices and optimizer goal. */
export const seriesSettingsSchema = z.object({
  /** Pick terms automatically (backward elimination); otherwise use `terms`. */
  auto: z.boolean(),
  /** Term keys ("1,0,1") chosen by hand. */
  terms: z.array(z.string()).optional(),
  goal: goalSchema.optional(),
  importance: z.number().min(1).max(5).optional(),
})

export const analysisSchema = z.object({
  series: z.record(z.string(), seriesSettingsSchema),
  /** Whether custom (non-planned / pre-DOE) runs are included in model fits; false = validation check only. */
  includeCustomRuns: z.boolean().optional(),
  /** Chosen setpoint, coded in design.factorIds order. */
  optimum: z.array(z.number()).optional(),
  /** Confirmation results: series key → one value per confirmation run. */
  confirmation: z.object({ runs: z.number().int().min(1), values: z.record(z.string(), z.array(z.number().nullable())) }).optional(),
  /** Process tolerance and alarm limit preferences. */
  tolerances: z
    .object({
      alarmFraction: z.number().positive().max(1).optional(),
      basis: z.enum(['pi95', 'pi90', 'mean']).optional(),
      setpoint: z.array(z.number()).optional(),
    })
    .optional(),
})

const num = z.number().nullable()

/** A process setting the user added beyond the standard list (see study/settings.ts). */
const customSettingSchema = z.object({
  id: z.string(),
  name: z.string(),
  quantity: z.enum(['temperature', 'pressure']),
  value: z.number().optional(),
})

/** `smooth`: monotone-smooth noisy readings before the study's rule reads them (default true). */
const smoothFlag = { smooth: z.boolean().optional() }

const guideBase = {
  /** Deliberately not done; flagged on the report. */
  skipped: z.boolean().optional(),
  notes: z.string().optional(),
  /**
   * Temperatures and pressures the press ran at during the study, keyed by SETTINGS key. Metric (°C, bar);
   * pressures as the press shows them, with no intensification ratio applied. Missing in older files.
   */
  settings: z.record(z.string(), z.number()).optional(),
  customSettings: z.array(customSettingSchema).optional(),
}

/**
 * Pre-DOE studies (scientific molding). All values metric. Pressures are stored as the press shows
 * them; the viscosity and pressure drop studies multiply them by the press's intensification ratio
 * (machine.intensificationRatio on a hydraulic readout, else 1) to get plastic pressure.
 */
export const guideSchema = z.object({
  /** `threshold`: viscosity change, in percent, below which the curve counts as level (default 10). `xAxis`: 'speed' (default) or 'shear' (1 / fill time). */
  viscosity: z
    .object({
      ...guideBase,
      ...smoothFlag,
      threshold: z.number().positive().optional(),
      xAxis: z.enum(['speed', 'shear']).optional(),
      /** How the level-off speed is picked: 'wr' (Wareham & Ratzlaff, Johnson eq. 11.5; the default) or 'step'. */
      method: z.enum(['step', 'wr']).optional(),
      rows: z.array(z.object({ speed: num, fillTime: num, pressure: num })),
    })
    .optional(),
  /** Fill-only part weights: one row per shot, one value per cavity. */
  /** `allowable`: allowable imbalance (heaviest − lightest, percent of the average) (default 5). */
  balance: z
    .object({
      ...guideBase,
      allowable: z.number().positive().optional(),
      rows: z.array(z.array(num)),
      /** Optional short-shot series: approximate fill % of the fullest cavity and one weight per cavity (Kulkarni p179, p184). */
      series: z.array(z.object({ fill: num, weights: z.array(num) })).optional(),
    })
    .optional(),
  pressureDrop: z.object({ ...guideBase, rows: z.array(z.object({ segment: z.string(), pressure: num })) }).optional(),
  /** `tolerance`: weight change, in percent of the maximum, that counts as sealed (default 0.1). Row `weight` is cavity 1; `others` holds cavities 2, 3, …. */
  gateSeal: z
    .object({
      ...guideBase,
      ...smoothFlag,
      tolerance: z.number().positive().optional(),
      /** Gate type: cold runner (default), hot runner, sprue gate or valve gate. Hot runners, sprues and valves often need pack and hold separated. */
      gate: z.enum(['cold', 'hot', 'sprue', 'valve']).optional(),
      rows: z.array(z.object({ time: num, weight: num, others: z.array(num).optional() })),
      /**
       * Separate pack and hold (Kulkarni 8.15, p206–209), for parts whose weight never levels off.
       * Pressures as the press shows them. `pressureRows`: hold pressure stepped down at the pack
       * settings; `timeRows`: hold time stepped down at the chosen hold pressure. One weight per shot.
       */
      packHold: z
        .object({
          packPressure: num.optional(),
          packTime: num.optional(),
          packOnlyWeight: num.optional(),
          pressureRows: z.array(z.object({ pressure: num, weight: num })),
          timeRows: z.array(z.object({ time: num, weight: num })),
        })
        .optional(),
    })
    .optional(),
  cooling: z
    .object({
      ...guideBase,
      ...smoothFlag,
      label: z.string(),
      quantity,
      specLow: z.number().optional(),
      specHigh: z.number().optional(),
      rows: z.array(z.object({ time: num, value: num })),
    })
    .optional(),
  /** Hold pressure against melt or mold temperature; `temp` in each row is the chosen temperature. */
  window: z
    .object({
      ...guideBase,
      temperature: z.enum(['melt', 'mold']),
      rows: z.array(z.object({ temp: num, hold: num, outcome: z.enum(['good', 'short', 'flash', 'sink', 'other']) })),
    })
    .optional(),
  /** Back pressure and screw speed set-up (Kulkarni p213–215): recovery times for several shots at each back pressure. */
  screwRecovery: z
    .object({
      ...guideBase,
      rpm: num.optional(),
      /** Maximum allowable shot-to-shot recovery time range, s (default 1). */
      maxRange: z.number().positive().optional(),
      rows: z.array(z.object({ backPressure: num, times: z.array(num) })),
    })
    .optional(),
})

/** How the runs were generated, so they can be explained, analyzed and regenerated. */
export const designSpecSchema = z.object({
  type: z.enum(['full-factorial', 'fractional-factorial', 'plackett-burman', 'box-behnken', 'central-composite']),
  /** Factor ids in design column order (A, B, C…). */
  factorIds: z.array(z.string()),
  generators: z.array(z.string()).optional(),
  pbRuns: z.number().int().optional(),
  alpha: z.enum(['rotatable', 'face-centered']).optional(),
  centerPoints: z.number().int().min(0),
  replicates: z.number().int().min(1),
  /** Measured shots (repetitions) per run for continuous and rating responses (default 1 when absent). */
  shotsPerRun: z.number().int().min(1).optional(),
  /** Shots to collect at each run setting before measuring (advisory on the run sheet). */
  shotsToCollect: z.number().int().min(1).optional(),
  blocking: z.object({ kind: z.enum(['none', 'replicates', 'confound', 'axial']), blocks: z.number().int().optional() }),
  randomize: z.boolean(),
  seed: z.number().int(),
  createdAt: z.string(),
  /** Sequential growth: the stages that built the current runs, oldest first. */
  stages: z
    .array(
      z.object({
        kind: z.enum(['initial', 'foldover', 'axial', 'region']),
        /** Block the stage's runs were added in. */
        block: z.number().int().positive(),
        runs: z.number().int().min(0),
        createdAt: z.string(),
        note: z.string().optional(),
      }),
    )
    .optional(),
})

export const qualificationChecklistItemSchema = z.object({
  id: z.string(),
  label: z.string(),
  done: z.boolean(),
  date: z.string().optional(),
  initials: z.string().optional(),
})

export const waterLineSchema = z.object({
  id: z.string(),
  half: z.enum(['moving', 'stationary', 'core', 'other']),
  circuit: z.string(),
  portIn: z.string(),
  portOut: z.string(),
  /** Flow rate, L/min (shown in US gpm when the study uses imperial units). */
  flowRate: z.number().nonnegative().optional(),
  /** Supply temperature, °C. */
  supplyTemp: z.number().optional(),
})

export const moldTempPointSchema = z.object({
  id: z.string(),
  half: z.enum(['moving', 'stationary']),
  location: z.string(),
  /** Measured mold surface temperature, °C. */
  measured: z.number().nullable(),
})

export const qualificationSchema = z.object({
  checklist: z.array(qualificationChecklistItemSchema).optional(),
  waterLines: z.array(waterLineSchema).optional(),
  /** Optional compressed JPEG data URL of a water-line diagram. */
  waterDiagram: z.string().optional(),
  /** Target mold surface temperature for the temperature map, °C. */
  tempSetpoint: z.number().optional(),
  /** Allowable ± spread from tempSetpoint, °C. */
  tempSpread: z.number().positive().optional(),
  tempPoints: z.array(moldTempPointSchema).optional(),
  signOff: z
    .object({
      approvedBy: z.string().optional(),
      date: z.string().optional(),
      notes: z.string().optional(),
    })
    .optional(),
})

// A press copy is an independent working study. Its original readings travel with
// it so the engineer can distinguish tablet edits from unchanged, older values.
const handoffSchema = z.object({
  masterId: z.string().min(1),
  preparedAt: z.string(),
  technician: z.string(),
  instructions: z.string(),
  start: z.enum(['auto', 'viscosity', 'balance', 'pressureDrop', 'window', 'gateSeal', 'cooling', 'screwRecovery', 'run']),
  guide: guideSchema.optional(),
  runs: z.array(runSchema.pick({ id: true, results: true, shotValues: true, notes: true, status: true, abortReason: true })),
})

export const studySchema = z.object({
  handoff: handoffSchema.optional(),
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: z.string(),
  name: z.string(),
  goal: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  units: z.enum(['metric', 'imperial']),
  /** Number of cavities in the mold. */
  cavities: z.number().int().positive(),
  /** Total shot volume (parts + runner), cm³. Optional, for press shot-capacity check. */
  shotVolume: z.number().positive().optional(),
  /** Hot runner volume, cm³. Optional, for cycles-between-kept-shots calculation (Johnson eq. 9.1). */
  hotRunnerVolume: z.number().positive().optional(),
  /** Projected area of cavities + runner at parting line, cm². Optional, for clamp-tonnage check. */
  projectedArea: z.number().positive().optional(),
  /** Cycle time, s. Optional, for melt residence-time check. */
  cycleTime: z.number().positive().optional(),
  /** Rough planning inputs. Shot mass covers all cavities and runners together. */
  planning: z.object({
    shotGrams: z.number().positive().optional(),
    purgeKg: z.number().nonnegative().optional(),
    reservePercent: z.number().nonnegative().optional(),
  }).optional(),
  machine: machineProfileSchema.nullable(),
  /** Missing in files saved before material data existed. */
  material: materialSchema.optional(),
  factors: z.array(factorSchema),
  responses: z.array(responseSchema),
  /** Optional baseline measurements (e.g. 30 shots at starting process) keyed by response id, stored metric. */
  baseline: z.record(z.string(), z.array(z.number())).optional(),
  /** Set once runs are generated. */
  design: designSpecSchema.optional(),
  analysis: analysisSchema.optional(),
  guide: guideSchema.optional(),
  /**
   * The optional DOE stage (Design, Run, Analyze) is switched on. Turning it off hides those steps
   * but keeps their data. Missing in files saved before it existed; see doeEnabled.
   */
  doe: z.boolean().optional(),
  /** Mold qualification checklist, process sheet, water lines, temperature map, and sign-off. */
  qualification: qualificationSchema.optional(),
  runs: z.array(runSchema),
})

export type MachineProfile = z.infer<typeof machineProfileSchema>
/** The numeric press limits, each checked against a setpoint or estimate. */
export type MachineLimit = 'maxInjectionPressure' | 'maxInjectionSpeed' | 'maxShotVolume' | 'clampForce' | 'maxScrewRpm'

/**
 * Factor that turns a pressure as the press shows it into plastic pressure: 1 on presses that show
 * plastic pressure, the intensification ratio on hydraulic ones, null when that ratio is missing.
 */
export function plasticPressureFactor(machine: MachineProfile | null | undefined): number | null {
  if (!machine || machine.pressureDisplay !== 'hydraulic') return 1
  return machine.intensificationRatio ?? null
}
export type Material = z.infer<typeof materialSchema>
export type Factor = z.infer<typeof factorSchema>
export type Response = z.infer<typeof responseSchema>
export type Run = z.infer<typeof runSchema>
export type DesignSpec = z.infer<typeof designSpecSchema>
export type SeriesSettings = z.infer<typeof seriesSettingsSchema>
export type Analysis = z.infer<typeof analysisSchema>
export type Guide = z.infer<typeof guideSchema>
export type CustomSetting = z.infer<typeof customSettingSchema>
export type QualificationChecklistItem = z.infer<typeof qualificationChecklistItemSchema>
export type WaterLine = z.infer<typeof waterLineSchema>
export type MoldTempPoint = z.infer<typeof moldTempPointSchema>
export type Qualification = z.infer<typeof qualificationSchema>
export type Study = z.infer<typeof studySchema>

export function newId(): string {
  return crypto.randomUUID()
}

export function createStudy(name: string, now = new Date()): Study {
  const ts = now.toISOString()
  return {
    schemaVersion: SCHEMA_VERSION,
    id: newId(),
    name,
    goal: '',
    createdAt: ts,
    updatedAt: ts,
    units: 'metric',
    cavities: 1,
    machine: null,
    factors: [],
    responses: [],
    doe: false,
    runs: [],
  }
}

/** Whether the DOE stage is on. Older files have no flag: they were DOE studies if they have a design or runs. */
export function doeEnabled(study: Study): boolean {
  return study.doe ?? (study.design !== undefined || study.runs.length > 0)
}
