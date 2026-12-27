import { simulate } from './eslab/engine.ts'
import type { Plan, Study } from './types.ts'

/** Compile a study's objective once. Monetary reporting always uses the real tariff. */
export function dispatcher(study: Study) {
  const { scenario, jobs, intensity, objective, carbonPrice } = study
  const { hours, battery } = scenario
  const rates = hours.map(({ price }, t) => {
    if (objective === 'carbon') return intensity[t]
    if (objective === 'blended') return price + (carbonPrice * intensity[t]) / 1000
    return price
  })
  const dispatchBattery = objective === 'carbon' ? { ...battery, wear: 0 } : battery

  function plan(starts: number[], storage: boolean): Plan {
    const jobLoad = Array<number>(24).fill(0)
    for (let i = 0; i < jobs.length; i++) {
      const end = starts[i] + jobs[i].duration
      for (let t = starts[i]; t < end; t++) jobLoad[t] += jobs[i].power
    }
    const demand = hours.map(({ load, pv }, t) => ({
      load: load + jobLoad[t],
      pv,
      price: rates[t],
    }))
    const simulation = simulate(
      { hours: demand, battery: dispatchBattery },
      storage ? 'optimal' : 'baseline',
      study.importCaps,
    )

    // Only the fresh simulation is repriced. Never treat kg or a carbon adder as a bill.
    let emissions = 0
    let bill = 0
    for (const row of simulation.rows) {
      row.price = hours[row.hour].price
      row.cost = row.grid * row.price + row.discharge * battery.wear
      bill += row.grid * row.price
      emissions += row.grid * intensity[row.hour]
    }
    const { summary } = simulation
    summary.bill = bill
    summary.degradation = summary.discharge * battery.wear
    summary.cost = bill + summary.degradation
    const { cost, peak } = summary
    let score = cost
    if (objective === 'carbon') score = emissions
    if (objective === 'blended') score += (carbonPrice * emissions) / 1000
    return {
      starts: starts.slice(),
      cost,
      emissions,
      score,
      peak,
      jobLoad,
      simulation,
      ...(study.importCaps ? { importCapsApplied: true } : {}),
    }
  }

  // Enumeration visits starts lexicographically. Keep the incumbent on a numerical tie.
  // The second term covers cancellation of nearly equal load and PV, even at zero cost.
  function better(next: Plan, best: Plan): boolean {
    const gain = best.score - next.score
    if (gain <= 0) return false
    let tolerance = 32 * Number.EPSILON * best.score
    for (const a of next.simulation.rows) {
      const b = best.simulation.rows[a.hour]
      if (a.grid !== b.grid) {
        const scale = Math.max(a.load, b.load, a.charge, b.charge)
        tolerance += 4 * Number.EPSILON * rates[a.hour] * scale
      }
    }
    return gain > tolerance
  }
  return { plan, better }
}
