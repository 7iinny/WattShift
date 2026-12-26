import { simulate, validateScenario } from './engine.ts'
import type { Scenario, ShiftResult, Strategy, Task } from './types.ts'

function lowerCost(trial: ShiftResult, best: ShiftResult): boolean {
  const saving = best.simulation.summary.cost - trial.simulation.summary.cost
  if (saving <= 0) return false
  // The bill itself covers summation error. Net imports can also round to a
  // tiny positive number when PV or discharge covers the whole load. Only
  // include intervals with different imports, and keep the local price scale.
  let tolerance = 32 * Number.EPSILON * best.simulation.summary.cost
  for (const row of best.simulation.rows) {
    const other = trial.simulation.rows[row.hour]
    if (row.grid === other.grid) continue
    const scale = Math.max(row.load, row.charge, other.load, other.charge)
    tolerance += 4 * Number.EPSILON * row.price * scale
  }
  return saving > tolerance
}

export function validateTask(task: Task): void {
  if (
    !Number.isInteger(task?.earliest) ||
    !Number.isInteger(task.deadline) ||
    !Number.isInteger(task.duration) ||
    task.earliest < 0 ||
    task.deadline > 24 ||
    task.duration < 1 ||
    task.earliest + task.duration > task.deadline
  ) {
    throw new RangeError(
      'Task requires integer hours with 0 <= earliest < earliest + duration <= deadline <= 24',
    )
  }
  if (!Number.isFinite(task.power) || task.power <= 0) {
    throw new RangeError('Task power must be finite and positive')
  }
}

/**
 * Schedule one non-interruptible load against the total cost of the full day.
 * The end of the time window is exclusive. Equal costs keep the earliest start.
 */
export function schedule(s: Scenario, task: Task, strategy: Strategy = 'optimal'): ShiftResult {
  validateScenario(s)
  validateTask(task)

  function candidate(start: number): ShiftResult {
    const hours = s.hours.map((hour, t) =>
      t >= start && t < start + task.duration ? { ...hour, load: hour.load + task.power } : hour,
    )
    return {
      start,
      task: { ...task },
      simulation: simulate({ hours, battery: s.battery }, strategy),
    }
  }

  let best = candidate(task.earliest)
  for (let start = task.earliest + 1; start + task.duration <= task.deadline; start++) {
    const next = candidate(start)
    if (lowerCost(next, best)) best = next
  }
  return best
}
