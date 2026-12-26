import assert from 'node:assert/strict'
import test from 'node:test'
import { solve } from '../src/core/planner.ts'
import { preset } from '../src/core/presets.ts'
import { factors, PVLimitError, scalePV, sensitivity } from '../src/core/sensitivity.ts'

// One 1 kWh job. At the forecast, hour 1 has just enough PV to run it for free.
function small() {
  const study = preset('park')
  Object.assign(study.jobs[0], { earliest: 0, deadline: 2, duration: 1, power: 1 })
  study.scenario.hours = Array.from({ length: 24 }, (_, h) => ({
    load: 0,
    pv: h === 1 ? 1 : 0,
    price: h === 0 ? 0.3 : 0.8,
  }))
  study.scenario.battery = { capacity: 0, power: 1, efficiency: 1, wear: 0, minSoc: 0, maxSoc: 1 }
  study.intensity.fill(1)
  study.intensity[0] = 0.7
  study.carbonPrice = 1000
  return study
}

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-8, actual + ' vs ' + expected)
}

test('only the hourly PV profile changes, with no rounding, aliasing or compounding', () => {
  const s = preset('studio')
  const before = structuredClone(s)
  const scaled = scalePV(s, 0.8)
  const expected = structuredClone(s)
  for (const h of expected.scenario.hours) h.pv *= 0.8
  assert.deepEqual(scaled, expected)
  scaled.jobs[0].name = 'modified'
  scaled.scenario.battery.capacity = 0
  scaled.scenario.hours[10].price = 0
  scaled.intensity[1] = 0
  assert.deepEqual(s, before)
  assert.deepEqual(scalePV(s, 1), before)
  assert.ok(scalePV(s, 0).scenario.hours.every((h) => h.pv === 0))
})

test('a cloudy day has three hand-calculable penalties in the correct units', () => {
  for (const [objective, early, late] of [
    ['cost', 0.3, 0.8],
    ['carbon', 0.7, 1],
    ['blended', 1, 1.8],
  ]) {
    const study = { ...small(), objective }
    const starts = solve(study).plans.joint.starts
    assert.deepEqual(starts, [1])
    const row = sensitivity(study, starts, 0)
    assert.deepEqual(row.committed, { starts: [1], cost: 0.8, emissions: 1, peak: 1, score: late })
    assert.deepEqual(row.flexible, {
      starts: [0],
      cost: 0.3,
      emissions: 0.7,
      peak: 1,
      score: early,
    })
    near(row.penalty, late - early)
    const unchanged = sensitivity(study, starts, 1)
    assert.deepEqual(unchanged.committed, unchanged.flexible)
    assert.equal(unchanged.penalty, 0)
  }
})

test('battery dispatch can change after commitment, a different start can have zero penalty', () => {
  const study = small()
  study.scenario.battery.capacity = 1
  const base = solve(study).plans.joint
  assert.equal(base.simulation.summary.charge, 0)
  assert.deepEqual(base.starts, [1])
  const row = sensitivity(study, base.starts, 0)
  // Recharging at hour 0 makes the committed hour 1 job cost only 0.30, not 0.80.
  assert.equal(row.committed.cost, 0.3)
  assert.deepEqual(row.flexible.starts, [0])
  assert.equal(row.penalty, 0)
})

test('pre-existing locks and job concurrency still constrain a new placement', () => {
  const s = small()
  s.jobs.push({ ...s.jobs[0], id: 'locked', fixed: 0 })
  const starts = [1, 0]
  const serial = sensitivity(s, starts, 0)
  assert.deepEqual(serial.flexible.starts, starts)
  assert.equal(serial.penalty, 0)
  assert.throws(() => sensitivity(s, [0, 0], 0), { code: 'parallel' })
  s.parallel = 2
  const parallel = sensitivity(s, starts, 0)
  assert.deepEqual(parallel.flexible.starts, [0, 0])
  near(parallel.penalty, 0.5)
  assert.throws(() => sensitivity(s, [1, 1], 0), { code: 'invalid' })
  s.jobs[0].fixed = 1
  assert.equal(sensitivity(s, starts, 0).penalty, 0)
})

test('the studio forecast is reproduced and a lower cost can raise both emissions and peak', () => {
  const s = preset('studio')
  const starts = solve(s).plans.joint.starts
  assert.deepEqual(factors, [0, 0.5, 0.8, 1, 1.2, 1.5])
  const rows = factors.map((f) => sensitivity(s, starts, f))
  assert.deepEqual(
    rows.map((x) => x.penalty.toFixed(2)),
    ['28.60', '19.84', '11.68', '0.00', '20.62', '100.95'],
  )
  for (const [i, r] of rows.entries()) {
    assert.equal(r.factor, factors[i])
    near(r.pv, 1214 * r.factor)
    assert.deepEqual(r.committed.starts, [2, 11, 21])
    assert.ok(r.penalty >= 0)
  }
  const r = rows[2]
  assert.deepEqual(r.flexible.starts, [2, 12, 21])
  near(r.flexible.peak - r.committed.peak, 37.8)
  assert.equal((r.flexible.emissions - r.committed.emissions).toFixed(2), '10.29')
  assert.equal(rows[3].penalty, 0)
  assert.deepEqual(rows[3].committed, rows[3].flexible)
})

test('an apparent residual after PV cancellation is a tie while a real tiny price gap survives', () => {
  const s = small()
  Object.assign(s.scenario.hours[0], { pv: 1 / 1.5, price: 2 })
  Object.assign(s.scenario.hours[1], { pv: 1.14 / 1.5, price: 1, load: 0.14 })
  const starts = solve(s).plans.joint.starts
  assert.deepEqual(starts, [1])
  const equal = sensitivity(s, starts, 1.5)
  assert.deepEqual(equal.flexible.starts, [0])
  assert.equal(equal.penalty, 0)

  const tiny = small()
  tiny.scenario.hours[0].price = 1e-16
  tiny.scenario.hours[1].price = 2e-16
  assert.equal(sensitivity(tiny, [1], 0).penalty, 1e-16)
})

test('invalid factors, invalid sources and out-of-range PV realizations are distinguishable', () => {
  const s = small()
  for (const factor of [NaN, Infinity, -0.01, 1.5001, '1', null]) {
    assert.throws(() => scalePV(s, factor), { code: 'invalid' })
  }
  assert.throws(() => sensitivity(s, [], 1), { code: 'invalid' })
  s.scenario.hours[23].pv = 5e6
  assert.equal(scalePV(s, 1).scenario.hours[23].pv, 5e6)
  assert.throws(
    () => sensitivity(s, [1], 1.2),
    (e) => e instanceof PVLimitError && e.code === 'pv-limit' && e.hour === 23,
  )
  s.scenario.hours[23].pv++
  assert.throws(() => scalePV(s, 0), { code: 'invalid' })
})
