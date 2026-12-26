import type { Job, Study, Battery, Hour } from './types.ts'

// The four site profiles use the same synthetic day as EnergyStorageLab v1.1.0.
// This data and the reference engine are included under its MIT license.
const demand = [
  [
    36, 32, 30, 30, 33, 38, 55, 88, 115, 128, 132, 127, 102, 104, 121, 138, 144, 162, 155, 135, 111,
    82, 59, 44,
  ],
  [
    55, 50, 47, 44, 48, 59, 78, 104, 132, 142, 136, 151, 146, 118, 125, 144, 152, 169, 154, 148,
    157, 145, 105, 81,
  ],
  [
    138, 141, 129, 125, 125, 127, 134, 135, 148, 163, 167, 164, 157, 156, 162, 166, 164, 170, 172,
    176, 185, 178, 155, 142,
  ],
  [
    29, 28, 26, 24, 26, 32, 53, 68, 50, 46, 45, 46, 59, 61, 51, 48, 54, 76, 118, 141, 128, 110, 83,
    46,
  ],
]
const solar = [
  0, 0, 0, 0, 0, 0, 5, 26, 59, 107, 139, 167, 184, 176, 149, 106, 64, 27, 5, 0, 0, 0, 0, 0,
]
const tariff = [
  0.33, 0.33, 0.33, 0.33, 0.33, 0.33, 0.33, 0.33, 0.72, 0.72, 1.16, 1.16, 0.72, 0.72, 0.72, 0.72,
  0.72, 1.28, 1.28, 1.28, 1.28, 0.72, 0.72, 0.33,
]
// Study assumptions, not readings from a named grid. The high night-time values
// make it possible to discuss a trade-off between cost and import emissions.
export const syntheticFactors = [
  0.78, 0.77, 0.75, 0.74, 0.73, 0.68, 0.61, 0.54, 0.49, 0.4, 0.32, 0.27, 0.23, 0.22, 0.25, 0.34,
  0.41, 0.5, 0.62, 0.65, 0.61, 0.56, 0.62, 0.74,
]
export const defaultBattery: Battery = {
  capacity: 240,
  power: 80,
  efficiency: 0.9,
  wear: 0.12,
  minSoc: 0.1,
  maxSoc: 0.9,
}
export const defaultTask = { earliest: 8, deadline: 22, duration: 4, power: 65 }

export const siteHours = (site: number): Hour[] =>
  demand[site].map((load, i) => ({
    load,
    pv: Math.round(solar[i] * [1, 1.36, 0.45, 0.57][site]),
    price: tariff[i],
  }))

export const presets = ['studio', 'park', 'campus', 'cluster', 'residential'] as const
export type Preset = (typeof presets)[number]
export const siteIndex: Record<Preset, number> = {
  studio: 0,
  park: 0,
  campus: 1,
  cluster: 2,
  residential: 3,
}
export const jobNames: Record<string, [string, string]> = {
  train: ['光伏预测训练', 'PV forecast training'],
  render: ['三维渲染', '3D rendering'],
  flow: ['电池热仿真', 'Battery thermal model'],
  backup: ['数据归档', 'Data archive'],
  analysis: ['数据处理', 'Data processing'],
  imported: ['导入任务', 'Imported job'],
}
export function makeJob(
  id: string,
  earliest: number,
  deadline: number,
  duration: number,
  power: number,
): Job {
  return { id, name: jobNames[id][0], earliest, deadline, duration, power }
}
export function preset(key: Preset): Study {
  const scenario = { battery: { ...defaultBattery }, hours: siteHours(siteIndex[key]) }
  const study: Study = {
    scenario,
    intensity: [...syntheticFactors],
    parallel: 2,
    objective: 'cost',
    carbonPrice: 260,
    jobs: [],
  }
  switch (key) {
    case 'studio':
      study.jobs = [
        makeJob('train', 2, 15, 4, 45),
        makeJob('render', 8, 21, 5, 65),
        makeJob('flow', 13, 24, 3, 38),
      ]
      break
    case 'park':
    case 'residential':
      study.jobs = [{ id: 'render', name: jobNames.render[0], ...defaultTask }]
      study.parallel = 1
      break
    case 'campus':
      study.jobs = [makeJob('flow', 7, 18, 4, 48), makeJob('train', 8, 21, 5, 56)]
      study.parallel = 1
      break
    case 'cluster':
      study.jobs = [
        makeJob('train', 0, 22, 6, 82),
        makeJob('render', 5, 23, 3, 46),
        makeJob('backup', 15, 24, 2, 28),
      ]
      study.objective = 'carbon'
      break
  }
  return study
}
