import assert from 'node:assert/strict'
import test from 'node:test'
import {
  csvLimit,
  jsonLimit,
  inputsCSV,
  labProfile,
  ledgerCSV,
  parseCSV,
  parseData,
  parseJSON,
  resultJSON,
  scanCSV,
} from '../src/core/files.ts'
import { solve } from '../src/core/planner.ts'
import { preset, syntheticFactors } from '../src/core/presets.ts'

// A hand-built v1 envelope keeps these tests independent of a second checkout.
function labInput() {
  const { scenario } = preset('park')
  return {
    version: 1,
    strategy: 'optimal',
    lab: { ...scenario, preset: 0, loadScale: 1, pvScale: 1 },
    task: { earliest: 8, deadline: 22, duration: 4, power: 65 },
  }
}

test('import rebuilds a clean, detached study and ignores stale results and nested metadata', () => {
  const clean = preset('cluster')
  clean.jobs[0].fixed = 0
  const raw = structuredClone(clean)
  const extra = JSON.parse('{"__proto__":{"extra":true},"note":"unrelated"}')
  for (const part of [
    raw,
    raw.jobs[0],
    raw.scenario,
    raw.scenario.battery,
    raw.scenario.hours[3],
  ]) {
    Object.defineProperties(part, Object.getOwnPropertyDescriptors(extra))
  }
  assert.deepEqual(parseJSON('\ufeff' + JSON.stringify(raw)), {
    source: 'native',
    inferred: false,
    study: clean,
  })
  const file = { version: 1, study: raw, solution: { plans: { joint: { cost: -1 } } } }
  const result = parseData(file)
  raw.jobs[0].name = 'edited'
  raw.intensity[0] = 10
  raw.scenario.hours[3].pv = 0.125
  raw.scenario.battery.wear = 1
  assert.deepEqual(result, { source: 'result', inferred: false, study: clean })
  assert.equal(result.study.extra, undefined)
  const exported = JSON.parse(resultJSON(result.study, solve(result.study)))
  assert.equal(exported.version, 1)
  assert.ok(exported.solution.plans.joint.cost >= 0)
  assert.deepEqual(exported.study, clean)
  assert.deepEqual(parseData(exported), result)
})

test('damaged envelopes, non-finite numbers and control characters are rejected', () => {
  for (const text of ['{', '[]', 'null', '{"version":2}', '{"version":1,"study":null}']) {
    assert.throws(() => parseJSON(text))
  }
  const study = preset('park')
  assert.throws(
    () => parseJSON(JSON.stringify(study).replace('"price":0.33', '"price":1e999')),
    /price/,
  )
  for (const patch of [{ name: 'A\u202eB' }, { id: 'two\nlines' }, { id: 'a'.repeat(97) }]) {
    assert.throws(() => parseData({ ...study, jobs: [{ ...study.jobs[0], ...patch }] }), /name|ID/)
  }
  assert.throws(() => parseJSON('{', (zh) => zh), /解析/)
})

test('file limits count UTF-8 bytes, including otherwise harmless whitespace', () => {
  const s = preset('park')
  for (const [body, bytes, read] of [
    [JSON.stringify(s), jsonLimit, parseJSON],
    [inputsCSV(s), csvLimit, (txt) => parseCSV(txt, s)],
  ]) {
    const padded = body + ' '.repeat(bytes - Buffer.byteLength(body))
    assert.deepEqual(read(padded).study, s)
    // Replacing a space by an ideographic space keeps the character count unchanged.
    assert.throws(() => read(padded.slice(0, -1) + '\u3000'), /MiB/)
  }
})

test('five-column CSV replaces the profile and factors, four columns retain the active factors', () => {
  const current = preset('cluster')
  current.intensity[0] = 0
  const before = structuredClone(current)
  const other = preset('park')
  other.scenario.hours[0] = { load: 5e6, pv: 5e6, price: 1000 }
  other.intensity[0] = 10
  other.intensity[1] = 1e-7
  const columns = inputsCSV(other)
  const imported = parseCSV('\ufeff' + columns, current)
  const { study } = imported
  assert.equal(imported.source, 'csv')
  assert.equal(imported.inferred, false)
  assert.deepEqual(study, {
    ...before,
    intensity: other.intensity,
    scenario: { ...before.scenario, hours: other.scenario.hours },
  })
  assert.equal(inputsCSV(study), columns)
  const rows = Array.from(
    { length: 24 },
    (_, h) => '"' + String(h).padStart(2, '0') + ':00";1.5e2;0;.36',
  )
  for (const content of [
    rows.join('\n'),
    '小时\t负荷\t光伏\t电价\n' + rows.join('\n').replaceAll(';', '\t'),
  ]) {
    const retained = parseCSV(content, current)
    assert.equal(retained.inferred, true)
    assert.deepEqual(retained.study.intensity, before.intensity)
    assert.deepEqual(retained.study.scenario.hours[23], { load: 150, pv: 0, price: 0.36 })
    retained.study.intensity[0] = 10
  }
  assert.deepEqual(current, before)
})

test('CSV validation rejects misordered or unsafe fields and identifies the physical row', () => {
  const s = preset('park')
  const lines = inputsCSV(s).split('\r\n')
  assert.throws(() => parseCSV(lines.slice(0, -1).join('\n'), s), /24/)
  for (const row of [
    '5,1,0,.5,1',
    '6,1,0,,1',
    '6,1,0,.5',
    '6,1,0,.5,1,2',
    '6,=1+1,0,.5,1',
    '6,NaN,0,.5,1',
    '6,0,1e999,.5,1',
    '6,0,0,-1,1',
    '6,0,0,0x1,1',
    '6,5000001,0,.5,1',
    '6,1,5000001,.5,1',
    '6,1,0,1001,1',
    '6,1,0,.5,10.01',
  ]) {
    const broken = lines.with(7, row)
    assert.throws(() => parseCSV(broken.join('\n'), s), /line 8\b/, row)
    assert.throws(() => parseCSV(broken.slice(1).join('\n'), s), /line 7\b/, row)
  }
})

test('a decimal or thousands comma cannot silently turn four fields into five', () => {
  const s = preset('park')
  for (const tail of [';100;12;0,4', ';1,234;7;0.2']) {
    const content = Array.from({ length: 24 }, (_, h) => h + tail).join('\n')
    assert.throws(() => parseCSV(content, s))
  }
  const mixed = inputsCSV(s).replace('0,36,0,0.33,0.78', '0;36;0;0.33;0.78')
  assert.throws(() => parseCSV(mixed, s))
})

test('lab import applies scale factors once, supplies synthetic carbon and retains the original tariff', () => {
  const raw = labInput()
  raw.lab.hours[0] = { load: 1e6, pv: 1e6, price: 1000 }
  raw.lab.loadScale = 3
  raw.lab.pvScale = 0
  raw.task.power = 5000
  for (const strategy of ['optimal', 'baseline', 'tou', 'solar']) {
    const { source, inferred, study } = parseData({ ...raw, strategy })
    assert.equal(source, 'lab')
    assert.equal(inferred, true)
    assert.deepEqual(study.intensity, syntheticFactors)
    assert.equal(study.objective, 'cost')
    assert.equal(study.jobs[0].power, 5000)
    assert.deepEqual(study.scenario.hours[0], { load: 3e6, pv: 0, price: 1000 })
  }
  assert.equal(raw.lab.hours[0].load, 1e6)
})

test('lab v1 requires a strategy, task, hourly data and representable scales and units', () => {
  for (const [field, patch] of [
    ['root', { task: undefined }],
    ['root', { strategy: undefined }],
    ['root', { strategy: 'carbon' }],
    ['lab', { preset: 5 }],
    ['lab', { loadScale: 1.234 }],
    ['lab', { pvScale: 3.01 }],
    ['lab', { hours: [] }],
    ['task', { power: 5001 }],
    ['task', { power: 1.5 }],
    ['task', { deadline: 11 }],
    ['task', { earliest: 8.5 }],
  ]) {
    const raw = labInput()
    Object.assign(field === 'root' ? raw : raw[field], patch)
    assert.throws(() => parseData(raw))
  }
  const raw = labInput()
  raw.lab.hours[17].pv = 1e6 + 1
  assert.throws(() => parseData(raw), /hour 17/)
  for (const patch of [
    { capacity: 100.1 },
    { power: 30.5 },
    { wear: 1.001 },
    { wear: 5.01 },
    { minSoc: 0.025 },
    { efficiency: 0.9001 },
    { efficiency: 0.49 },
  ]) {
    const raw = labInput()
    Object.assign(raw.lab.battery, patch)
    assert.throws(() => parseData(raw), /battery/i)
    const s = preset('park')
    s.scenario.battery = raw.lab.battery
    assert.deepEqual(parseData(s).study, s) // Native inputs have finer resolution.
    assert.throws(() => labProfile(s, 0, 'single', []), /battery/i)
  }
})

test('replay folds other jobs into base demand once and respects the effective lab scale limit', () => {
  const s = preset('studio')
  const starts = [2, 11, 21]
  const before = structuredClone(s)
  const sent = labProfile(s, 1, 'replay', starts, undefined, false)
  assert.equal(sent.strategy, 'baseline')
  assert.deepEqual(sent.task, { earliest: 11, deadline: 16, duration: 5, power: 65 })
  const replay = parseData(sent).study
  for (const [h, row] of replay.scenario.hours.entries()) {
    const extra = h >= 2 && h < 6 ? 45 : h >= 21 ? 38 : 0
    assert.equal(row.load, s.scenario.hours[h].load + extra)
  }
  assert.deepEqual(s, before)
  s.scenario.hours[2].load = 3e6 - 45
  const limit = labProfile(s, 1, 'replay', starts)
  assert.equal(limit.lab.loadScale, 3)
  assert.equal(limit.lab.hours[2].load, 1e6)
  s.scenario.hours[2].load++
  assert.throws(() => labProfile(s, 1, 'replay', starts), /scale/)
})

test('only a feasible full vector can be replayed, single transfers can lock midnight', () => {
  const s = preset('studio')
  for (const starts of [[], [2, 8], [2, 8, 13, 17], [2.5, 8, 13], [1, 8, 13], [11, 11, 13]]) {
    assert.throws(() => labProfile(s, 0, 'replay', starts))
  }
  Object.assign(s.jobs[0], { earliest: 0, fixed: 0 })
  assert.throws(() => labProfile(s, 0, 'replay', [2, 8, 13]))
  assert.deepEqual(labProfile(s, 0, 'single', []).task, {
    earliest: 0,
    deadline: 4,
    duration: 4,
    power: 45,
  })
  assert.throws(() => labProfile(s, 3, 'single', []))
})

function records(csv) {
  const [header, ...rows] = csv.split('\r\n').map((line) => line.split(','))
  assert.equal(new Set(header).size, header.length)
  return rows.map((values) => {
    assert.equal(values.length, header.length)
    return Object.fromEntries(header.map((field, i) => [field, values[i]]))
  })
}

test('the numeric ledger reproduces the studio work, bill, wear, and emissions without job labels', () => {
  const s = preset('studio')
  s.jobs[0].name = '=1+1'
  s.jobs[1].id = '@label'
  const plan = solve(s).plans.joint
  const text = ledgerCSV(s, plan)
  assert.doesNotMatch(text, /=1\+1|@label/)
  const rows = records(text)
  assert.equal(rows.length, 24)
  const sum = (field) => rows.reduce((a, r) => a + Number(r[field]), 0)
  assert.deepEqual(
    [1, 2, 3].map((n) => sum('job_' + n + '_kw')),
    [180, 325, 114],
  )
  assert.equal(sum('jobs_kw'), 619)
  assert.equal(sum('load_kw'), sum('base_kw') + 619)
  assert.equal(rows[17].grid_kw, '55')
  assert.equal(rows[17].wear_cny, '9.6')
  assert.equal(rows[17].cost_cny, '80')
  assert.equal(rows[17].grid_kg_co2e, '27.5')
  assert.ok(Math.abs(sum('bill_cny') + sum('wear_cny') - plan.cost) < 1e-9)
  assert.ok(Math.abs(sum('grid_kg_co2e') - plan.emissions) < 1e-9)
  assert.equal(Number(rows[23].energy_end_kwh), 24)
})

test('scan CSV distinguishes a feasible free job ending at midnight from impossible starts', () => {
  const s = preset('park')
  Object.assign(s.jobs[0], { earliest: 22, deadline: 24, duration: 2 })
  for (const row of s.scenario.hours) row.pv = 1e3
  const rows = records(scanCSV(s, solve(s)))
  assert.equal(rows.length, 24)
  assert.equal(rows[22].job_number, '1')
  assert.equal(rows[22].end_hour, '24')
  assert.equal(rows[22].feasible, '1')
  assert.equal(rows[22].job_1_start, '22')
  assert.equal(rows[23].end_hour, '')
  assert.equal(rows[23].feasible, '0')
  assert.equal(rows[23].job_1_start, '')
  for (const k of ['cost_cny', 'kg_co2e', 'peak_kw', 'score']) {
    assert.equal(rows[22][k], '0')
    assert.equal(rows[23][k], '')
  }
})

test('Chinese tables and Excel whole-hour time stamps keep unambiguous columns', () => {
  const study = preset('studio')
  const lines = inputsCSV(study).split('\r\n')
  for (const delimiter of ['，', '\t', ',', ';']) {
    const table = lines
      .map((line, j) =>
        j === 0
          ? ['小时', '基础负荷', '光伏', '购电价', '碳强度'].join(delimiter)
          : [
              String(j - 1).padStart(j % 2 ? 1 : 2, '0') + ':00:00',
              ...line.split(',').slice(1),
            ].join(delimiter),
      )
      .join('\n')
    assert.equal(inputsCSV(parseCSV(table, study).study), inputsCSV(study))
    assert.throws(() => parseCSV(table.replace('9:00:00', '9:00:01'), study), /line/)
    assert.throws(
      () => parseCSV(table.replace(delimiter, delimiter === ',' ? '，' : ','), study),
      /delimiter/,
    )
  }
})
