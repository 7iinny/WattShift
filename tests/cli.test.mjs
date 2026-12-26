import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const example = (name) => JSON.parse(readFileSync(join(root, 'examples', name + '.json'), 'utf8'))

// Exercise the public process boundary. Stdout must stay directly pipeable.
function cli(args = [], input = '', expected = 0) {
  // Early Node 24 builds emit an experimental warning for TypeScript modules.
  const command = ['--disable-warning=ExperimentalWarning', 'scripts/solve.mjs', ...args]
  const result = spawnSync(process.execPath, command, {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30_000,
    maxBuffer: 10 * 1024 * 1024,
    input: typeof input === 'string' ? input : JSON.stringify(input),
  })
  assert.ifError(result.error)
  assert.equal(result.status, expected, args.join(' ') + '\n' + result.stderr)
  if (expected === 0) {
    assert.equal(result.stderr, '')
    return result.stdout
  }
  assert.equal(result.stdout, '')
  assert.match(result.stderr, /--help/)
  assert.doesNotMatch(result.stderr, /\n\s+at /)
  return result.stderr
}

test('default result, example file and a changed objective agree on the same work', () => {
  const { version, study, solution } = JSON.parse(cli())
  assert.equal(version, 1)
  assert.deepEqual(study, example('studio'))
  assert.equal(solution.combinations, 810)
  assert.equal(solution.feasible, 794)
  const plan = solution.plans.joint
  assert.deepEqual(plan.starts, [2, 11, 21])
  assert.equal(plan.cost.toFixed(2), '1091.97')
  assert.equal(
    plan.jobLoad.reduce((x, y) => x + y),
    619,
  )
  const later = solution.byStart[0][4]
  assert.equal(later.cost, plan.cost)
  assert.equal((plan.emissions - later.emissions).toFixed(2), '15.30')
  assert.deepEqual(solution.frontier[0], later)

  const changed = JSON.parse(
    cli(['examples/studio.json', '--objective', 'blended', '--carbon-price', '260']),
  )
  const joint = changed.solution.plans.joint
  assert.deepEqual(joint.starts, [4, 11, 21])
  assert.equal(joint.score.toFixed(2), '1337.62')
  assert.equal(joint.cost.toFixed(2), '1091.97')
  assert.equal(
    joint.jobLoad.reduce((x, y) => x + y),
    619,
  )
})

test('stdin re-solves an old result with overrides, dropping unrecognized data', () => {
  const study = example('studio')
  const old = { version: 1, study, solution: { plans: { joint: { starts: [0, 0, 0], cost: -1 } } } }
  study.jobs[1].name = '实验任务 Ω'
  study.jobs[1].note = 'do not copy'
  const report = JSON.parse(cli(['-', '--objective', 'carbon', '--carbon-price', '0'], old))
  assert.equal(report.study.jobs[1].name, '实验任务 Ω')
  assert.ok(!('note' in report.study.jobs[1]))
  assert.equal(report.study.carbonPrice, 0)
  assert.equal(report.study.objective, 'carbon')
  const joint = report.solution.plans.joint
  assert.deepEqual(joint.starts, [10, 10, 14])
  assert.equal(joint.emissions.toFixed(2), '761.77')
  assert.equal(joint.score, joint.emissions)
})

test('CSV input with a Unicode path keeps preset jobs and replaces the hourly factors', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'WattShift-'))
  const file = join(dir, '逐时 试算.CSV')
  const rows = Array.from({ length: 24 }, (_, h) => [h, 0, 0, 0.25, 0.2].join(','))
  writeFileSync(file, '\ufeffhour,load_kw,pv_kw,price,kg_co2e_per_kwh\r\n' + rows.join('\r\n'))
  t.after(() => {
    unlinkSync(file)
    rmdirSync(dir)
  })
  const { study, solution } = JSON.parse(cli([file, '--preset', 'park']))
  assert.deepEqual(study.jobs, example('park').jobs)
  assert.equal(solution.plans.joint.cost, 65)
  assert.equal(solution.plans.joint.emissions, 52)
  writeFileSync(file, rows.map((_, h) => h + ';100;0;0,4').join('\n'))
  assert.match(cli([file], '', 2), /delimiter|decimal/)
})

test('hourly CSV follows the chosen plan and the scan covers every job-hour pair', () => {
  const lines = cli(['--csv', '--plan', 'shift']).trim().split(/\r?\n/)
  assert.equal(lines.length, 25)
  const fields = lines.shift().split(',')
  const column = (name) => lines.map((row) => Number(row.split(',')[fields.indexOf(name)]))
  assert.ok(column('charge_kw').every((q) => q === 0))
  assert.equal(
    column('cost_cny')
      .reduce((x, y) => x + y)
      .toFixed(2),
    '1263.53',
  )
  const [header, ...scan] = cli(['--scan']).trim().split(/\r?\n/)
  assert.match(header, /job_1_start,job_2_start,job_3_start$/)
  assert.equal(scan.length, 72)
  assert.equal(new Set(scan.map((row) => row.split(',').slice(0, 2).join(','))).size, 72)
  assert.match(scan[24 + 11], /^2,11,16,1,.*?,2,11,21$/)
})

test('single-job export stays flexible, replay locks the selected one-based job and carries the strategy', () => {
  const one = JSON.parse(cli(['--lab', '2']))
  const fixed = JSON.parse(cli(['--replay', '2', '--plan', 'immediate']))
  assert.equal(one.version, 1)
  assert.equal(one.strategy, 'optimal')
  assert.deepEqual(one.task, { power: 65, earliest: 8, deadline: 21, duration: 5 })
  assert.deepEqual(fixed.task, { power: 65, earliest: 8, deadline: 13, duration: 5 })
  assert.equal(fixed.strategy, 'baseline')
  assert.equal(one.lab.hours[2].load, 30)
  assert.equal(fixed.lab.hours[2].load, 75)
  assert.equal(fixed.lab.hours[13].load, 142)
  const roundTrip = JSON.parse(cli(['-'], fixed))
  assert.deepEqual(roundTrip.solution.plans.immediate.starts, [8])
  assert.equal(roundTrip.solution.plans.immediate.cost.toFixed(2), '1318.27')
})

test('help, option conflicts and malformed inputs have a predictable process contract', () => {
  assert.match(cli(['--help']), /--objective/)
  for (const args of [
    ['--unknown'],
    ['--objective'],
    ['--csv', '--csv'],
    ['--scan', '--csv'],
    ['--plan', 'joint'],
    ['--preset', 'park', '-'],
    ['--carbon-price', 'NaN'],
    ['--objective', 'peak'],
    ['--preset', 'park', '--replay', '0'],
  ]) {
    cli(args, '', 2)
  }
  assert.match(cli(['-'], '{', 2), /JSON/)
  const study = example('studio')
  for (const [i, job] of study.jobs.entries()) job.fixed = [11, 11, 13][i]
  assert.match(cli(['-'], study, 2), /parallel/)
})
