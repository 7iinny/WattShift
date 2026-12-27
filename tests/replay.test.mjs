import assert from 'node:assert/strict'
import test from 'node:test'
import { parseData, parseJSON, replayProfile, resultJSON } from '../src/core/files.ts'
import { solve } from '../src/core/planner.ts'
import { preset } from '../src/core/presets.ts'

function inputs() {
  const study = preset('studio')
  Object.assign(study.scenario.battery, { capacity: 108, maxSoc: 0.82 })
  study.packReplay = {
    version: 1,
    minSoc: 0.1,
    maxSoc: 0.9,
    pack: {
      series: 100,
      parallel: 100,
      capacityKWh: 108,
      capacityAh: 300,
      roundTripEfficiency: 0.92,
    },
    groups: Array.from({ length: 100 }, (_, i) => ({
      capacityAh: i === 16 ? 270 : 300,
      initialSoc: 0.1,
    })),
  }
  return study
}

test('native study → solve → full result keeps physical group limits separate from dispatch SOC', () => {
  const source = inputs()
  const { study } = parseData(source)
  const { packReplay, ...withoutContext } = study
  const solution = solve(study)
  assert.deepEqual(solution, solve(withoutContext))
  assert.equal(solution.plans.joint.cost.toFixed(2), '1177.95')
  assert.equal(study.scenario.battery.maxSoc, 0.82)
  assert.equal(packReplay.maxSoc, 0.9)
  assert.deepEqual(parseJSON(resultJSON(study, solution)).study, source)
  source.packReplay.groups[16].capacityAh = 99
  assert.equal(packReplay.groups[16].capacityAh, 270)
})

test('online profile only carries the joint dispatch and anonymous numeric inputs', () => {
  const study = inputs()
  study.jobs[0].name = 'private label'
  study.jobs[0].id = 'private id'
  study.packReplay.pack.note = 'private details'
  study.packReplay.groups[0].comment = 'private serial'
  const solution = solve(study)
  const sent = replayProfile(study, solution)
  assert.doesNotMatch(JSON.stringify(sent), /private/)
  assert.deepEqual(Object.keys(sent.solution.plans), ['joint'])
  assert.deepEqual(Object.keys(sent.solution.plans.joint.simulation.rows[0]), [
    'hour',
    'charge',
    'discharge',
  ])
  assert.deepEqual(solve(sent.study), solution)
  assert.equal(study.jobs[0].name, 'private label')
})

test('invalid PackReplay fields never enter a study or survive an import', () => {
  for (const change of [
    (c) => c.version++,
    (c) => c.groups.pop(),
    (c) => (c.groups[3].initialSoc = 0.99),
    (c) => (c.groups[1].capacityAh = -1),
    (c) => (c.pack.capacityKWh = 109),
    (c) => (c.pack.referenceV = 370),
    (c) => (c.maxSoc = 0.81),
    (c) => (c.minSoc = 0.2),
  ]) {
    const study = inputs()
    change(study.packReplay)
    assert.throws(() => parseData(study), /PackReplay/)
  }
})

test('inferred topology is explicitly identified on both native and anonymous return paths', () => {
  const raw = inputs()
  raw.packReplay.pack.inferred = true
  assert.throws(() => parseData(raw), /PackReplay/)
  raw.packReplay.pack.roundTripEfficiency = 1
  const { study } = parseData(raw)
  const solution = solve(study)
  assert.equal(parseJSON(resultJSON(study, solution)).study.packReplay.pack.inferred, true)
  assert.equal(replayProfile(study, solution).study.packReplay.pack.inferred, true)
})
