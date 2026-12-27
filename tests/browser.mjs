// Run against the self-contained release by default, or a deployed site URL.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { preset } from '../src/core/presets.ts'
import { solve } from '../src/core/planner.ts'
import { factors, sensitivity } from '../src/core/sensitivity.ts'
import { planKeys } from '../src/core/files.ts'

const url = process.argv[2] ? new URL(process.argv[2]) : pathToFileURL('release/WattShift.html')
const offline = url.protocol === 'file:'
if (offline && !existsSync(url))
  throw Error('Missing offline HTML. Run pnpm build before pnpm test:e2e.')
const { version, repository } = JSON.parse(
  await readFile(new URL('../package.json', import.meta.url)),
)
const studio = preset('studio')
const { plans, byStart } = solve(studio)
const channel = process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined)
const browser = await chromium.launch({ channel, headless: true })
const page = await browser.newPage({
  offline,
  locale: 'zh-CN',
  viewport: { width: 1440, height: 1020 },
  acceptDownloads: true,
  reducedMotion: 'reduce',
  serviceWorkers: 'block',
})
page.setDefaultTimeout(offline ? 12000 : 30000)
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text())
})
page.on('request', (request) => {
  if (request.method() !== 'GET') errors.push('Unexpected request method: ' + request.method())
  if (offline && /^https?:/.test(request.url()))
    errors.push('Network request in offline mode: ' + request.url())
})

// Observe actual native worker replies: creation alone could hide a main-thread fallback.
await page.addInitScript(() => {
  window.solverReplies = []
  window.Worker = class extends Worker {
    constructor(...args) {
      super(...args)
      this.addEventListener('message', ({ data }) => {
        const solution = data?.solution
        if (solution)
          window.solverReplies.push({
            feasible: solution.feasible,
            starts: solution.plans.joint.starts,
            cost: solution.plans.joint.cost.toFixed(7),
          })
        else if (data?.code) window.solverReplies.push(data.code)
      })
    }
  }
})

const get = (selector) => page.locator(selector)
const dialog = get('dialog[open]')
const apply = dialog.locator('button.apply')
const planSelect = page.getByTestId('plan')
const job = (i) => get('.job-line').nth(i)
const block = (i) => job(i).locator('.job-block')
const field = (key) => dialog.locator('[name="' + key + '"]')
const closeDialog = () => dialog.waitFor({ state: 'hidden' })
const submit = async () => {
  await apply.click()
  await closeDialog()
}
const navigate = async (key) => {
  const link = get('nav a[href="#' + key + '"]')
  await link.click()
  await get('nav a[href="#' + key + '"][aria-current=page]').waitFor()
}
const numeric = (text) => Number(text.replace(/[¥,\s]/g, ''))
async function checkPlan(plan = plans.joint) {
  await get('main[aria-busy=false] .hero-kpi').waitFor()
  const starts = await get('.job-block').evaluateAll((items) =>
    items.map((item) => Number(item.dataset.start)),
  )
  assert.deepEqual(starts, plan.starts)
  assert.equal(numeric(await get('.hero-kpi .kpi-value').innerText()), +plan.cost.toFixed(2))
}
async function download(button, name) {
  const [file] = await Promise.all([page.waitForEvent('download'), button.click()])
  try {
    assert.equal(file.suggestedFilename(), name)
    return (await readFile(await file.path(), 'utf8')).trim()
  } finally {
    await file.delete()
  }
}
async function exportFile(index, name) {
  await get('.main-tools > .primary').click()
  return download(dialog.getByTestId('file-export').nth(index), 'WattShift-' + name)
}
async function upload(name, contents) {
  await get('.main-tools > .outline:not(.edit-data)').click()
  await dialog.locator('input[type=file]').setInputFiles({
    name,
    mimeType: name.endsWith('.csv') ? 'text/csv' : 'application/json',
    buffer: Buffer.from(contents),
  })
}

async function schedule() {
  for (const key of planKeys) {
    await planSelect.selectOption(key)
    await checkPlan(plans[key])
  }
  await get('.signal-head select').selectOption('carbon')
  await get('.power .segments button').last().click()
  await get('.power .cursor').press('End')
  assert.equal(await get('.signal input').inputValue(), '23')
  assert.match(await get('.signal input').getAttribute('aria-valuetext'), /23:00.*kg/)
  await get('.power-legend button').last().click()
  assert.equal(await get('.signal input').inputValue(), '0')

  // Move one hour on the actual 24 h track. No absolute screen coordinates.
  await page.evaluate(async () => {
    await document.fonts.ready
  })
  const first = block(0)
  await first.scrollIntoViewIfNeeded()
  const bounds = await first.boundingBox()
  const step = (await job(0).locator('.track').boundingBox()).width / 24
  const x = bounds.x + bounds.width / 2,
    y = bounds.y + bounds.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + step, y, { steps: 6 })
  await job(0).locator('.grabbing[data-start="3"]').waitFor()
  await page.mouse.up()
  await job(0).locator('.fixed[data-start="3"]').waitFor()
  await first.press('ArrowRight')
  await job(0).locator('.fixed[data-start="4"]').waitFor()
  await page.keyboard.press('Control+z')
  assert.equal(await first.getAttribute('data-start'), '3')
  await page.keyboard.press('Control+y')
  assert.equal(await first.getAttribute('data-start'), '4')
  await get('.unlock-all').click()
  assert.equal(await job(0).locator('.lock').getAttribute('aria-pressed'), 'false')
  await checkPlan()
}

async function report(expected, jobName) {
  const html = await exportFile(0, 'joint.html')
  const copy = await page.evaluate((source) => {
    const doc = new DOMParser().parseFromString(source, 'text/html')
    const count = (selector) => doc.querySelectorAll(selector).length
    return {
      sheets: count('article.sheet'),
      jobs: count('.jobs tbody tr'),
      plans: count('.comparison tbody tr'),
      chosen: doc.querySelector('.comparison tr.chosen')?.dataset.plan,
      name: doc.querySelector('.jobs tbody tr:last-child')?.textContent,
      cost: doc.querySelector('.ledger tfoot td:nth-last-child(2)')?.textContent,
      hours: Array.from(doc.querySelectorAll('.ledger tbody tr'), (row) =>
        Number(row.dataset.hour),
      ),
      active: count('script,iframe,link,[src],[href]'),
    }
  }, html)
  assert.equal(copy.sheets, 2)
  assert.equal(copy.jobs, 4)
  assert.equal(copy.plans, 4)
  assert.equal(copy.chosen, 'joint')
  assert.ok(copy.name.includes(jobName))
  assert.equal(numeric(copy.cost), +expected.cost.toFixed(2))
  assert.deepEqual(
    copy.hours,
    Array.from({ length: 24 }, (_, i) => i),
  )
  assert.equal(copy.active, 0)
}

async function fourJobs() {
  const name = 'Batch <b>4</b> & PV'
  await get('.add-job').click()
  await field('name').fill(name)
  await field('deadline').selectOption('9')
  await apply.click()
  await dialog.getByRole('alert').waitFor()
  await checkPlan()
  await field('deadline').selectOption('18')
  await submit()
  const saved = await exportFile(2, 'study.json')
  const study = JSON.parse(saved)
  assert.equal(study.jobs[3].name, name)
  assert.ok(await get('.add-job').isDisabled())
  const {
    plans: { joint },
    feasible,
  } = solve(study)
  assert.equal(feasible, 5668)
  assert.deepEqual(await page.evaluate(() => window.solverReplies.at(-1)), {
    feasible,
    starts: joint.starts,
    cost: joint.cost.toFixed(7),
  })
  await checkPlan(joint)
  await report(joint, name)

  // This file passes structural validation. Only the solver can reject its search space.
  const large = structuredClone(study)
  large.jobs.forEach((j) => Object.assign(j, { earliest: 0, deadline: 24, duration: 1 }))
  await upload('large.json', JSON.stringify(large))
  await dialog.locator('.review').waitFor()
  await apply.click()
  await dialog.getByRole('alert').waitFor()
  assert.equal(await page.evaluate(() => window.solverReplies.at(-1)), 'limit')
  await page.keyboard.press('Escape')
  await closeDialog()
  await checkPlan(joint)
  assert.deepEqual(JSON.parse(await exportFile(2, 'study.json')), study)

  await job(3).locator('.job-info').click()
  await dialog.locator('.modal-foot .danger').click()
  await dialog.locator('.confirm-line button').click()
  await closeDialog()
  await checkPlan()
  return { saved, joint }
}

async function editsAndImports({ saved, joint }) {
  await get('.config-tools .settings').click()
  await field('minSoc').fill('95')
  await apply.click()
  await dialog.getByRole('alert').waitFor()
  await checkPlan()
  await field('minSoc').fill('10')
  await field('capacity').fill('0')
  await field('carbonPrice').fill('500')
  await submit()
  await checkPlan(plans.shift)
  const adjusted = preset('studio')
  adjusted.scenario.battery.capacity = 0
  adjusted.carbonPrice = 500
  for (const objective of ['blended', 'carbon', 'cost']) {
    await get('[data-objective="' + objective + '"]').click()
    await checkPlan(solve({ ...adjusted, objective }).plans.joint)
  }
  await get('.edit-data').click()
  assert.equal(await dialog.locator('.data-grid tbody tr').count(), 24)
  await field('load0').fill('100')
  await field('factor0').fill('0.72')
  await submit()
  adjusted.scenario.hours[0].load = 100
  adjusted.intensity[0] = 0.72
  const edited = solve(adjusted).plans.joint
  await checkPlan(edited)
  await upload('incomplete.csv', 'hour,load,pv,price\n0,25,0,1')
  await dialog.getByRole('alert').waitFor()
  assert.ok(await apply.isDisabled())
  await page.keyboard.press('Escape')
  await closeDialog()
  await checkPlan(edited)
  const csv = Array.from({ length: 24 }, (_, h) => [h, 25, 0, 1].join(',')).join('\n')
  await upload('day.csv', csv)
  await dialog.locator('.csv-preview').waitFor()
  assert.match(await dialog.locator('.csv-preview').innerText(), /25 kW/)
  await dialog.locator('.review').waitFor()
  await checkPlan(edited)
  await submit()
  const energy = studio.jobs.reduce((s, j) => s + j.duration * j.power, 0)
  assert.equal(numeric(await get('.hero-kpi .kpi-value').innerText()), 24 * 25 + energy)
  const next = JSON.parse(await exportFile(2, 'study.json'))
  assert.equal(next.scenario.battery.capacity, 0)
  assert.equal(next.carbonPrice, 500)
  assert.deepEqual(next.intensity, adjusted.intensity)

  await upload('study.json', saved)
  await dialog.locator('.review-job').nth(3).waitFor()
  await submit()
  await checkPlan(joint)
  await get('.site select').selectOption('studio')
  await checkPlan()
  if (offline) {
    await page.getByTestId('sync').click()
    assert.equal(await dialog.locator('.send-lab').count(), 0)
    const raw = await download(dialog.locator('.modal-foot button'), 'EnergyStorageLab-replay.json')
    const profile = JSON.parse(raw)
    assert.equal(profile.lab.hours.length, 24)
    assert.equal(profile.task.earliest, plans.joint.starts[0])
    await page.keyboard.press('Escape')
    await closeDialog()
    await upload('replay.json', raw)
    await dialog.locator('.review-job').waitFor()
    await submit()
    await checkPlan({ ...plans.joint, starts: [plans.joint.starts[0]] })
    await page.keyboard.press('Control+z')
    await checkPlan()
  }
}

async function cappedStudies() {
  const caps = Array.from({ length: 24 }, (_, hour) => 140 + hour / 1000)
  const capped = { ...preset('studio'), importCaps: caps }
  const expected = solve(capped).plans.joint
  const site = get('.site select')
  const limits = page.getByTestId('import-caps')
  const input = JSON.stringify({ ...capped, version: 2 })
  await upload('capped.json', input)
  await dialog.getByTestId('import-caps').waitFor()
  await submit()
  await checkPlan(expected)
  const saved = await exportFile(2, 'study.json')
  const result = await exportFile(3, 'result.json')
  assert.equal(JSON.parse(saved).version, 2)
  assert.equal(JSON.parse(result).version, 2)
  assert.deepEqual(JSON.parse(saved).importCaps, caps)
  assert.equal(JSON.parse(result).solution.plans.joint.importCapsApplied, true)
  for (const content of [saved, result]) {
    await upload('reload.json', content)
    await dialog.getByTestId('import-caps').waitFor()
    await submit()
    await checkPlan(expected)
  }

  await get('.edit-data').click()
  await field('price4').fill('0.051')
  await submit()
  const edited = JSON.parse(await exportFile(2, 'study.json'))
  assert.equal(edited.scenario.hours[4].price, 0.051)
  assert.deepEqual(edited.importCaps, caps)
  await page.keyboard.press('Control+z')
  await checkPlan(expected)

  await site.selectOption('park')
  await dialog.getByText(/24 个园区净购电上限/).waitFor()
  await page.keyboard.press('Escape')
  await closeDialog()
  assert.equal(await site.inputValue(), 'custom')
  await checkPlan(expected)
  for (const replace of [
    () => site.selectOption('park'),
    () => get('.history .reset').click(),
    () => upload('studio.json', JSON.stringify(preset('studio'))),
  ]) {
    await replace()
    await apply.filter({ hasText: '解除限额' }).waitFor()
    assert.match(await dialog.innerText(), /24 个/)
    await submit()
    assert.equal(await limits.count(), 0)
    assert.equal(JSON.parse(await exportFile(3, 'result.json')).version, 1)
    await page.keyboard.press('Control+z')
    await checkPlan(expected)
    assert.deepEqual(JSON.parse(await exportFile(2, 'study.json')).importCaps, caps)
  }
  await site.selectOption('studio')
  await submit()
  await checkPlan()
}

async function compareObjectives() {
  const rows = get('.multi tbody tr')
  await rows.nth(2).waitFor()
  const carbon = solve({ ...studio, objective: 'carbon' }).plans.joint
  assert.equal(
    numeric(await rows.first().locator('td').nth(1).innerText()),
    +plans.joint.cost.toFixed(2),
  )
  assert.equal(
    numeric(await rows.nth(1).locator('td').nth(2).innerText()),
    +carbon.emissions.toFixed(2),
  )
  const csv = await download(get('.multi .outline'), 'WattShift-objectives.csv')
  const data = csv
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.split(','))
  assert.deepEqual(
    data.map((row) => row[0]),
    ['cost', 'carbon', 'blended'],
  )
  assert.ok(Math.abs(+data[0][1] - plans.joint.cost) < 1e-8)
  assert.ok(Math.abs(+data[1][2] - carbon.emissions) < 1e-8)
  for (const [, cost, kg, , , , combined] of data) {
    assert.ok(Math.abs(+combined - (+cost + (kg * studio.carbonPrice) / 1000)) < 1e-8)
  }
  await rows.nth(1).locator('button').click()
  await get('[data-objective=carbon][aria-pressed=true]').waitFor()
  assert.equal(
    numeric(await get('.compare-panel tr.chosen td').nth(1).innerText()),
    +carbon.cost.toFixed(2),
  )
  await rows.first().locator('button').click()
  await get('[data-objective=cost][aria-pressed=true]').waitFor()
}

async function compareAndAudit() {
  await navigate('compare')
  assert.equal(await get('.compare-panel tbody tr').count(), 4)
  await compareObjectives()
  await get('.scan .panel-title select').selectOption('0')
  const hours = get('.scan-plot button')
  assert.equal(await hours.count(), 24)
  assert.ok(await hours.first().isDisabled())
  const start = get('.scan-info select')
  await start.selectOption('4')
  assert.equal(await hours.nth(4).getAttribute('aria-pressed'), 'true')
  await hours.nth(3).click()
  assert.equal(await start.inputValue(), '3')
  const candidate = byStart[0][3]
  assert.equal(
    numeric(await get('.scan .triple b').first().innerText()),
    +candidate.cost.toFixed(2),
  )
  const scan = await download(get('.scan .section-label .text'), 'WattShift-starts.csv')
  const data = scan.split(/\r?\n/).slice(1)
  assert.equal(data.length, studio.jobs.length * 24)
  for (const [n, line] of data.entries()) {
    const [index, start, , feasible, cost] = line.split(',')
    const i = Math.floor(n / 24)
    const h = n % 24
    const expected = byStart[i][h]
    assert.deepEqual([index, start, feasible], [String(i + 1), String(h), expected ? '1' : '0'])
    if (expected)
      assert.ok(cost && Math.abs(Number(cost) - expected.cost) < 1e-8, 'scan cost at row ' + n)
    else assert.equal(cost, '')
  }
  await get('.scan .outline').click()
  await navigate('schedule')
  await job(0).locator('.fixed[data-start="3"]').waitFor()
  await checkPlan(candidate)
  await get('.unlock-all').click()
  await navigate('compare')
  await get('.compare-panel tbody button').nth(2).click()
  await get('.compare-panel a[href="#ledger"]').click()
  await get('.ledger').waitFor()
  assert.equal(await planSelect.inputValue(), 'battery')
  const rows = get('.ledger tbody tr')
  assert.equal(await rows.count(), 24)
  await rows.nth(11).locator('button').click()
  assert.match(await get('.hour-check .audit b').first().innerText(), /^11:00/)
  await get('.ledger .segments button').last().click()
  assert.equal(
    numeric(await get('.ledger tfoot td').nth(4).innerText()),
    +plans.battery.cost.toFixed(2),
  )
  const csv = await download(get('.ledger button.outline'), 'WattShift-battery.csv')
  const [header, ...entries] = csv.split(/\r?\n/)
  assert.equal(entries.length, 24)
  const column = header.split(',').indexOf('cost_cny')
  for (const [h, entry] of entries.entries()) {
    const actual = Number(entry.split(',')[column])
    assert.ok(
      Math.abs(actual - plans.battery.simulation.rows[h].cost) < 1e-8,
      'ledger cost at hour ' + h,
    )
  }
  await navigate('schedule')
  assert.equal(await get('.power .cursor').inputValue(), '11')
  await checkPlan(plans.battery)
}

async function solarStudy() {
  await navigate('solar')
  const buttons = get('.factors button')
  const ready = get('.regret[aria-busy=false]')
  await ready.waitFor()
  assert.equal(await buttons.count(), factors.length)
  const csv = await download(get('.weather-panel .outline'), 'WattShift-solar.csv')
  const rows = csv
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.split(','))
  assert.equal(rows.length, factors.length * 2)
  for (const [index, factor] of factors.entries()) {
    await buttons.nth(index).click()
    const result = sensitivity(studio, plans.joint.starts, factor)
    assert.equal(
      numeric(await get('.regret button[aria-pressed=true] b').innerText()),
      +result.penalty.toFixed(2),
    )
    for (const [k, plan] of [result.committed, result.flexible].entries()) {
      assert.equal(
        numeric(await get('.weather-result b').nth(k).innerText()),
        +plan.score.toFixed(2),
      )
      const row = rows[index * 2 + k]
      assert.equal(+row[0], factor)
      assert.deepEqual(row.slice(-3).map(Number), plan.starts)
      assert.ok(Math.abs(+row[3] - result.penalty) < 1e-7)
    }
  }
  for (const locked of [true, false]) {
    await buttons.nth(2).click()
    await get('.stress-report')
      .nth(locked ? 0 : 1)
      .waitFor()
    const report = await download(
      get('.stress-report').nth(locked ? 0 : 1),
      'WattShift-PV-80-' + (locked ? 'A' : 'B') + '.html',
    )
    assert.ok(report.replaceAll(',', '').includes(locked ? '1277.53' : '1265.85'))
    await get('.experiment .panel-title button')
      .nth(locked ? 0 : 1)
      .click()
    await get('.ledger').waitFor()
    const saved = JSON.parse(await exportFile(2, 'study.json'))
    assert.deepEqual(
      saved.scenario.hours.map((h) => h.pv),
      studio.scenario.hours.map((h) => h.pv * 0.8),
    )
    if (locked)
      assert.deepEqual(
        saved.jobs.map((j) => j.fixed),
        plans.joint.starts,
      )
    else assert.ok(saved.jobs.every((j) => j.fixed == null))
    await get('.history button').first().click()
    await navigate('solar')
    await ready.waitFor()
  }
  await navigate('schedule')
  await checkPlan()
}
async function guideAndPreferences() {
  await navigate('guide')
  const answer = get('.check-card input')
  await answer.fill('0')
  await get('.primer .hint[role=status]').waitFor()
  await answer.fill(String(studio.jobs.reduce((s, j) => s + j.duration * j.power, 0)))
  await get('.primer .success[role=status]').waitFor()
  await get('.lesson button').first().click()
  await checkPlan(solve(preset('park')).plans.joint)
  await get('.top-actions .lang').click()
  await get('.top-actions .lang + button').click()
  await get('html.dark[lang=en]').waitFor({ state: 'attached' })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await get('html.dark[lang=en] main h1').waitFor()
  assert.match(await get('h1').innerText(), /dispatch/i)
  await checkPlan()
}

try {
  await page.goto(url.href, { waitUntil: 'domcontentloaded' })
  await get('.hero-kpi').waitFor()
  assert.equal(await get('.site-foot a').first().innerText(), 'WattShift v' + version)
  assert.equal(await get('a.repo').getAttribute('href'), repository)
  await schedule()
  console.log('PASS four plans, synchronized charts, drag, keyboard, undo/redo')
  const four = await fourJobs()
  console.log('PASS native worker, four-job report and failed-solve rollback')
  await editsAndImports(four)
  console.log('PASS settings, objectives, data edits and import previews')
  await cappedStudies()
  console.log('PASS capped v2 reimport, editing, preset and input replacement, cancel and undo')
  await compareAndAudit()
  console.log('PASS three objectives, start scan, lock, cross-page selection and 24 ledger costs')
  await solarStudy()
  console.log('PASS six PV cases, each exported pair and both ledger choices')
  await guideAndPreferences()
  console.log('PASS exercise, preset, English and dark mode')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
