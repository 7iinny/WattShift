import { dispatcher } from './dispatch.ts'
import { validateScenario } from './eslab/engine.ts'
import { validateTask } from './eslab/wattshift.ts'
import type { Candidate, Job, Plan, Solution, Study } from './types.ts'

export const MAX_COMBINATIONS = 24_000
export const MIN_EFFICIENCY = 1e-8
type Failure = 'invalid' | 'parallel' | 'limit'

export class PlannerError extends Error {
  readonly code: Failure

  constructor(code: Failure, message: string) {
    super(message)
    this.name = 'PlannerError'
    this.code = code
  }
}

function invalid(message: string): never {
  throw new PlannerError('invalid', message)
}

function range(value: number, key: string, max: number) {
  if (!Number.isFinite(value) || value < 0 || value > max) {
    invalid(`${key} must be between 0 and ${max}`)
  }
}

function fits(job: Job, start: number) {
  return Number.isInteger(start) && start >= job.earliest && start + job.duration <= job.deadline
}

/** Structural and numerical validation. Concurrency and search size depend on the starts. */
export function validateStudy(study: Study): void {
  // Match the editor's 0.000001% floor. At subnormal efficiencies, recovering
  // AC charge from a rounded storage increment can create fictitious imports.
  const efficiency = study?.scenario?.battery?.efficiency
  if (
    efficiency !== undefined &&
    (!Number.isFinite(efficiency) || efficiency < MIN_EFFICIENCY || efficiency > 1)
  ) {
    invalid(`battery.efficiency must be between ${MIN_EFFICIENCY} and 1`)
  }
  try {
    validateScenario(study?.scenario)
  } catch (err) {
    invalid(err instanceof Error ? err.message : 'Invalid scenario')
  }
  const { scenario, intensity, jobs, parallel, objective, carbonPrice } = study
  if (!Array.isArray(intensity) || intensity.length !== 24) {
    invalid('intensity must contain 24 hourly values')
  }
  for (let h = 0; h < 24; h++) {
    const { load, pv, price } = scenario.hours[h]
    range(load, `hours[${h}].load`, 5e6)
    range(pv, `hours[${h}].pv`, 5e6)
    range(price, `hours[${h}].price`, 1000)
    range(intensity[h], `intensity[${h}]`, 10)
  }
  range(scenario.battery.capacity, 'battery.capacity', 10000)
  range(scenario.battery.power, 'battery.power', 5000)
  range(scenario.battery.wear, 'battery.wear', 1000)
  range(carbonPrice, 'carbonPrice', 1e6)
  if (!['cost', 'carbon', 'blended'].includes(objective)) {
    invalid('objective must be cost, carbon or blended')
  }
  if (!Number.isInteger(parallel) || parallel < 1 || parallel > 4) {
    invalid('parallel must be an integer from 1 to 4')
  }
  if (!Array.isArray(jobs) || jobs.length < 1 || jobs.length > 4) {
    invalid('jobs must contain 1 to 4 jobs')
  }
  const ids = new Set<string>()
  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i]
    if (typeof job?.id !== 'string' || !job.id.trim() || ids.has(job.id.trim())) {
      invalid(`jobs[${i}].id must be a nonempty unique string`)
    }
    ids.add(job.id.trim())
    if (typeof job.name !== 'string' || !job.name.trim() || Array.from(job.name).length > 40) {
      invalid(`jobs[${i}].name must contain 1 to 40 characters and cannot be blank`)
    }
    try {
      validateTask(job)
    } catch (err) {
      invalid(`jobs[${i}]: ${err instanceof Error ? err.message : 'Invalid job'}`)
    }
    range(job.power, `jobs[${i}].power`, 1e6)
    if (job.fixed != null && !fits(job, job.fixed)) {
      invalid(`jobs[${i}].fixed must be a whole start hour inside the job window`)
    }
  }
}

/** Evaluate a single legal placement, even when the full search would be too large. */
export function evaluate(study: Study, starts: number[], storage = true): Plan {
  validateStudy(study)
  if (typeof storage !== 'boolean') invalid('storage must be a boolean')
  if (!Array.isArray(starts) || starts.length !== study.jobs.length) {
    invalid('starts must contain one start hour per job')
  }
  const active = new Uint8Array(24)
  for (const [i, job] of study.jobs.entries()) {
    const start = starts[i]
    if (!fits(job, start) || (job.fixed != null && start !== job.fixed)) {
      invalid(`starts[${i}] violates the job window or fixed start`)
    }
    for (let h = start; h < start + job.duration; h++) {
      if (++active[h] > study.parallel) {
        throw new PlannerError('parallel', `Job concurrency exceeds ${study.parallel} at hour ${h}`)
      }
    }
  }
  return dispatcher(study).plan(starts, storage)
}

// Preflight the search before dispatching any batteries. A large Cartesian product
// can still fit the budget after pruning overlaps. Fixed jobs have just one option.
function enumerate({ jobs, parallel }: Study) {
  const windows = jobs.map((job) => [
    job.fixed ?? job.earliest,
    job.fixed ?? job.deadline - job.duration,
  ])
  const combinations = windows.reduce((n, [first, last]) => n * (last - first + 1), 1)
  const active = new Uint8Array(24)
  const starts: number[] = []
  const feasible: number[][] = []

  function visit(i: number) {
    if (i === jobs.length) {
      if (feasible.length === MAX_COMBINATIONS) {
        throw new PlannerError(
          'limit',
          `More than ${MAX_COMBINATIONS} feasible combinations. Narrow the windows or fix a start.`,
        )
      }
      feasible.push(starts.slice())
      return
    }
    const [first, last] = windows[i]
    for (let start = first; start <= last; start++) {
      const end = start + jobs[i].duration
      let h = start
      while (h < end && active[h] < parallel) h++
      if (h < end) continue
      starts[i] = start
      for (h = start; h < end; h++) active[h]++
      visit(i + 1)
      for (h = start; h < end; h++) active[h]--
    }
  }
  visit(0)
  if (!feasible.length) {
    throw new PlannerError(
      'parallel',
      'No schedule satisfies the parallel limit, windows and fixed starts',
    )
  }
  return { combinations, feasible }
}

function brief({ starts, cost, emissions, score, peak }: Plan): Candidate {
  return { starts, cost, emissions, score, peak }
}

// At a given cost the lowest-emissions candidate comes first. Stable sorting keeps
// the lexicographically first schedule for an identical cost/emissions pair.
function nondominated(points: Candidate[]) {
  points.sort((a, b) => a.cost - b.cost || a.emissions - b.emissions)
  const front: Candidate[] = []
  let lowest = Infinity
  for (const point of points) {
    if (point.emissions < lowest) {
      lowest = point.emissions
      front.push(point)
    }
  }
  return front
}

export function solve(study: Study): Solution {
  validateStudy(study)
  const { combinations, feasible } = enumerate(study)
  const { plan, better } = dispatcher(study)
  const conditional = study.jobs.map(() => Array<Plan | null>(24).fill(null))
  const points: Candidate[] = []
  const immediate = plan(feasible[0], false)
  const battery = plan(feasible[0], true)
  let shift = immediate
  let joint = battery
  for (const starts of feasible) {
    const idle = starts === feasible[0] ? immediate : plan(starts, false)
    const enabled = starts === feasible[0] ? battery : plan(starts, true)
    if (better(idle, shift)) shift = idle
    if (better(enabled, joint)) joint = enabled
    for (let i = 0; i < starts.length; i++) {
      const best = conditional[i][starts[i]]
      if (!best || better(enabled, best)) conditional[i][starts[i]] = enabled
    }
    points.push(brief(enabled))
  }
  return {
    plans: { immediate, shift, battery, joint },
    combinations,
    feasible: feasible.length,
    byStart: conditional.map((row) => row.map((item) => item && brief(item))),
    frontier: nondominated(points),
  }
}
