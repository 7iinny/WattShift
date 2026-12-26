import assert from 'node:assert/strict'
import test from 'node:test'
import { schedule } from '../src/core/eslab/wattshift.ts'
import { preset } from '../src/core/presets.ts'
import {
  MAX_COMBINATIONS,
  MIN_EFFICIENCY,
  PlannerError,
  evaluate,
  solve,
  validateStudy,
} from '../src/core/planner.ts'

function job(id, changes = {}) {
  return { id, name: id, earliest: 0, deadline: 4, duration: 1, power: 1, ...changes }
}

function day(jobs = [job('A')]) {
  return {
    jobs,
    scenario: {
      hours: Array.from({ length: 24 }, () => ({ load: 0, pv: 0, price: 1 })),
      battery: { capacity: 2, power: 1, efficiency: 1, wear: 0, minSoc: 0, maxSoc: 1 },
    },
    intensity: Array(24).fill(0.5),
    objective: 'cost',
    parallel: 1,
    carbonPrice: 1000,
  }
}

const isError = (code) => (error) =>
  error instanceof PlannerError && error.code === code && error.message.length > 0

function close(actual, expected) {
  assert.ok(
    Math.abs(actual - expected) <= 1e-10 * Math.max(1, Math.abs(expected)),
    `expected ${expected}, got ${actual}`,
  )
}

function ledger(study, plan) {
  const { battery: b, hours } = study.scenario
  const eta = Math.sqrt(b.efficiency)
  let energy = b.minSoc * b.capacity
  let emissions = 0,
    cost = 0,
    peak = 0
  assert.equal(plan.simulation.rows.length, 24)
  assert.equal(plan.jobLoad.length, 24)
  for (const [t, r] of plan.simulation.rows.entries()) {
    const active = study.jobs.filter(
      (j, i) => plan.starts[i] <= t && t < plan.starts[i] + j.duration,
    )
    assert.ok(active.length <= study.parallel)
    close(
      plan.jobLoad[t],
      active.reduce((n, j) => n + j.power, 0),
    )
    assert.equal(r.hour, t)
    close(r.load, hours[t].load + plan.jobLoad[t])
    assert.equal(r.pv, hours[t].pv)
    assert.equal(r.price, hours[t].price)
    assert.ok([r.grid, r.charge, r.discharge, r.curtailed, r.loss].every((n) => n >= 0))
    assert.ok(r.discharge <= b.power && r.charge <= b.power)
    assert.equal(r.charge * r.discharge, 0)
    close(r.grid + r.pv + r.discharge, r.load + r.charge + r.curtailed)
    close(r.energy - energy, r.charge - r.discharge - r.loss)
    energy += eta * r.charge - r.discharge / eta
    close(r.energy, energy)
    close(r.soc, b.capacity ? energy / b.capacity : 0)
    assert.ok(energy >= b.minSoc * b.capacity - 1e-9 && energy <= b.maxSoc * b.capacity + 1e-9)
    close(r.cost, r.grid * hours[t].price + r.discharge * b.wear)
    cost += r.cost
    emissions += r.grid * study.intensity[t]
    peak = Math.max(peak, r.grid)
  }
  close(energy, b.minSoc * b.capacity)
  close(plan.cost, cost)
  close(plan.simulation.summary.cost, cost)
  close(plan.emissions, emissions)
  close(plan.peak, peak)
  const scores = { cost, carbon: emissions, blended: cost + (emissions * study.carbonPrice) / 1000 }
  close(plan.score, scores[study.objective])
}

test('EnergyStorageLab 1.1.0 industrial park: all four costs, starts and hourly ledgers', () => {
  const s = preset('park')
  const copy = structuredClone(s)
  const { plans, combinations, feasible, byStart } = solve(s)
  assert.equal(combinations, 11)
  assert.equal(feasible, 11)
  assert.equal(byStart[0].filter(Boolean).length, 11)
  for (const [key, start, total] of [
    ['immediate', 8, '1224.31'],
    ['shift', 11, '1090.07'],
    ['battery', 8, '946.09'],
    ['joint', 11, '918.51'],
  ]) {
    const plan = plans[key]
    assert.deepEqual(plan.starts, [start])
    assert.equal(plan.cost.toFixed(2), total)
    const flexible = key === 'joint' || key === 'shift'
    const task = { ...s.jobs[0], deadline: flexible ? 22 : 12 }
    const expected = schedule(
      s.scenario,
      task,
      key === 'joint' || key === 'battery' ? 'optimal' : 'baseline',
    )
    assert.deepEqual(plan.simulation, expected.simulation)
    ledger(s, plan)
  }
  assert.deepEqual(s, copy)
})

test('half-open windows, fixed zero, backtracking, touching jobs, and the last hour', () => {
  const s = day([
    job('A', { duration: 2 }),
    job('B', { fixed: 0 }),
    job('C', { earliest: 23, deadline: 24 }),
  ])
  const { plans, byStart, combinations, feasible } = solve(s)
  assert.equal(combinations, 3)
  assert.equal(feasible, 2)
  assert.ok(byStart.every((row) => row.length === 24))
  assert.equal(byStart[0][0], null)
  assert.deepEqual(byStart[0][2].starts, [2, 0, 23])
  assert.equal(byStart[1].filter(Boolean).length, 1)
  for (const plan of Object.values(plans)) {
    assert.deepEqual(plan.starts, [1, 0, 23])
    assert.equal(plan.jobLoad[23], 1)
    ledger(s, plan)
  }
  assert.throws(() => evaluate(s, [0, 0, 23]), isError('parallel'))
  assert.throws(() => evaluate(s, [0, 1, 23]), isError('invalid'))
  assert.equal(solve({ ...s, parallel: 2 }).plans.joint.jobLoad[0], 2)
  s.jobs[0].fixed = 0
  assert.throws(() => solve(s), isError('parallel'))
})

test('the three objectives select distinct starts; frontier retains all distinct trade-offs', () => {
  const s = day([job('a', { deadline: 6, fixed: null })])
  s.scenario.battery.capacity = 0
  const prices = [0.1, 0.35, 0.65, 0.35, 0.5, 0.65]
  prices.forEach((p, t) => {
    s.scenario.hours[t].price = p
  })
  s.intensity.splice(0, 6, 0.9, 0.45, 0.2, 0.45, 0.55, 0.35)
  for (const [objective, start, score] of [
    ['cost', 0, 0.1],
    ['carbon', 2, 0.2],
    ['blended', 1, 0.8],
  ]) {
    const result = solve({ ...s, objective })
    assert.deepEqual(result.plans.joint.starts, [start])
    close(result.plans.joint.score, score)
    assert.deepEqual(
      result.frontier.map((x) => x.starts[0]),
      [0, 1, 2],
    )
    ledger({ ...s, objective }, result.plans.joint)
  }
})

test('carbon-only dispatch can spend more; reporting keeps original prices and wear', () => {
  const s = day([job('a', { fixed: 1 })])
  s.scenario.battery.wear = 0.3
  s.scenario.hours[1].price = 0.2
  s.intensity.splice(0, 2, 0, 1)
  for (const [objective, carbonPrice, discharge, score] of [
    ['cost', 2000, 0, 0.2],
    ['carbon', 0, 1, 0],
    ['blended', 0, 0, 0.2],
    ['blended', 100, 0, 0.3],
    ['blended', 2000, 1, 1.3],
  ]) {
    const data = { ...s, objective, carbonPrice }
    const plan = evaluate(data, [1])
    const idle = evaluate(data, [1], false)
    assert.equal(plan.simulation.summary.discharge, discharge)
    assert.equal(plan.simulation.summary.degradation, discharge * 0.3)
    assert.equal(plan.simulation.summary.bill, discharge ? 1 : 0.2)
    assert.equal(plan.emissions, 1 - discharge)
    assert.equal(idle.emissions, 1)
    close(plan.score, score)
    ledger(data, plan)
    ledger(data, idle)
  }
})

test('zero power, zero capacity and a locked reserve keep the battery idle', () => {
  for (const patch of [{ capacity: 0 }, { power: 0 }, { maxSoc: 0.2 }]) {
    const s = day([job('a', { fixed: 1 })])
    Object.assign(s.scenario.battery, { minSoc: 0.2, ...patch })
    s.scenario.hours[0].pv = 7
    const { immediate, joint } = solve(s).plans
    assert.deepEqual(joint.simulation.rows, immediate.simulation.rows)
    assert.equal(joint.simulation.summary.curtailed, 7)
    ledger(s, joint)
  }
})

test('the efficiency floor prevents a rounded solar charge from buying grid energy', () => {
  const s = day([job('a', { fixed: 1 })])
  const b = s.scenario.battery
  b.capacity = 1
  s.scenario.hours[0].pv = 0.6
  for (const hour of s.scenario.hours) hour.price = 1000

  // A subnormal r can round 0.6 * r to r, recovering 1 kWh instead of 0.6.
  for (const efficiency of [Number.MIN_VALUE, 1e-315, 9.999999e-9, 0, 1.01]) {
    b.efficiency = efficiency
    assert.throws(() => solve(s), isError('invalid'))
    assert.throws(() => evaluate(s, [1]), isError('invalid'))
  }
  assert.equal(MIN_EFFICIENCY, 0.000001 / 100)
  b.efficiency = MIN_EFFICIENCY
  const { immediate, joint } = solve(s).plans
  assert.equal(joint.simulation.rows[0].grid, 0)
  close(joint.simulation.summary.charge, 0.6)
  close(joint.simulation.summary.discharge / MIN_EFFICIENCY, 0.6)
  close(immediate.cost - joint.cost, 1000 * 0.6 * MIN_EFFICIENCY)
  ledger(s, joint)
})

test('a cancelled decimal import does not move a job; real tiny price gaps still matter', () => {
  const s = day([job('a', { deadline: 2 })])
  s.scenario.battery.power = 0
  Object.assign(s.scenario.hours[0], { load: 0.14, pv: 1.14 })
  s.scenario.hours[1].pv = 1
  for (const objective of ['cost', 'carbon', 'blended']) {
    const { joint, shift } = solve({ ...s, objective }).plans
    assert.deepEqual(joint.starts, [0])
    assert.deepEqual(shift.starts, [0])
  }
  Object.assign(s.scenario.hours[0], { load: 0, pv: 0, price: 2e-16 })
  Object.assign(s.scenario.hours[1], { pv: 0, price: 1e-16 })
  assert.deepEqual(solve(s).plans.joint.starts, [1])
})

test('typed errors cover malformed studies, sparse arrays and invalid manual starts', () => {
  const s = day()
  for (const patch of [
    { jobs: [] },
    { jobs: new Array(2) },
    { jobs: [job('a'), job('a')] },
    { jobs: Array.from({ length: 5 }, (_, i) => job(String(i))) },
    { parallel: 0 },
    { parallel: 1.5 },
    { parallel: 5 },
    { objective: 'peak' },
    { intensity: [] },
    { intensity: new Array(24) },
    { intensity: Array(24).fill(11) },
    { carbonPrice: Infinity },
    { carbonPrice: -1 },
    { carbonPrice: 1e6 + 1 },
    { scenario: { ...s.scenario, hours: new Array(24) } },
    { scenario: { ...s.scenario, battery: { ...s.scenario.battery, efficiency: 0 } } },
  ])
    assert.throws(() => solve({ ...s, ...patch }), isError('invalid'))
  for (const changes of [
    { id: ' ' },
    { name: '' },
    { name: 'x'.repeat(41) },
    { earliest: -1 },
    { duration: 1.5 },
    { deadline: 25 },
    { power: 0 },
    { power: 1e6 + 1 },
    { fixed: 4 },
    { fixed: false },
    { fixed: NaN },
  ])
    assert.throws(() => validateStudy(day([job('a', changes)])), isError('invalid'))
  for (const starts of [null, [], [0, 1], [undefined], [4], new Array(1), [-1], [1.5]]) {
    assert.throws(() => evaluate(s, starts), isError('invalid'))
  }
  assert.throws(() => evaluate(s, [0], 1), isError('invalid'))
  const large = day([job('a', { power: 1e6, name: '🔋'.repeat(40) })])
  large.scenario.hours[0] = { load: 5e6, pv: 5e6, price: 1000 }
  assert.doesNotThrow(() => validateStudy(large))
  large.scenario.hours[0].pv++
  assert.throws(() => validateStudy(large), isError('invalid'))
})

test('limit applies after overlap pruning, includes 24,000, and does not block a manual plan', () => {
  const s = day([20, 20, 15, 4].map((deadline, i) => job(String(i), { deadline })))
  s.parallel = 4
  s.scenario.battery.capacity = 0
  assert.equal(MAX_COMBINATIONS, 24000)
  assert.equal(solve(s).feasible, MAX_COMBINATIONS)
  s.jobs[2].deadline = 16
  assert.throws(() => solve(s), isError('limit'))
  assert.doesNotThrow(() => evaluate(s, [0, 0, 0, 0]))
  s.parallel = 1
  const { combinations, feasible } = solve(s)
  assert.equal(combinations, 25600)
  assert.equal(feasible, 4 * 15 * 18 * 17)
})

// Independent small oracle. With unit efficiency and integer loads, PV, capacity
// and power, all breakpoints are integer. Test only the states 0, 1 and 2 kWh.
function referenceScore(s, net, storage) {
  let costs = storage ? [0, Infinity, Infinity] : [0]
  for (const [h, load] of net.entries()) {
    const next = costs.map(() => Infinity)
    for (const [from, prior] of costs.entries()) {
      for (const to of next.keys()) {
        const delta = to - from
        if (Math.abs(delta) > 1 || -delta > Math.max(0, load)) continue
        const imports = Math.max(0, load + delta)
        const cost =
          imports * s.scenario.hours[h].price + Math.max(0, -delta) * s.scenario.battery.wear
        const carbon = imports * s.intensity[h]
        const increment = { cost, carbon, blended: cost + (carbon * s.carbonPrice) / 1000 }
        next[to] = Math.min(next[to], prior + increment[s.objective])
      }
    }
    costs = next
  }
  return costs[0]
}

test('independent enumeration and tiny-state DP verify every conditional start in all objectives', () => {
  const s = day([
    job('a', { duration: 2 }),
    job('b', { earliest: 1, duration: 2, deadline: 6 }),
    job('c', { deadline: 5, power: 3 }),
  ])
  s.scenario.battery.wear = 0.25
  s.carbonPrice = 500
  for (let t = 0; t < 24; t++) {
    s.scenario.hours[t] = { price: ((t * 3) % 7) / 4, load: t % 3, pv: (t + 2) % 5 }
    s.intensity[t] = ((t * 5) % 9) / 8
  }
  for (s.parallel of [1, 2])
    for (s.objective of ['cost', 'carbon', 'blended']) {
      const allowed = []
      for (let a = 0; a <= 2; a++)
        for (let b = 1; b <= 4; b++)
          for (let c = 0; c <= 4; c++) {
            const active = (t) => [t === a || t === a + 1, t === b || t === b + 1, t === c]
            if (s.scenario.hours.some((_, t) => active(t).filter(Boolean).length > s.parallel))
              continue
            const net = s.scenario.hours.map(({ load, pv }, t) => {
              const [x, y, z] = active(t)
              return load - pv + Number(x) + Number(y) + 3 * Number(z)
            })
            allowed.push({
              starts: [a, b, c],
              idle: referenceScore(s, net, false),
              score: referenceScore(s, net, true),
            })
          }
      const result = solve(s)
      assert.equal(result.combinations, 60)
      assert.equal(result.feasible, allowed.length)
      assert.deepEqual(result.plans.immediate.starts, allowed[0].starts)
      assert.equal(result.plans.immediate.score, allowed[0].idle)
      assert.equal(result.plans.battery.score, allowed[0].score)
      assert.equal(result.plans.shift.score, Math.min(...allowed.map((x) => x.idle)))
      allowed.sort((a, b) => a.score - b.score)
      assert.equal(result.plans.joint.score, allowed[0].score)
      assert.deepEqual(result.plans.joint.starts, allowed[0].starts)
      for (const [i, row] of result.byStart.entries()) {
        for (const [hour, actual] of row.entries()) {
          const best = allowed.find((x) => x.starts[i] === hour)
          if (!best) assert.equal(actual, null)
          else {
            assert.deepEqual(actual.starts, best.starts)
            assert.equal(actual.score, best.score)
          }
        }
      }
      for (const plan of Object.values(result.plans)) ledger(s, plan)
    }
})
