// Compare actual sibling checkouts. No package installation, server or temporary files.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { labProfile, parseData, parseJSON, planKeys } from '../src/core/files.ts'
import { evaluate, solve } from '../src/core/planner.ts'
import { preset } from '../src/core/presets.ts'

const here = fileURLToPath(new URL('../', import.meta.url))
const labRoot = resolve(process.argv[2] ?? resolve(here, '../EnergyStorageLab'))
if (!existsSync(resolve(labRoot, 'src/lab.ts'))) {
  console.error('Usage: node verification/interop.mjs <path to EnergyStorageLab>')
  process.exit(2)
}
const load = (path) => import(pathToFileURL(resolve(labRoot, path)).href)
const lab = await load('src/lab.ts')
const { schedule } = await load('src/core/wattshift.ts')
const { scanStarts } = await load('src/core/sweep.ts')
assert.equal(
  typeof lab.validProfile,
  'function',
  'Use an EnergyStorageLab v1.2.0 checkout or later',
)
assert.deepEqual(planKeys, ['immediate', 'shift', 'battery', 'joint'])
const en = (_, s) => s
const policy = (key) => (key === 'immediate' || key === 'shift' ? 'baseline' : 'optimal')
const decode = (raw) => lab.validProfile(raw, en)
let maxCost = 0,
  maxPower = 0,
  hours = 0,
  starts = 0,
  replays = 0

function close(a, b, label) {
  const delta = Math.abs(a - b)
  const tolerance = 1e-8 + 128 * Number.EPSILON * Math.max(Math.abs(a), Math.abs(b))
  assert.ok(Number.isFinite(delta) && delta <= tolerance, `${label}: ${a} vs ${b}`)
  return delta
}

function match(plan, other, label) {
  maxCost = Math.max(maxCost, close(plan.cost, other.summary.cost, label + ' total cost'))
  assert.equal(other.rows.length, 24)
  for (const [h, row] of other.rows.entries()) {
    const original = plan.simulation.rows[h]
    assert.equal(row.hour, h)
    for (const field of ['load', 'grid', 'charge', 'discharge']) {
      maxPower = Math.max(maxPower, close(original[field], row[field], `${label} h=${h} ${field}`))
    }
    maxCost = Math.max(maxCost, close(original.cost, row.cost, `${label} h=${h} cost`))
    hours++
  }
}

// Verify all four single-job policies as well as every allowed fixed start.
for (let site = 0; site < 4; site++) {
  const profile = { version: 1, lab: lab.preset(site), task: lab.task, strategy: 'optimal' }
  const { study } = parseJSON(JSON.stringify(profile))
  assert.deepEqual(study.scenario, lab.effective(profile.lab))
  const solution = solve(study)
  const { plans } = solution
  const sent = labProfile(study, 0, 'single', plans.joint.starts)
  assert.deepEqual(sent.wattshift, { transfer: 'single', jobCount: 1 })
  assert.deepEqual(decode(sent), profile)
  for (const key of planKeys) {
    const job = { ...profile.task }
    if (key === 'immediate' || key === 'battery') job.deadline = job.earliest + job.duration
    const expected = schedule(study.scenario, job, policy(key))
    assert.equal(plans[key].starts[0], expected.start)
    match(plans[key], expected.simulation, `site ${site} ${key}`)
  }
  const cases = scanStarts(study.scenario, profile.task)
  assert.equal(solution.feasible, cases.length)
  for (const row of cases) {
    close(solution.byStart[0][row.start].cost, row.optimal.cost, 'conditional start')
    close(evaluate(study, [row.start], false).cost, row.baseline.cost, 'no storage')
    starts++
  }
}
assert.equal(starts, 44)
console.log(`PASS 4 lab profiles, 16 policies and ${starts} fixed starts`)

function replay(study, plan, index, strategy) {
  const raw = labProfile(study, index, 'replay', plan.starts, en, strategy === 'optimal')
  assert.deepEqual(raw.wattshift, { transfer: 'replay', jobCount: study.jobs.length })
  const p = decode(raw)
  assert.equal(p.strategy, strategy)
  assert.equal(p.task.earliest, plan.starts[index])
  assert.equal(p.task.deadline, p.task.earliest + study.jobs[index].duration)
  const result = schedule(lab.effective(p.lab), p.task, strategy)
  assert.equal(result.start, plan.starts[index])
  return result.simulation
}

// Every original job can serve as the single fixed job in the lab. All
// other loads must already be present at their actual scheduled hours.
function checkPlans(study, plans) {
  for (const key of planKeys) {
    for (const i of study.jobs.keys()) {
      const sim = replay(study, plans[key], i, policy(key))
      match(plans[key], sim, `${key} replay via job ${i + 1}`)
      replays++
    }
  }
}
for (const name of ['studio', 'campus', 'cluster']) {
  const study = preset(name)
  study.objective = 'cost'
  checkPlans(study, solve(study).plans)
}

// A locked midnight job, a touching 01:00 start and a job ending at 24:00.
const edge = preset('studio')
edge.parallel = 1
edge.jobs = [
  { ...edge.jobs[0], earliest: 0, deadline: 2, duration: 1, fixed: 0 },
  { ...edge.jobs[1], earliest: 0, deadline: 3, duration: 2 },
  { ...edge.jobs[2], earliest: 20, deadline: 24, duration: 1, fixed: 23 },
]
const serial = solve(edge)
assert.equal(serial.feasible, 1)
assert.deepEqual(serial.plans.joint.starts, [0, 1, 23])
assert.deepEqual(decode(labProfile(edge, 0, 'single', serial.plans.joint.starts)).task, {
  earliest: 0,
  deadline: 1,
  power: edge.jobs[0].power,
  duration: 1,
})
checkPlans(edge, serial.plans)
edge.jobs[1].fixed = 0
assert.throws(() => solve(edge), { code: 'parallel' })
edge.parallel = 2
const overlap = solve(edge)
assert.deepEqual(overlap.plans.joint.starts, [0, 0, 23])
checkPlans(edge, overlap.plans)

// Scale factors may be folded into the exported hours. Compare effective inputs.
for (const [loadScale, pvScale] of [
  [0, 0],
  [1.37, 0.82],
  [3, 3],
]) {
  const input = { ...lab.preset(), loadScale, pvScale }
  input.hours[0].load = 1e6
  input.hours[23].pv = 1e6
  const { study } = parseData({ version: 1, lab: input, task: lab.task, strategy: 'optimal' })
  const plan = solve(study).plans.joint
  const returned = decode(labProfile(study, 0, 'single', plan.starts))
  const effective = lab.effective(returned.lab)
  for (const [h, row] of lab.effective(input).hours.entries()) {
    for (const key of ['load', 'pv', 'price'])
      close(effective.hours[h][key], row[key], `scale ${h} ${key}`)
  }
  match(plan, schedule(effective, returned.task).simulation, 'scaled return')
}
const huge = preset('park')
huge.scenario.hours[0].load = 3000001
assert.throws(() => labProfile(huge, 0, 'single', [8]), /scale/)
const fractional = preset('park')
fractional.jobs[0].power = 0.5
assert.throws(() => labProfile(fractional, 0, 'single', [8]), /integer job power/)
console.log(`PASS ${replays} fixed-schedule replays, locks, concurrency and scale limits`)

// Verify both public CLIs, including the default three-job study, using pipes.
function cli(file, args = [], payload) {
  const input = payload === undefined ? undefined : JSON.stringify(payload)
  return JSON.parse(execFileSync(process.execPath, [file, ...args], { input, encoding: 'utf8' }))
}
const ws = resolve(here, 'scripts/solve.mjs')
const es = resolve(labRoot, 'scripts/run.mjs')
const exported = cli(es, ['--profile'])
const single = cli(ws, ['-', '--lab', '1'], exported)
assert.deepEqual(cli(es, ['-', '--profile'], single), exported)
const { solution } = cli(ws)
for (const key of planKeys) {
  const raw = cli(ws, ['--replay', '2', '--plan', key])
  assert.equal(raw.strategy, policy(key))
  const args = ['-', '--wattshift']
  if (policy(key) === 'baseline') args.push('--strategy', 'baseline')
  const received = cli(es, args, raw)
  assert.equal(received.start, solution.plans[key].starts[1])
  match(solution.plans[key], received.simulation, 'CLI ' + key)
}
console.log(
  `PASS both CLIs, ${hours} hourly rows. Max absolute difference: ${maxCost} CNY, ${maxPower} kW`,
)

// Carbon dispatch minimizes emissions. Only the schedule and load must survive.
const carbon = preset('cluster')
const original = solve(carbon).plans.joint
const priced = replay(carbon, original, 0, 'optimal')
for (const row of priced.rows)
  close(row.load, original.simulation.rows[row.hour].load, 'carbon replay load')
assert.ok(priced.summary.cost <= original.cost + 1e-8)
console.log(
  `Carbon example: ${original.cost.toFixed(2)} CNY, cost-based replay: ${priced.summary.cost.toFixed(2)} CNY`,
)
