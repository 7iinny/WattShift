import assert from 'node:assert/strict'
import test from 'node:test'
import { solve } from '../src/core/planner.ts'
import { preset } from '../src/core/presets.ts'
import { reportHTML } from '../src/report.ts'

const data = (row) => Array.from(row.matchAll(/<td>([^<]*)<\/td>/g), (m) => m[1])
const hourly = (html) =>
  Array.from(html.matchAll(/<tr data-hour="(\d\d)">(.*?)<\/tr>/g), (m) => [m[1], ...data(m[2])])
const totals = (html) => data(html.match(/<tfoot>(.*?)<\/tfoot>/s)[1])
const chosen = (html) => data(html.match(/<tr data-plan="\w+" class="chosen">(.*?)<\/tr>/s)[1])

test('both languages render all four plans and 24 selected hours as a standalone A4 report', () => {
  const study = preset('studio')
  const solution = solve(study)
  const before = JSON.stringify({ study, solution })
  for (const [key, plan] of Object.entries(solution.plans)) {
    for (const en of [false, true]) {
      const html = reportHTML(study, solution, key, en, '1.0.0')
      assert.ok(html.includes(en ? '<html lang="en">' : '<html lang="zh-CN">'))
      assert.ok(html.includes(en ? 'PV forecast training' : '光伏预测训练'))
      assert.ok(html.includes(en ? 'Discussion' : '课堂讨论'))
      assert.ok(html.includes('794 / 810'))
      assert.equal(html.match(/<article\b/g).length, 2)
      assert.match(html, /@page\s*\{[^}]*size:\s*A4/)
      assert.equal(html.match(/<rect /g).length, 24)
      assert.equal(html.match(/<tr data-plan=/g).length, 4)
      assert.ok(html.includes(`data-plan="${key}" class="chosen"`))
      assert.equal(html.match(/class="chosen"/g).length, 1)
      assert.doesNotMatch(
        html,
        /<script|<link|<iframe|<object|<img|\b(?:src|href)=|@import|url\(|https?:\/\/|NaN|undefined|Infinity/i,
      )
      const rows = hourly(html)
      assert.equal(rows.length, 24)
      for (const [h, row] of rows.entries()) {
        const actual = plan.simulation.rows[h]
        assert.equal(row.length, 13)
        assert.equal(row[0], String(h).padStart(2, '0'))
        assert.equal(Number(row[2]), plan.jobLoad[h])
        assert.ok(Math.abs(Number(row[8]) - actual.grid) <= 0.00501)
        assert.ok(Math.abs(Number(row[10]) - 100 * actual.soc) <= 0.05001)
        assert.ok(Math.abs(Number(row[11]) - actual.cost) <= 0.00501)
        assert.ok(Math.abs(Number(row[12]) - actual.grid * study.intensity[h]) <= 0.00501)
      }
    }
  }
  assert.equal(JSON.stringify({ study, solution }), before)
})

test('the printed studio ledger agrees with the hand calculation, including wear and AC losses', () => {
  const study = preset('studio')
  const html = reportHTML(study, solve(study), 'joint', false, '1.0.0')
  const rows = hourly(html)
  assert.deepEqual(rows[0], [
    '00',
    '36',
    '0',
    '0',
    '0.33',
    '0.78',
    '80',
    '0',
    '116',
    '0',
    '41.6',
    '38.28',
    '90.48',
  ])
  assert.deepEqual(rows[17], [
    '17',
    '162',
    '0',
    '27',
    '1.28',
    '0.5',
    '0',
    '80',
    '55',
    '0',
    '54.9',
    '80',
    '27.5',
  ])
  assert.equal(rows[14][6], '0')
  assert.deepEqual(totals(html), [
    '2201',
    '619',
    '1214',
    '—',
    '—',
    '237.16',
    '213.45',
    '1629.72',
    '0',
    '10',
    '1091.97',
    '1006.82',
  ])
  assert.deepEqual(chosen(html), ['02 · 11 · 21', '1,629.72', '1,091.97', '1,006.82', '120.00'])
  assert.match(html, /21:00–22:00/)
  assert.match(html, /23\.72/)
  assert.ok(html.includes('¥1,066.35 + ¥25.61 ≈ ¥1,091.97'))
})

test('a carbon price changes only the blended score, keeping the actual bill and grid factors', () => {
  for (const objective of ['carbon', 'blended']) {
    const study = { ...preset('studio'), objective }
    const html = reportHTML(study, solve(study), 'joint', true, '1.0.0')
    assert.equal(hourly(html)[0][4], '0.33')
    assert.equal(hourly(html)[0][5], '0.78')
    if (objective === 'blended') {
      assert.deepEqual(chosen(html).slice(2), ['1,091.97', '944.84', '187.00', '1,337.62'])
      assert.ok(html.includes('¥260/t CO₂e ÷ 1000'))
    } else {
      assert.deepEqual(chosen(html).slice(2), ['1,379.98', '761.77', '135.00'])
      assert.ok(!html.includes('Score ¥'))
    }
  }
})

test('four job names and the version remain text, including a fixed midnight start and a 40-character label', () => {
  const study = preset('studio')
  const long = '储'.repeat(40)
  study.jobs.push({
    id: 'extra',
    name: long,
    earliest: 0,
    deadline: 24,
    duration: 1,
    power: 2,
    fixed: 0,
  })
  study.jobs[0].name = `</bdi><script>bad("&'")</script>`
  const html = reportHTML(study, solve(study), 'battery', true, '<img src=x>')
  assert.ok(html.includes(long))
  assert.ok(html.includes('&lt;/bdi&gt;&lt;script&gt;bad(&quot;&amp;&#39;&quot;)&lt;/script&gt;'))
  assert.ok(html.includes('&lt;img src=x&gt;'))
  assert.doesNotMatch(html, /<script|<img/i)
  assert.match(html, /Fixed<\/strong> 00:00–01:00/)
  assert.equal(hourly(html)[0][2], '2')
})

test('tiny tariffs remain nonzero, while a zero-capacity plan has no defined SOC', () => {
  const study = preset('park')
  study.scenario.battery.capacity = 0
  study.scenario.hours.forEach((h) => {
    h.price = 0.000013
  })
  study.intensity.fill(0.000014)
  const html = reportHTML(study, solve(study), 'joint', true, '1.0.0')
  const row = hourly(html)[0]
  assert.equal(Number(row[4]), 0.000013)
  assert.equal(Number(row[5]), 0.000014)
  assert.equal(row[10], '—')
  assert.equal(totals(html)[9], '—')
  assert.match(html, /Storage \(off\)/)
})

test('a fully solar day shows curtailment and no fictitious peak hour', () => {
  const study = preset('park')
  study.scenario.hours.forEach((h) => {
    h.pv = 5000
  })
  const html = reportHTML(study, solve(study), 'immediate', false, '1.0.0')
  assert.ok(html.includes('全天无需购电'))
  assert.equal(totals(html)[7], '0')
  assert.ok(Number(totals(html)[8]) > 0)
})
