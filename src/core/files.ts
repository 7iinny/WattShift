import type { Study, Job, Plan, Solution, PlanKey, Scenario, Hour, Task, Battery } from './types.ts'
import { validateStudy, evaluate } from './planner.ts'
import { syntheticFactors, siteHours } from './presets.ts'
import { parseContext } from './replayContext.ts'

export type Translator = (zh: string, en: string) => string
const english: Translator = (_, en) => en
export const planKeys: PlanKey[] = ['immediate', 'shift', 'battery', 'joint']
export const csvLimit = 1_048_576
export const jsonLimit = 8_388_608
export type Dataset = {
  study: Study
  sender?: 'replay' | 'scope'
  source: 'lab' | 'native' | 'result' | 'csv'
  inferred: boolean
}

/** A standalone v2 study fails closed in older WattShift versions. Never
 * attach this file marker to internal editable study state. */
export function studyFile(study: Study) {
  return study.importCaps ? { ...study, version: 2 as const } : study
}
const numeric = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const scaleAllowed = (x: number, k: number) => Math.abs(x * k - Math.round(x * k)) < 1e-8
const text = (s: unknown) =>
  typeof s === 'string' && !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(s)
const copyBattery = ({ capacity, power, minSoc, maxSoc, efficiency, wear }: Battery): Battery => ({
  capacity,
  power,
  minSoc,
  maxSoc,
  efficiency,
  wear,
})
const copyHours = (hours: Hour[], loadScale = 1, pvScale = 1): Hour[] =>
  hours.map(({ load, pv, price }) => ({ load: load * loadScale, pv: pv * pvScale, price }))

// Rebuild public records field by field, including after a postMessage transfer.
// Do not persist unrelated fields, metadata or old results from a supplied file.
function clean(raw: Study, t: Translator): Study {
  try {
    validateStudy(raw)
  } catch (err) {
    throw Error(
      t('场景参数无效，请核对时间窗口、功率、SOC 和单位。', 'Invalid study. ') +
        (err instanceof Error ? err.message : ''),
    )
  }
  const { scenario, intensity, parallel, objective, carbonPrice } = raw
  const jobs: Job[] = raw.jobs.map(({ id, name, earliest, deadline, power, duration, fixed }) => {
    if (!text(name) || !text(id) || id.length > 96)
      throw Error(t('任务名或编号含无效字符。', 'Invalid characters in job name or ID.'))
    return { id, name, earliest, deadline, power, duration, ...(fixed != null ? { fixed } : {}) }
  })
  let packReplay: Study['packReplay']
  if (raw.packReplay !== undefined) {
    try {
      packReplay = parseContext(raw.packReplay, scenario.battery)
    } catch {
      throw Error(
        t(
          'PackReplay 的组参数与调度条件不匹配。',
          'Invalid PackReplay group settings for this study.',
        ),
      )
    }
  }
  return {
    scenario: { hours: copyHours(scenario.hours), battery: copyBattery(scenario.battery) },
    intensity: [...intensity],
    jobs,
    parallel,
    objective,
    carbonPrice,
    ...(raw.importCaps ? { importCaps: [...raw.importCaps] } : {}),
    ...(packReplay ? { packReplay } : {}),
  }
}

/** Strip private job labels and omit unrelated branches of the full solver output. */
export function replayProfile(study: Study, solution: Solution) {
  const inputs = clean(study, english)
  inputs.jobs.forEach((job, i) => {
    job.id = 'job-' + (i + 1)
    job.name = 'Job ' + (i + 1)
  })
  const { starts, cost, simulation } = solution.plans.joint
  const rows = simulation.rows.map(({ hour, charge, discharge }) => ({ hour, charge, discharge }))
  return {
    version: inputs.importCaps ? 2 : 1,
    study: inputs,
    solution: {
      plans: {
        joint: {
          starts: [...starts],
          cost,
          simulation: { rows },
          ...(inputs.importCaps
            ? { importCapsApplied: solution.plans.joint.importCapsApplied }
            : {}),
        },
      },
    },
  }
}

function checkBattery(b: Battery, t: Translator) {
  if (
    !b ||
    ![b.capacity, b.power, b.minSoc, b.maxSoc, b.efficiency, b.wear].every(
      (x) => numeric(x) && x >= 0,
    ) ||
    !Number.isInteger(b.capacity) ||
    b.capacity > 1e4 ||
    !Number.isInteger(b.power) ||
    b.power > 5000 ||
    b.minSoc > b.maxSoc ||
    b.maxSoc > 1 ||
    !scaleAllowed(b.minSoc, 100) ||
    !scaleAllowed(b.maxSoc, 100) ||
    b.efficiency < 0.5 ||
    b.efficiency > 1 ||
    !scaleAllowed(b.efficiency, 1000) ||
    b.wear > 5 ||
    !scaleAllowed(b.wear, 100)
  )
    throw Error(
      t(
        '电池设置超出 EnergyStorageLab 的范围或精度。请先调整储能参数，或保留 WattShift 原始 JSON。',
        'Battery settings exceed EnergyStorageLab limits or precision. Edit the settings or use native JSON.',
      ),
    )
}

function fromLab(data: object, t: Translator): Study {
  const { version, lab, task, strategy } = data as {
    version: number
    lab: Scenario & { loadScale: number; pvScale: number; preset: number }
    task: Task
    strategy: string
  }
  if (
    version !== 1 ||
    !lab ||
    !Array.isArray(lab.hours) ||
    lab.hours.length !== 24 ||
    !Number.isInteger(lab.preset) ||
    lab.preset < 0 ||
    lab.preset > 4 ||
    !['optimal', 'baseline', 'solar', 'tou'].includes(strategy) ||
    ![lab.loadScale, lab.pvScale].every(
      (x) => numeric(x) && x >= 0 && x <= 3 && scaleAllowed(x, 100),
    ) ||
    !task ||
    !Number.isInteger(task.power) ||
    task.power <= 0 ||
    task.power > 5000
  )
    throw Error(
      t(
        '请使用 EnergyStorageLab v1 的可复现实验 JSON。',
        'Expected a valid EnergyStorageLab v1 profile.',
      ),
    )
  checkBattery(lab.battery, t)
  for (let h = 0; h < 24; h++) {
    const row = lab.hours[h]
    if (
      !row ||
      ![row.load, row.pv, row.price].every((x) => numeric(x) && x >= 0) ||
      row.load > 1e6 ||
      row.pv > 1e6 ||
      row.price > 1000
    )
      throw Error(t('逐时数据无效，小时 ', 'Invalid hourly data at hour ') + h)
  }
  const { earliest, deadline, power, duration } = task
  const scenario = { hours: copyHours(lab.hours, lab.loadScale, lab.pvScale), battery: lab.battery }
  return clean(
    {
      scenario,
      intensity: [...syntheticFactors],
      jobs: [{ id: 'imported', name: '导入任务', earliest, deadline, power, duration }],
      parallel: 1,
      objective: 'cost',
      carbonPrice: 260,
    },
    t,
  )
}

export function parseData(raw: unknown, t: Translator = english): Dataset {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw Error(t('需要一个 JSON 对象。', 'Expected a JSON object.'))
  const version = 'version' in raw ? raw.version : undefined
  const wrapped = 'study' in raw
  const input = wrapped ? raw.study : raw
  const tagged = (v: unknown): v is { importCaps: unknown } =>
    !!v && typeof v === 'object' && 'importCaps' in v
  const limited = tagged(input)
  // Version 1 and untagged input files predate meter limits. A mismatched
  // envelope must not quietly change which constraints the solver applies.
  if (
    (limited
      ? version !== 2 || !Array.isArray(input.importCaps)
      : version !== 1 && (wrapped || 'version' in raw)) ||
    (wrapped && tagged(raw)) ||
    ('lab' in raw && (wrapped || limited || tagged(raw.lab))) ||
    (!!input &&
      typeof input === 'object' &&
      (('scenario' in input && tagged(input.scenario)) ||
        (wrapped && 'version' in input && input.version !== version)))
  )
    throw Error(
      t(
        '文件版本与净购电上限不符。含限额请用 WattShift 1.2 或以上版本导出的 v2 JSON。',
        'Version and import ceilings do not match. Limited studies require v2 JSON from WattShift 1.2 or later.',
      ),
    )
  if ('lab' in raw) return { study: fromLab(raw, t), source: 'lab', inferred: true }
  if (wrapped) return { study: clean(raw.study as Study, t), source: 'result', inferred: false }
  return { study: clean(raw as Study, t), source: 'native', inferred: false }
}
export function parseJSON(content: string, t: Translator = english) {
  if (new TextEncoder().encode(content).length > jsonLimit)
    throw Error(t('JSON 不能超过 8 MiB。', 'JSON exceeds 8 MiB.'))
  let object: unknown
  try {
    object = JSON.parse(content.trim())
  } catch {
    throw Error(
      t('JSON 无法解析，请检查标点和括号。', 'Invalid JSON syntax. Check brackets and commas.'),
    )
  }
  return parseData(object, t)
}

const csvHeader = 'hour,load_kw,pv_kw,price,kg_co2e_per_kwh'
export function inputsCSV({ scenario, intensity }: Study) {
  return [
    csvHeader,
    ...scenario.hours.map((row, i) => [i, row.load, row.pv, row.price, intensity[i]].join(',')),
  ].join('\r\n')
}
export function parseCSV(content: string, current: Study, t: Translator = english): Dataset {
  if (new TextEncoder().encode(content).length > csvLimit)
    throw Error(t('CSV 不能超过 1 MiB。', 'CSV exceeds 1 MiB.'))
  const lines = content.trim().split(/\r?\n/)
  const separators = [',', '，', '\t', ';'].filter((c) => content.includes(c))
  if (separators.length !== 1)
    throw Error(
      t(
        '请全表使用同一种分隔符，小数请用点，数字不加千分位。',
        'Use one delimiter throughout, a decimal point and no thousands separators.',
      ),
    )
  const cols = (s: string) =>
    s.split(separators[0]).map((v) =>
      v
        .trim()
        .replace(/^"([^"]*)"$/, '$1')
        .trim(),
    )
  const first = cols(lines[0]).join(',').toLowerCase()
  const header = [
    csvHeader,
    csvHeader.split(',').slice(0, 4).join(','),
    'hour,load,pv,price',
    '小时,负荷,光伏,电价',
    '小时,负荷,光伏,电价,碳强度',
    '小时,基础负荷,光伏,购电价,碳强度',
    '小时,基础负荷,光伏,购电价',
  ].includes(first)
  if (header) lines.shift()
  const n = header ? first.split(',').length : cols(lines[0] || '').length
  if (lines.length !== 24 || ![4, 5].includes(n))
    throw Error(
      t(
        '需要按 0 至 23 点排列的 24 行及 4 或 5 列，请参考模板。',
        'Expected 24 rows in hour order and 4 or 5 columns. See the template.',
      ),
    )
  const intensity = [...current.intensity]
  const hours = lines.map((s, i) => {
    const [h, ...v] = cols(s)
    const numbers = v.map(Number)
    if (
      ![
        String(i),
        String(i).padStart(2, '0'),
        i + ':00',
        String(i).padStart(2, '0') + ':00',
        i + ':00:00',
        String(i).padStart(2, '0') + ':00:00',
      ].includes(h) ||
      v.length !== n - 1 ||
      !v.every((x) => /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(x)) ||
      numbers.some((x, k) => !numeric(x) || x < 0 || x > [5e6, 5e6, 1000, 10][k])
    )
      throw Error(
        t('请核对 CSV 第 ', 'Check CSV line ') +
          (i + 1 + Number(header)) +
          t(' 行的时间、数据与单位。', ' for hour, values and units.'),
      )
    const [load, pv, price, carbon] = numbers
    if (n === 5) intensity[i] = carbon
    return { load, pv, price }
  })
  return {
    study: clean({ ...current, intensity, scenario: { ...current.scenario, hours } }, t),
    source: 'csv',
    inferred: n === 4,
  }
}

export type Transfer = 'single' | 'replay'
export function labProfile(
  study: Study,
  index: number,
  mode: Transfer,
  starts: number[],
  t: Translator = english,
  storage = true,
) {
  const { scenario, jobs } = study
  const job = jobs[index]
  if (!job) throw Error(t('请选择一项任务。', 'Select a job.'))
  if (!Number.isInteger(job.power) || job.power > 5000)
    throw Error(
      t(
        '传入实验室的任务需要 1–5,000 kW 的整数功率。',
        'The lab requires integer job power from 1 to 5,000 kW.',
      ),
    )
  checkBattery(scenario.battery, t)
  const hours = copyHours(scenario.hours)
  const replay = mode === 'replay'
  // Only the task placement is transferred. The lab recalculates without caps.
  if (replay) evaluate({ ...study, importCaps: undefined }, starts, false)
  else validateStudy(study)
  if (replay)
    jobs.forEach((other, i) => {
      if (i !== index)
        for (let h = starts[i]; h < starts[i] + other.duration; h++) hours[h].load += other.power
    })
  // Keep effective profiles within the lab's 1,000,000 kW raw range via its scale fields.
  const scale = (key: 'load' | 'pv') =>
    Math.max(1, Math.ceil(Math.max(...hours.map((h) => h[key])) / 1e6))
  const loadScale = scale('load'),
    pvScale = scale('pv')
  if (loadScale > 3 || pvScale > 3)
    throw Error(
      t('逐时功率超出实验室支持的倍率范围。', 'Hourly power exceeds the lab scale limit.'),
    )
  const raw = copyHours(hours, 1 / loadScale, 1 / pvScale)
  const preset =
    [0, 1, 2, 3].find((site) =>
      siteHours(site).every(
        (r, h) => r.load === raw[h].load && r.pv === raw[h].pv && r.price === raw[h].price,
      ),
    ) ?? 4
  const locked = replay ? starts[index] : job.fixed
  const task: Task = {
    power: job.power,
    duration: job.duration,
    earliest: locked ?? job.earliest,
    deadline: locked == null ? job.deadline : locked + job.duration,
  }
  return {
    version: 1,
    lab: { preset, hours: raw, loadScale, pvScale, battery: copyBattery(scenario.battery) },
    task,
    strategy: replay && !storage ? 'baseline' : 'optimal',
    wattshift: { transfer: mode, jobCount: jobs.length },
  }
}

export function ledgerCSV(study: Study, plan: Plan) {
  const header = [
    'hour',
    'base_kw',
    ...study.jobs.map((_, i) => 'job_' + (i + 1) + '_kw'),
    'jobs_kw',
    'load_kw',
    'pv_kw',
    'grid_kw',
    'charge_kw',
    'discharge_kw',
    'curtailed_kw',
    'energy_end_kwh',
    'soc_end_fraction',
    'loss_kwh',
    'price_cny_kwh',
    'kg_co2e_per_kwh',
    'grid_kg_co2e',
    'bill_cny',
    'wear_cny',
    'cost_cny',
    ...(study.importCaps ? ['site_import_cap_kw', 'import_cap_applied'] : []),
  ]
  const rows = plan.simulation.rows.map((r) => {
    const h = r.hour
    return [
      h,
      study.scenario.hours[h].load,
      ...study.jobs.map((j, i) =>
        h >= plan.starts[i] && h < plan.starts[i] + j.duration ? j.power : 0,
      ),
      plan.jobLoad[h],
      r.load,
      r.pv,
      r.grid,
      r.charge,
      r.discharge,
      r.curtailed,
      r.energy,
      r.soc,
      r.loss,
      r.price,
      study.intensity[h],
      r.grid * study.intensity[h],
      r.grid * r.price,
      r.discharge * study.scenario.battery.wear,
      r.cost,
      ...(study.importCaps ? [study.importCaps[h], Number(!!plan.importCapsApplied)] : []),
    ]
  })
  return [header, ...rows].map((row) => row.join(',')).join('\r\n')
}
export const resultJSON = (study: Study, solution: Solution) =>
  JSON.stringify({ version: study.importCaps ? 2 : 1, study, solution })
export function scanCSV(study: Study, solution: Solution) {
  const fields = [
    'job_number',
    'start_hour',
    'end_hour',
    'feasible',
    'cost_cny',
    'kg_co2e',
    'peak_kw',
    'score',
    ...study.jobs.map((_, i) => 'job_' + (i + 1) + '_start'),
  ]
  return [
    fields,
    ...solution.byStart.flatMap((row, i) =>
      row.map((v, h) => [
        i + 1,
        h,
        h + study.jobs[i].duration > 24 ? '' : h + study.jobs[i].duration,
        v ? 1 : 0,
        v?.cost ?? '',
        v?.emissions ?? '',
        v?.peak ?? '',
        v?.score ?? '',
        ...(v?.starts ?? study.jobs.map(() => '')),
      ]),
    ),
  ]
    .map((r) => r.join(','))
    .join('\r\n')
}
