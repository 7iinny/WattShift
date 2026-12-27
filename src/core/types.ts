import type { Scenario, Task, Simulation } from './eslab/types.ts'
import type { ReplayContext } from './replayContext.ts'
export type { Scenario, Task, Simulation, Summary, Battery, Hour, Row } from './eslab/types.ts'

export type Objective = 'cost' | 'carbon' | 'blended'
export interface Job extends Task {
  id: string
  name: string
  /** Omit or use null for flexible jobs. */
  fixed?: number | null
}

export interface Study {
  scenario: Scenario
  /** Synthetic or supplied hourly import factors, kg CO₂e per kWh. */
  intensity: number[]
  jobs: Job[]
  /** Limit on simultaneous jobs. May exceed the number of jobs. */
  parallel: number
  objective: Objective
  /** CNY per tonne of CO₂e. */
  carbonPrice: number
  /** Original group settings survive a replan, but never affect the solver. */
  packReplay?: ReplayContext
  /** Hourly AC import ceilings at the site meter, before feeder losses (kW). */
  importCaps?: number[]
}

export interface Candidate {
  /** Start hours in input job order. */
  starts: number[]
  /** Total electricity and battery wear in CNY. */
  cost: number
  /** Operational grid imports in kg CO₂e. */
  emissions: number
  /** Value of the active objective. */
  score: number
  peak: number
}

export interface Plan extends Candidate {
  /** Present in a limited study. Unconstrained comparisons are marked false. */
  importCapsApplied?: boolean
  simulation: Simulation
  /** Total flexible demand, hourly kW. */
  jobLoad: number[]
}

export type PlanKey = 'immediate' | 'shift' | 'battery' | 'joint'
export interface Solution {
  plans: Record<PlanKey, Plan>
  /** Number of combinations before and after concurrency and joint import constraints. */
  combinations: number
  feasible: number
  /** [job index][0..23] best conditional plan, null for an infeasible start. */
  byStart: (Candidate | null)[][]
  /** Nondominated cost/emissions pairs among schedules dispatched for the active objective only. */
  frontier: Candidate[]
}
