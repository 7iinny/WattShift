import { dispatcher } from './dispatch.ts'
import { evaluate, PlannerError, solve, validateStudy } from './planner.ts'
import type { Candidate, Study } from './types.ts'

export const factors = [0, 0.5, 0.8, 1, 1.2, 1.5]

export interface Sensitivity {
  factor: number
  /** Total realized PV generation in kWh before curtailment. */
  pv: number
  committed: Candidate
  flexible: Candidate
  /** Loss from keeping starts, measured in the active objective's units. */
  penalty: number
}

export class PVLimitError extends RangeError {
  readonly code = 'pv-limit'
  readonly hour: number

  constructor(hour: number) {
    super(`Scaled PV exceeds 5,000,000 kW at hour ${hour}`)
    this.name = 'PVLimitError'
    this.hour = hour
  }
}

/** Scale the original forecast once. Return a detached study for reuse or export. */
export function scalePV(study: Study, factor: number): Study {
  if (!Number.isFinite(factor) || factor < 0 || factor > 1.5) {
    throw new PlannerError('invalid', 'PV factor must be between 0 and 1.5')
  }
  validateStudy(study)
  const hours = study.scenario.hours.map(({ load, pv, price }, h) => {
    const actual = factor * pv
    if (actual > 5e6) throw new PVLimitError(h)
    return { load, pv: actual, price }
  })
  return {
    ...study,
    scenario: { hours, battery: { ...study.scenario.battery } },
    jobs: study.jobs.map((job) => ({ ...job })),
    intensity: [...study.intensity],
    ...(study.importCaps ? { importCaps: [...study.importCaps] } : {}),
  }
}

function summary({ starts, cost, emissions, score, peak }: Candidate): Candidate {
  return { starts, cost, emissions, score, peak }
}

/** Pass the original joint starts. Only the PV realization changes between runs. */
export function sensitivity(study: Study, starts: number[], factor: number): Sensitivity {
  const actual = scalePV(study, factor)
  // Both schedules get the same full-day PV information. Job windows, manual
  // locks and concurrency remain in force even when starts are re-optimized.
  const committed = evaluate(actual, starts)
  const flexible = solve(actual).plans.joint
  const pv = actual.scenario.hours.reduce((total, h) => total + h.pv, 0)
  // Reuse the planner's numerical tie rule, including near-cancellation of PV and load.
  const penalty = dispatcher(actual).better(flexible, committed)
    ? committed.score - flexible.score
    : 0
  return { factor, pv, committed: summary(committed), flexible: summary(flexible), penalty }
}
