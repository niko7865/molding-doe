import type { SavedMaterial } from './library'
import type { Material } from './schema'

const DEFAULT_TIMESTAMP = '2026-01-01T00:00:00.000Z'

/** Exact conversion (no rounding) so the °F values written below show unchanged in the app. */
const fToC = (f: number) => ((f - 32) * 5) / 9

interface DefaultSpec {
  id: string
  material: Material
}

const make = (
  id: string,
  name: string,
  meltF: [number, number],
  moldF: [number, number],
  shrinkage: [number, number],
  extra: Omit<Material, 'name' | 'melt' | 'mold' | 'shrinkage'> & { notes: string },
): DefaultSpec => ({
  id: `im-dfm-${id}`,
  material: {
    name,
    melt: { low: fToC(meltF[0]), high: fToC(meltF[1]) },
    mold: { low: fToC(moldF[0]), high: fToC(moldF[1]) },
    shrinkage: { low: shrinkage[0], high: shrinkage[1] },
    ...extra,
  },
})

const VERIFY = 'Generic starting values — verify against supplier datasheet.'

/**
 * Default material presets matching the 26 resins in IM_DFM (`js/data/materials.js`),
 * populated with typical generic industry processing ranges in metric storage units.
 *
 * Temperatures in `make(...)` are written in °F for readability and converted to °C.
 *
 * Max screw surface speeds (mm/s) balance published machine-selection maximums (e.g. Tat Ming Table 7
 * for commodity resins), resin supplier data sheets (e.g. BASF 0.3 m/s for PA6, PA66 and POM), and
 * lower shear/fiber-protection caps for rigid PVC, blends, elastomers and glass/carbon-filled grades.
 */
export const DEFAULT_MATERIAL_SPECS: DefaultSpec[] = [
  make('abs', 'ABS', [425, 485], [120, 175], [0.4, 0.7], {
    dryTemp: fToC(180),
    dryTime: { low: 2, high: 4 },
    maxMoisture: 0.1,
    maxResidence: 10,
    meltFlow: 20,
    maxRegrind: 20,
    maxSurfaceSpeed: 500,
    notes: `Amorphous. Desiccant or hot-air dry. MFR typical @ 220 °C / 10 kg. ${VERIFY}`,
  }),
  make('asa', 'ASA', [445, 505], [120, 175], [0.4, 0.7], {
    dryTemp: fToC(175),
    dryTime: { low: 2, high: 4 },
    maxMoisture: 0.1,
    maxResidence: 8,
    meltFlow: 15,
    maxRegrind: 20,
    maxSurfaceSpeed: 400,
    notes: `Amorphous. Lower screw speed recommended for FR grades. MFR typical @ 220 °C / 10 kg. ${VERIFY}`,
  }),
  make('pc', 'PC', [535, 600], [175, 220], [0.5, 0.7], {
    dryTemp: fToC(250),
    dryTime: { low: 3, high: 4 },
    maxMoisture: 0.02,
    maxResidence: 6,
    meltFlow: 10,
    maxRegrind: 15,
    maxSurfaceSpeed: 350,
    notes: `Amorphous. Desiccant dry (-40 °F dew point). Use lower screw speed for optical grades. MFR typical @ 300 °C / 1.2 kg. ${VERIFY}`,
  }),
  make('pc-abs', 'PC/ABS', [480, 535], [140, 195], [0.4, 0.7], {
    dryTemp: fToC(210),
    dryTime: { low: 3, high: 4 },
    maxMoisture: 0.02,
    maxResidence: 8,
    meltFlow: 16,
    maxRegrind: 15,
    maxSurfaceSpeed: 300,
    notes: `Amorphous. Desiccant dry (-40 °F dew point). MFR typical @ 260 °C / 5 kg. ${VERIFY}`,
  }),
  make('pei', 'PEI', [650, 740], [275, 345], [0.5, 0.7], {
    dryTemp: fToC(300),
    dryTime: { low: 4, high: 6 },
    maxMoisture: 0.02,
    maxResidence: 8,
    meltFlow: 9,
    maxRegrind: 20,
    maxSurfaceSpeed: 300,
    notes: `Amorphous, high-temp. Desiccant dry. MFR typical @ 337 °C / 6.6 kg. ${VERIFY}`,
  }),
  make('pei-cf40', 'PEI 40% carbon fiber', [680, 760], [300, 360], [0.05, 0.2], {
    dryTemp: fToC(300),
    dryTime: { low: 4, high: 6 },
    maxMoisture: 0.02,
    maxResidence: 6,
    meltFlow: 6,
    maxRegrind: 15,
    maxSurfaceSpeed: 120,
    notes: `Amorphous, 40% carbon fiber. Keep screw speed gentle to limit fiber breakage. MFR typical @ 337 °C / 6.6 kg. ${VERIFY}`,
  }),
  make('pmma', 'PMMA (acrylic)', [435, 500], [120, 175], [0.3, 0.7], {
    dryTemp: fToC(175),
    dryTime: { low: 3, high: 4 },
    maxMoisture: 0.05,
    maxResidence: 8,
    meltFlow: 6,
    maxRegrind: 15,
    maxSurfaceSpeed: 300,
    notes: `Amorphous, optical/shear sensitive. MFR typical @ 230 °C / 3.8 kg. ${VERIFY}`,
  }),
  make('pvc', 'PVC (rigid)', [355, 395], [85, 130], [0.2, 0.5], {
    dryTemp: fToC(150),
    dryTime: { low: 1, high: 2 },
    maxMoisture: 0.1,
    maxResidence: 4,
    meltFlow: 2,
    maxRegrind: 15,
    maxSurfaceSpeed: 150,
    notes: `Amorphous, heat/shear sensitive. Use low-compression screw and purge on shutdown. ${VERIFY}`,
  }),
  make('gpps', 'PS (general purpose)', [390, 480], [70, 140], [0.4, 0.7], {
    dryTemp: fToC(160),
    dryTime: { low: 1, high: 2 },
    maxMoisture: 0.1,
    maxResidence: 10,
    meltFlow: 10,
    maxRegrind: 25,
    maxSurfaceSpeed: 850,
    notes: `Amorphous. Low hygroscopicity; dry only if moisture/condensation is present. MFR typical @ 200 °C / 5 kg. ${VERIFY}`,
  }),
  make('hips', 'HIPS', [390, 480], [85, 140], [0.4, 0.7], {
    dryTemp: fToC(160),
    dryTime: { low: 1, high: 2 },
    maxMoisture: 0.1,
    maxResidence: 10,
    meltFlow: 8,
    maxRegrind: 25,
    maxSurfaceSpeed: 800,
    notes: `Amorphous. Low hygroscopicity; dry only if needed. MFR typical @ 200 °C / 5 kg. ${VERIFY}`,
  }),
  make('pp', 'PP (homopolymer)', [410, 480], [70, 140], [1.2, 2.0], {
    dryTemp: fToC(175),
    dryTime: { low: 1, high: 2 },
    maxMoisture: 0.1,
    maxResidence: 10,
    meltFlow: 12,
    maxRegrind: 25,
    maxSurfaceSpeed: 800,
    notes: `Semi-crystalline. Non-hygroscopic; drying usually unnecessary unless wet. MFR typical @ 230 °C / 2.16 kg. ${VERIFY}`,
  }),
  make('pp-co', 'PP (copolymer)', [395, 475], [70, 130], [1.0, 1.8], {
    dryTemp: fToC(175),
    dryTime: { low: 1, high: 2 },
    maxMoisture: 0.1,
    maxResidence: 10,
    meltFlow: 12,
    maxRegrind: 25,
    maxSurfaceSpeed: 800,
    notes: `Semi-crystalline. Non-hygroscopic; drying usually unnecessary unless wet. MFR typical @ 230 °C / 2.16 kg. ${VERIFY}`,
  }),
  make('pp-gf30', 'PP 30% glass', [435, 500], [105, 160], [0.2, 0.6], {
    dryTemp: fToC(175),
    dryTime: { low: 2, high: 3 },
    maxMoisture: 0.1,
    maxResidence: 8,
    meltFlow: 6,
    maxRegrind: 15,
    maxSurfaceSpeed: 150,
    notes: `Semi-crystalline, 30% glass fiber. Gentle back pressure/screw speed to protect fibers. MFR typical @ 230 °C / 2.16 kg. ${VERIFY}`,
  }),
  make('pp-talc20', 'PP 20% talc', [410, 480], [85, 140], [0.8, 1.2], {
    dryTemp: fToC(175),
    dryTime: { low: 1, high: 2 },
    maxMoisture: 0.1,
    maxResidence: 10,
    meltFlow: 10,
    maxRegrind: 20,
    maxSurfaceSpeed: 400,
    notes: `Semi-crystalline, 20% talc filled. MFR typical @ 230 °C / 2.16 kg. ${VERIFY}`,
  }),
  make('hdpe', 'HDPE', [400, 480], [60, 115], [1.5, 2.5], {
    dryTemp: fToC(160),
    dryTime: { low: 1, high: 2 },
    maxMoisture: 0.1,
    maxResidence: 12,
    meltFlow: 8,
    maxRegrind: 25,
    maxSurfaceSpeed: 750,
    notes: `Semi-crystalline. Non-hygroscopic; drying rarely needed. MFR typical @ 190 °C / 2.16 kg. ${VERIFY}`,
  }),
  make('ldpe', 'LDPE', [365, 455], [60, 115], [1.5, 2.5], {
    dryTemp: fToC(140),
    dryTime: { low: 1, high: 2 },
    maxMoisture: 0.1,
    maxResidence: 12,
    meltFlow: 10,
    maxRegrind: 25,
    maxSurfaceSpeed: 700,
    notes: `Semi-crystalline. Non-hygroscopic; drying rarely needed. MFR typical @ 190 °C / 2.16 kg. ${VERIFY}`,
  }),
  make('pa6', 'PA6 (nylon 6)', [465, 520], [140, 205], [0.8, 1.5], {
    dryTemp: fToC(175),
    dryTime: { low: 4, high: 6 },
    maxMoisture: 0.15,
    maxResidence: 6,
    meltFlow: 15,
    maxRegrind: 15,
    maxSurfaceSpeed: 300,
    notes: `Semi-crystalline, hygroscopic. Desiccant dry; avoid over-drying past ~0.05% or overheating. MFR typical @ 275 °C / 5 kg. ${VERIFY}`,
  }),
  make('pa66', 'PA66 (nylon 66)', [520, 570], [140, 205], [1.0, 1.8], {
    dryTemp: fToC(175),
    dryTime: { low: 4, high: 6 },
    maxMoisture: 0.15,
    maxResidence: 5,
    meltFlow: 15,
    maxRegrind: 15,
    maxSurfaceSpeed: 300,
    notes: `Semi-crystalline, hygroscopic. Desiccant dry. MFR typical @ 275 °C / 5 kg. ${VERIFY}`,
  }),
  make('pa66-gf30', 'PA66 30% glass', [525, 580], [175, 220], [0.2, 0.8], {
    dryTemp: fToC(175),
    dryTime: { low: 4, high: 6 },
    maxMoisture: 0.15,
    maxResidence: 5,
    meltFlow: 8,
    maxRegrind: 15,
    maxSurfaceSpeed: 150,
    notes: `Semi-crystalline, 30% glass fiber. Keep screw speed/back pressure gentle to preserve fiber length. ${VERIFY}`,
  }),
  make('pbt', 'PBT', [465, 520], [120, 195], [1.4, 2.0], {
    dryTemp: fToC(250),
    dryTime: { low: 3, high: 4 },
    maxMoisture: 0.04,
    maxResidence: 6,
    meltFlow: 20,
    maxRegrind: 15,
    maxSurfaceSpeed: 300,
    notes: `Semi-crystalline, moisture sensitive at melt temp. Desiccant dry. MFR typical @ 250 °C / 2.16 kg. ${VERIFY}`,
  }),
  make('pbt-gf30', 'PBT 30% glass', [475, 525], [140, 205], [0.2, 0.8], {
    dryTemp: fToC(250),
    dryTime: { low: 3, high: 4 },
    maxMoisture: 0.04,
    maxResidence: 6,
    meltFlow: 12,
    maxRegrind: 15,
    maxSurfaceSpeed: 150,
    notes: `Semi-crystalline, 30% glass fiber. Desiccant dry. MFR typical @ 250 °C / 2.16 kg. ${VERIFY}`,
  }),
  make('pom', 'POM (acetal)', [375, 420], [160, 220], [1.7, 2.4], {
    dryTemp: fToC(180),
    dryTime: { low: 2, high: 3 },
    maxMoisture: 0.1,
    maxResidence: 5,
    meltFlow: 9,
    maxRegrind: 15,
    maxSurfaceSpeed: 300,
    notes: `Semi-crystalline. Never exceed melt temp or residence limits (formaldehyde evolution); purge thoroughly. MFR typical @ 190 °C / 2.16 kg. ${VERIFY}`,
  }),
  make('peek', 'PEEK', [690, 755], [320, 390], [0.9, 1.3], {
    dryTemp: fToC(300),
    dryTime: { low: 3, high: 4 },
    maxMoisture: 0.02,
    maxResidence: 6,
    meltFlow: 10,
    maxRegrind: 15,
    maxSurfaceSpeed: 200,
    notes: `Semi-crystalline, high-temp. Desiccant dry. Keep mold hot to achieve crystallinity. ${VERIFY}`,
  }),
  make('lcp-cf30', 'LCP 30% carbon fiber', [610, 660], [175, 250], [0.05, 0.25], {
    dryTemp: fToC(300),
    dryTime: { low: 4, high: 6 },
    maxMoisture: 0.02,
    maxResidence: 5,
    meltFlow: 15,
    maxRegrind: 15,
    maxSurfaceSpeed: 120,
    notes: `Semi-crystalline, 30% carbon fiber, very low viscosity/shrinkage. Highly anisotropic. ${VERIFY}`,
  }),
  make('tpe', 'TPE (TPV, ~60 Shore A)', [365, 420], [70, 120], [1.0, 2.0], {
    dryTemp: fToC(180),
    dryTime: { low: 2, high: 3 },
    maxMoisture: 0.08,
    maxResidence: 8,
    meltFlow: 10,
    maxRegrind: 20,
    maxSurfaceSpeed: 250,
    notes: `Semi-crystalline/elastomer blend (~60 Shore A). Avoid over-packing and excessive shear. ${VERIFY}`,
  }),
  make('tpu', 'TPU (~90 Shore A)', [375, 430], [70, 120], [0.8, 1.5], {
    dryTemp: fToC(195),
    dryTime: { low: 2, high: 4 },
    maxMoisture: 0.05,
    maxResidence: 6,
    meltFlow: 15,
    maxRegrind: 15,
    maxSurfaceSpeed: 200,
    notes: `Semi-crystalline/elastomer (~90 Shore A), moisture sensitive. Desiccant dry. ${VERIFY}`,
  }),
]

/** Ready-to-store SavedMaterial entries with deterministic IDs so "Restore defaults" works cleanly. */
export function defaultSavedMaterials(): SavedMaterial[] {
  return DEFAULT_MATERIAL_SPECS.map((s) => ({
    id: s.id,
    updatedAt: DEFAULT_TIMESTAMP,
    material: structuredClone(s.material),
  }))
}

export const DEFAULT_MATERIAL_IDS = new Set(DEFAULT_MATERIAL_SPECS.map((s) => s.id))
