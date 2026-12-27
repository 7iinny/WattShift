import type { Row, Scenario, Simulation, Strategy, Summary } from './types.ts'

function nonnegative(value: number, name: string) {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a finite, nonnegative number`)
  }
}

export function validateScenario(s: Scenario): void {
  if (!Array.isArray(s?.hours) || s.hours.length !== 24) {
    throw new RangeError('hours must contain exactly 24 hourly records')
  }
  // Use indices so that sparse arrays cannot skip validation.
  for (let t = 0; t < s.hours.length; t++) {
    for (const key of ['load', 'pv', 'price'] as const) {
      nonnegative(s.hours[t]?.[key], `hours[${t}].${key}`)
    }
  }
  const b = s.battery
  for (const key of ['capacity', 'power', 'wear', 'efficiency', 'minSoc', 'maxSoc'] as const) {
    nonnegative(b?.[key], `battery.${key}`)
  }
  if (b.efficiency <= 0 || b.efficiency > 1) {
    throw new RangeError('battery.efficiency must be in (0, 1]')
  }
  if (b.maxSoc > 1 || b.minSoc > b.maxSoc) {
    throw new RangeError('battery must satisfy 0 <= minSoc <= maxSoc <= 1')
  }
}

// Signed changes in AC-deliverable kWh above the reserve. Charging c adds r*c,
// discharging d subtracts d. One signed change precludes simultaneous flows.
function heuristic(s: Scenario, usable: number, tou: boolean): number[] {
  const { power, efficiency: r, wear } = s.battery
  const prices = s.hours.map((h) => h.price)
  const low = Math.min(...prices)
  const high = Math.max(...prices)
  const buyAtLow = tou && cheaper(low, (high - wear) * r, wear * r)
  let stored = 0
  const changes = s.hours.map(({ load, pv, price }) => {
    const demand = Math.max(0, load - pv)
    const surplus = Math.max(0, pv - load)
    const mayDischarge = !tou || (price === high && price > wear)
    const discharge = mayDischarge ? Math.min(stored, demand, power) : 0
    const supply = buyAtLow && price === low ? power : Math.min(power, surplus)
    const delta = discharge > 0 ? -discharge : Math.min(Math.max(0, usable - stored), supply * r)
    stored += delta
    return delta
  })

  // Keep only charges needed by subsequent discharges. Working backwards
  // allows later PV to replace unnecessary purchases at an earlier low price.
  let needed = 0
  for (let t = changes.length - 1; t >= 0; t--) {
    if (changes[t] > 0) changes[t] = Math.min(changes[t], needed)
    needed -= changes[t]
  }
  return changes
}

// A net discharge value can be tiny after subtracting nearly equal tariffs
// and wear. Include the scaled wear in that comparison, without an absolute
// price floor that would hide profitable trades at small monetary scales.
function cheaper(a: number, b: number, scaledWear = 0): boolean {
  return b - a > 8 * Number.EPSILON * Math.max(Math.abs(a), Math.abs(b), scaledWear)
}

interface Segment {
  hour: number
  amount: number
  slope: number
  kind: 'defer' | 'solar' | 'grid'
}

// A deferred discharge costs no additional cycle. Among equal-cost charges
// prefer otherwise curtailed generation. All slopes are scaled by r.
const priority = { defer: 0, solar: 1, grid: 2 }

function compareSegments(a: Segment, b: Segment, scaledWear: number): number {
  // A deferred discharge is priced via multiplication, whereas a grid
  // charge uses the quoted tariff. Compare those on the same terms as a trade.
  if (a.kind === b.kind) return a.slope - b.slope
  if (cheaper(a.slope, b.slope, scaledWear)) return -1
  if (cheaper(b.slope, a.slope, scaledWear)) return 1
  return priority[a.kind] - priority[b.kind]
}

export class ImportLimitError extends RangeError {
  readonly code = 'network'
  constructor(hour: number) {
    super(`Import ceiling cannot be met at hour ${hour}`)
  }
}

function optimal(s: Scenario, usable: number, caps?: number[]): number[] {
  const { power, efficiency: r, wear } = s.battery
  const scaledWear = wear * r
  const changes = s.hours.map(() => 0)
  let curve: Segment[] = []

  for (const [hour, { load, pv, price }] of s.hours.entries()) {
    // curve is the slope list of the convex minimum cost vs. end inventory.
    // Its origin is a feasible plan ending empty. For a new demand, replace
    // the cheapest prior increments by discharge until marginal break-even.
    const net = Math.max(0, load - pv)
    const ceiling = caps?.[hour] ?? Infinity
    const required = Math.max(0, net - ceiling)
    // Scale roundoff to the requested discharge. A large nameplate must
    // never make an arbitrarily small unmet zero-import load look feasible.
    const tolerance = 64 * Number.EPSILON * required
    if (required > power + tolerance) throw new ImportLimitError(hour)
    let demand = Math.min(power, net)
    const value = (price - wear) * r
    for (const segment of curve) {
      // Even at a financial loss, spend the cheapest accessible inventory
      // until this hour's minimum discharge is covered. Beyond it, optimize
      // normally. Never offer mandatory output back to a later hour.
      const unmet = Math.max(0, required + changes[hour])
      const desired = cheaper(segment.slope, value, scaledWear) ? demand : Math.min(demand, unmet)
      if (!desired) break
      const used = Math.min(segment.amount, desired)
      // The tag recovers the optimal action while consuming the segment:
      // increase a prior charge or undo a cheaper prior discharge.
      changes[segment.hour] += used
      changes[hour] -= used
      demand -= used
      segment.amount -= used
    }

    // Merge remaining segments with the current hour's marginal actions.
    // In particular, today's discharge may move to a more valuable hour.
    const solar = Math.min(power, Math.max(0, pv - load))
    const optional = -changes[hour] - required
    if (optional < -tolerance) throw new ImportLimitError(hour)
    if (optional > 0) {
      curve.push({ hour, amount: optional, slope: value, kind: 'defer' })
    }
    if (solar > 0) curve.push({ hour, amount: solar * r, slope: 0, kind: 'solar' })
    const gridRoom = Math.min(power - solar, Math.max(0, ceiling - net))
    if (gridRoom > 0) {
      curve.push({ hour, amount: gridRoom * r, slope: price, kind: 'grid' })
    }
    curve.sort((a, b) => compareSegments(a, b, scaledWear))

    // Restrict the Bellman function to the battery's accessible capacity.
    let room = usable
    for (const segment of curve) {
      segment.amount = Math.min(room, segment.amount)
      room -= segment.amount
    }
    curve = curve.filter((segment) => segment.amount > 0)
  }
  // Unconsumed increments are optional inventory, so the plan ends empty.
  return changes
}

function summarize(rows: Row[], s: Scenario): Summary {
  const { capacity, efficiency, wear } = s.battery
  const totals: Summary = {
    bill: 0,
    degradation: 0,
    cost: 0,
    grid: 0,
    peak: 0,
    charge: 0,
    discharge: 0,
    loss: 0,
    curtailed: 0,
    pv: 0,
    load: 0,
    cycles: 0,
  }
  for (const row of rows) {
    totals.bill += row.grid * row.price
    totals.peak = Math.max(totals.peak, row.grid)
    for (const key of ['grid', 'charge', 'discharge', 'loss', 'curtailed', 'pv', 'load'] as const) {
      totals[key] += row[key]
    }
  }
  totals.degradation = totals.discharge * wear
  totals.cost = totals.bill + totals.degradation
  totals.cycles = capacity ? totals.discharge / Math.sqrt(efficiency) / capacity : 0
  if (!Object.values(totals).every(Number.isFinite)) {
    throw new RangeError('Scenario exceeds the supported numeric range')
  }
  return totals
}

function run(s: Scenario, strategy: Strategy, caps?: number[]): Simulation {
  const { capacity, power, efficiency, minSoc, maxSoc, wear } = s.battery
  const eta = Math.sqrt(efficiency)
  const usable = capacity * (maxSoc - minSoc) * eta
  let changes: number[]
  switch (strategy) {
    case 'baseline':
      changes = s.hours.map(() => 0)
      break
    case 'solar':
    case 'tou':
      changes = heuristic(s, usable, strategy === 'tou')
      break
    case 'optimal':
      changes = optimal(s, usable, caps)
      break
    default:
      throw new RangeError(`Unknown strategy: ${strategy}`)
  }

  let stored = 0
  let throughput = 0
  const rows = s.hours.map(({ load, pv, price }, hour): Row => {
    const delta = changes[hour]
    stored += delta
    throughput += Math.abs(delta)
    const tolerance = 64 * Number.EPSILON * throughput
    const last = hour === s.hours.length - 1
    if (
      stored < -tolerance ||
      stored > usable + tolerance ||
      (last && Math.abs(stored) > tolerance)
    ) {
      throw new Error('Dispatch violates the battery inventory bounds')
    }
    const end = last ? 0 : Math.max(0, Math.min(usable, stored))
    const energy = Math.min(capacity * maxSoc, capacity * minSoc + end / eta)
    const soc = capacity === 0 ? 0 : Math.min(maxSoc, minSoc + end / eta / capacity)
    const demand = Math.max(0, load - pv)
    const surplus = Math.max(0, pv - load)
    let charge = Math.min(power, Math.max(0, delta) / efficiency)
    // Avoid a spurious grid import after converting a PV-only increment back to AC.
    if (charge > surplus && !cheaper(surplus, charge)) charge = surplus
    const discharge = Math.min(power, demand, Math.max(0, -delta))
    const grid = demand - discharge + Math.max(0, charge - surplus)
    if (caps && grid > caps[hour] + 64 * Number.EPSILON * Math.max(demand, charge))
      throw new ImportLimitError(hour)
    const curtailed = Math.max(0, surplus - charge)
    const cost = grid * price + discharge * wear
    const loss = charge * (1 - eta) + discharge * (1 / eta - 1)
    return { hour, load, pv, price, grid, curtailed, charge, discharge, energy, soc, cost, loss }
  })
  return { strategy, rows, summary: summarize(rows, s) }
}

export function simulate(s: Scenario, strategy: Strategy, caps?: number[]): Simulation {
  validateScenario(s)
  if (caps !== undefined) {
    if (!Array.isArray(caps) || caps.length !== 24) throw new RangeError('Expected 24 import caps')
    for (let h = 0; h < 24; h++) nonnegative(caps[h], `importCaps[${h}]`)
  }
  return run(s, strategy, caps)
}

export function compare(s: Scenario): Record<Strategy, Simulation> {
  validateScenario(s)
  return {
    baseline: run(s, 'baseline'),
    solar: run(s, 'solar'),
    tou: run(s, 'tou'),
    optimal: run(s, 'optimal'),
  }
}
