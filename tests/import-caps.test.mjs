import { test } from 'node:test'
import assert from 'node:assert/strict'
import { evaluate, solve, validateStudy } from '../src/core/planner.ts'
import {
  parseData,
  parseJSON,
  replayProfile,
  resultJSON,
  ledgerCSV,
  studyFile,
} from '../src/core/files.ts'
import { preset } from '../src/core/presets.ts'
import { scalePV } from '../src/core/sensitivity.ts'

function example() {
  return {
    scenario: {
      hours: Array.from({ length: 24 }, () => ({ load: 0, pv: 0, price: 0 })),
      battery: { capacity: 4, power: 4, minSoc: 0, maxSoc: 1, efficiency: 1, wear: 0.1 },
    },
    intensity: Array(24).fill(0.5),
    parallel: 1,
    objective: 'cost',
    carbonPrice: 300,
    jobs: [{ id: 'local-id', name: 'local-name', duration: 1, power: 4, earliest: 1, deadline: 3 }],
    importCaps: Array(24).fill(0),
  }
}

test('tiny positive demand cannot pass a zero ceiling using nameplate roundoff', () => {
  const study = example()
  study.scenario.battery.capacity = 10000
  study.scenario.battery.power = 5000
  study.scenario.hours[0].load = 1e-13
  study.importCaps[1] = 4
  assert.throws(() => solve(study), { code: 'network' })
  assert.throws(() => evaluate(study, [1], false), { code: 'network' })
})

test('mandatory discharge may cost more and may not be undone by a later expensive hour', () => {
  const study = example()
  const { hours } = study.scenario
  study.jobs[0].fixed = 1
  hours[0].price = 3
  study.importCaps[0] = 4
  hours[2] = { load: 4, pv: 0, price: 10 }
  study.importCaps[2] = 4
  const result = solve(study)
  const p = result.plans.joint
  assert.equal(p.cost, 52.4)
  assert.equal(p.simulation.rows[0].charge, 4)
  assert.equal(p.simulation.rows[1].discharge, 4)
  assert.equal(p.simulation.rows[2].discharge, 0)
  assert.equal(result.plans.battery.simulation.rows[1].discharge, 0)
  assert.equal(p.importCapsApplied, true)
  for (const name of ['battery', 'immediate', 'shift'])
    assert.equal(result.plans[name].importCapsApplied, false)
  assert.throws(() => evaluate(study, [1], false), { code: 'network' })
  assert.ok(ledgerCSV(study, p).includes('site_import_cap_kw,import_cap_applied'))
  study.importCaps[0] = 3.99
  assert.throws(() => solve(study), { code: 'network' })
})

test('an earlier task can be infeasible even with storage, then a solar charge makes a later start feasible', () => {
  const s = example()
  s.scenario.hours[1].pv = 2
  s.importCaps[1] = 2
  s.scenario.hours[1].load = 1
  s.importCaps[2] = 1
  const x = solve(s)
  assert.equal(x.combinations, 2)
  assert.equal(x.feasible, 1)
  assert.equal(x.byStart[0][1], null)
  assert.deepEqual(x.plans.joint.starts, [2])
  assert.deepEqual(x.plans.immediate.starts, [1])
  assert.equal(x.frontier.length, 1)
  const rows = x.plans.joint.simulation.rows
  assert.equal(rows[1].charge, 3)
  assert.equal(rows[1].grid, 2)
  assert.equal(rows[2].discharge, 3)
  assert.throws(() => evaluate(s, [1]), { code: 'network' })
  s.scenario.battery.power = 2
  assert.throws(() => solve(s), { code: 'network' })
})

test('demand can be supplied through a zero-import hour without exceeding the AC charge ceiling', () => {
  const s = example()
  s.scenario.hours[0].pv = 4
  s.importCaps[1] = 100
  s.scenario.hours[1].load = 4
  s.scenario.hours[1].price = 10
  s.jobs[0].fixed = 2
  // The first discharge is profitable but all of it must be withheld.
  const rows = solve(s).plans.joint.simulation.rows
  assert.deepEqual(
    rows.slice(0, 3).map((r) => [r.charge, r.discharge, r.grid]),
    [
      [4, 0, 0],
      [0, 0, 4],
      [0, 4, 0],
    ],
  )
  s.scenario.battery.efficiency = 0.81
  s.importCaps[1] = 4
  assert.throws(() => solve(s), { code: 'network' })
})

test('limits survive results, anonymous profiles and scenarios, invalid arrays are rejected', () => {
  const s = example()
  s.importCaps[0] = 4
  const x = solve(s)
  const source = resultJSON(s, x)
  assert.equal(JSON.parse(source).version, 2)
  assert.deepEqual(parseJSON(source).study, s)
  const transfer = replayProfile(s, x)
  assert.equal(transfer.version, 2)
  assert.deepEqual(parseData(studyFile(s)).study, s)
  assert.equal(studyFile(s).version, 2)
  assert.equal(transfer.solution.plans.joint.importCapsApplied, true)
  assert.equal(JSON.stringify(transfer).includes('local-'), false)
  const scaled = scalePV(s, 1)
  for (const copy of [scaled, transfer.study]) {
    assert.deepEqual(copy.importCaps, s.importCaps)
    copy.importCaps[1] = 20
    assert.equal(s.importCaps[1], 0)
  }
  for (const a of [
    null,
    [],
    Array(24),
    ...[-1, Infinity, 1e9 + 1, null, '0'].map((v) => s.importCaps.with(7, v)),
  ]) {
    assert.throws(() => validateStudy({ ...s, importCaps: a }), { code: 'invalid' })
  }
  const p = preset('studio')
  const before = solve(p)
  p.importCaps = Array(24).fill(1e7)
  const after = solve(p)
  assert.deepEqual(after.byStart, before.byStart)
  assert.deepEqual(after.plans.joint.simulation, before.plans.joint.simulation)
})

test('versioned exchanges fail closed when ceilings are missing, misplaced or tagged as legacy', () => {
  const s = example()
  const noCaps = { ...s }
  delete noCaps.importCaps
  assert.equal(studyFile(noCaps).version, undefined)
  assert.deepEqual(parseData(noCaps).study, noCaps)
  assert.deepEqual(parseData({ ...noCaps, version: 1 }).study, noCaps)
  for (const input of [
    s,
    { ...s, version: 1 },
    { ...noCaps, version: 2 },
    { ...s, version: 2, importCaps: undefined },
    { version: 1, study: s },
    { version: 2, study: noCaps },
    { version: 1, study: noCaps, importCaps: s.importCaps },
    { version: 2, study: { ...s, version: 1 } },
    { ...noCaps, scenario: { ...noCaps.scenario, importCaps: s.importCaps } },
    { version: 1, lab: {}, importCaps: s.importCaps },
  ])
    assert.throws(() => parseData(input))
})

// Independent inventory enumeration. For these integer AC powers, 4 kWh
// deliverable capacity and r in {1, 1/2, 1/4}, every continuous optimum has
// a vertex on the 1/4 kWh inventory grid. This is a test-only oracle.
function reference(s, start) {
  const { battery: b, hours } = s.scenario
  let values = Array(17).fill(Infinity)
  values[0] = 0
  for (let h = 0; h < 24; h++) {
    const { load, pv, price } = hours[h]
    const demand = load + (h === start ? s.jobs[0].power : 0) - pv
    const next = Array(17).fill(Infinity)
    for (let origin = 0; origin < 17; origin++) {
      if (!Number.isFinite(values[origin])) continue
      for (let end = 0; end < 17; end++) {
        const diff = (end - origin) / 4
        const c = Math.max(0, diff) / b.efficiency
        const d = Math.max(0, -diff)
        if (c > b.power || d > Math.min(b.power, Math.max(0, demand))) continue
        const grid = Math.max(0, demand + c - d)
        if (grid > s.importCaps[h]) continue
        const bill = grid * price + d * b.wear
        const carbon = grid * s.intensity[h]
        const amount =
          s.objective === 'cost'
            ? bill
            : s.objective === 'carbon'
              ? carbon
              : bill + (carbon * s.carbonPrice) / 1000
        next[end] = Math.min(next[end], values[origin] + amount)
      }
    }
    values = next
  }
  return values[0]
}

test('seeded exhaustive inventory oracle checks cost, emissions, blended and infeasible start vectors', () => {
  let seed = 26266
  const rand = (n) => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return Math.floor((seed / 2 ** 32) * n)
  }
  let feasible = 0,
    impossible = 0
  for (let k = 0; k < 160; k++) {
    const s = example()
    s.jobs[0].power = 1 + rand(4)
    s.jobs[0].deadline = 6
    const b = s.scenario.battery
    b.efficiency = [1, 0.5, 0.25][rand(3)]
    b.power = 1 + rand(4)
    b.capacity = 4 / Math.sqrt(b.efficiency)
    b.wear = rand(4) / 4
    s.objective = ['cost', 'carbon', 'blended'][k % 3]
    for (let h = 0; h < 8; h++) {
      const load = rand(6),
        pv = rand(5)
      s.scenario.hours[h] = { load, pv, price: rand(8) / 4 }
      s.intensity[h] = rand(9) / 8
      s.importCaps[h] = Math.max(0, load - pv + rand(6) - 1)
    }
    const expected = Array.from({ length: 5 }, (_, i) => reference(s, i + 1))
    const best = Math.min(...expected)
    if (!Number.isFinite(best)) {
      impossible++
      assert.throws(() => solve(s), { code: 'network' })
      continue
    }
    feasible++
    const result = solve(s)
    const actual = result.plans.joint
    assert.ok(Math.abs(actual.score - best) < 1e-9, 'oracle case ' + k)
    assert.equal(result.feasible, expected.filter(Number.isFinite).length)
    for (const [i, v] of expected.entries()) {
      const entry = result.byStart[0][i + 1]
      if (!Number.isFinite(v)) assert.equal(entry, null)
      else assert.ok(Math.abs(entry.score - v) < 1e-9)
    }
    for (const r of actual.simulation.rows) assert.ok(r.grid <= s.importCaps[r.hour] + 1e-9)
  }
  assert.ok(feasible > 50 && impossible > 5)
})
