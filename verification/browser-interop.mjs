// Real tabs and postMessage in both modes. Local mode only substitutes static assets.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { labProfile } from '../src/core/files.ts'
import { solve } from '../src/core/planner.ts'
import { preset } from '../src/core/presets.ts'

const args = process.argv.slice(2)
const usage = 'Usage: node verification/browser-interop.mjs [../EnergyStorageLab | --live]'
if (args.length > 1 || (args[0]?.startsWith('-') && !['--live', '--help'].includes(args[0])))
  throw Error(usage)
if (args[0] === '--help') {
  console.log(usage)
  process.exit(0)
}
const live = args[0] === '--live'
const root = fileURLToPath(new URL('../', import.meta.url))
const origin = 'https://7iinny.github.io'
const ws = origin + '/WattShift/'
const lab = origin + '/EnergyStorageLab/#wattshift'
const labRoot = !live && args[0] ? resolve(args[0]) : resolve(root, '../EnergyStorageLab')
const builds = new Map([
  ['/WattShift/', resolve(root, 'dist')],
  ['/EnergyStorageLab/', resolve(labRoot, 'dist')],
])
if (!live)
  for (const dir of builds.values()) {
    if (!existsSync(resolve(dir, 'index.html')))
      throw Error('Run pnpm build in both checkouts first. Missing: ' + dir)
  }
async function staticFiles(route) {
  const url = new URL(route.request().url())
  for (const [prefix, dir] of builds) {
    if (url.origin !== origin || !url.pathname.startsWith(prefix)) continue
    const file = url.pathname.slice(prefix.length) || 'index.html'
    if (/^(?:assets\/)?[\w-]+(?:\.[\w-]+)+$/.test(file))
      return route.fulfill({ path: resolve(dir, file) })
  }
  return route.abort()
}

const studio = preset('studio')
const plans = solve(studio).plans
const park = solve(preset('park')).plans.joint
const active = '.job-plans button[aria-pressed="true"]'
const wsCost = '.hero-kpi .kpi-value'
const labCost = active + ' b'
const browser = await chromium.launch({
  headless: true,
  channel: process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
})

async function scenario(label, test) {
  const ctx = await browser.newContext({
    locale: 'zh-CN',
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  })
  ctx.setDefaultTimeout(live ? 35000 : 12000)
  const problems = []
  ctx.on('page', (page) => page.on('pageerror', (err) => problems.push(err.message)))
  ctx.on('request', (request) => {
    if (request.method() !== 'GET') problems.push('Unexpected ' + request.method() + ' request')
  })
  if (!live) await ctx.route('**/*', staticFiles)
  try {
    await test(ctx)
    assert.deepEqual(problems, [])
    console.log('PASS ' + label)
  } finally {
    await ctx.close()
  }
}
async function visit(ctx, url) {
  const page = await ctx.newPage()
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.locator('h1').first().waitFor()
  return page
}
async function popup(opener, action, url) {
  const [tab] = await Promise.all([opener.waitForEvent('popup'), action()])
  await tab.waitForURL(url, { waitUntil: 'domcontentloaded' })
  assert.equal(tab.url(), url, 'Only the fixed page URL may travel in the address bar')
  await tab.locator('h1').first().waitFor()
  return tab
}
async function price(page, selector, expected) {
  const displayed = await page.locator(selector).textContent()
  assert.equal(Number(displayed.replace(/[^0-9.-]/g, '')), Number(expected.toFixed(2)), displayed)
}
const jobInputs = (page) =>
  page.locator('.job-inputs select').evaluateAll((rows) => rows.map((el) => Number(el.value)))

// Use a non-default profile and a shortened window to catch stale state.
async function fromLab(ctx) {
  const source = await visit(ctx, lab)
  await source.locator('.scene-select select').selectOption('3')
  await source.locator('.job-inputs select').last().selectOption('14')
  const residential = preset('residential')
  residential.jobs[0].deadline = 14
  const expected = solve(residential).plans.joint
  await price(source, labCost, expected.cost)
  for (const apply of [false, true]) {
    const tab = await popup(source, () => source.locator('.handoff-send').click(), ws)
    const review = tab.locator('dialog[open]')
    await review.locator('.review-job').waitFor()
    await source
      .locator('.handoff-status')
      .filter({ hasText: /已送到 WattShift 预览|Sent to WattShift for preview/ })
      .waitFor()
    assert.match(await review.locator('.review-job').innerText(), /08:00–14:00.*65 kW × 4 h/s)
    await price(tab, wsCost, plans.joint.cost)
    await review.locator(apply ? 'button.apply' : '.modal-foot .outline').click()
    await review.waitFor({ state: 'hidden' })
    await price(tab, wsCost, apply ? expected.cost : plans.joint.cost)
    assert.equal(await tab.getByTestId('plan').inputValue(), 'joint')
    if (apply) {
      // The receiver now acts as sender, with the original lab still open.
      await tab.getByTestId('sync').click()
      const returned = await sendToLab(tab.locator('dialog[open]'), 'replay')
      await applyReplay(returned, expected, 0, residential.jobs[0].duration)
      assert.deepEqual(await jobInputs(source), [8, 14])
    }
    await tab.close()
  }
}

async function checkLedger(page, plan) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page
      .locator('.chart-panel .panel-heading')
      .getByRole('button', { name: 'CSV', exact: true })
      .click(),
  ])
  const csv = await readFile(await download.path(), 'utf8')
  await download.delete()
  const [header, ...rows] = csv
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split(','))
  const columns = {
    hour: 'hour',
    load_kw: 'load',
    pv_kw: 'pv',
    price: 'price',
    grid_kw: 'grid',
    charge_kw: 'charge',
    discharge_kw: 'discharge',
    end_kwh: 'energy',
    end_soc_fraction: 'soc',
    curtailed_kw: 'curtailed',
    loss_kwh: 'loss',
    cost_cny: 'cost',
  }
  assert.deepEqual(header, Object.keys(columns))
  assert.equal(rows.length, 24)
  let maxDiff = 0
  for (const [h, cols] of rows.entries()) {
    assert.equal(cols.length, header.length)
    for (const [index, field] of header.entries()) {
      const expected = plan.simulation.rows[h][columns[field]]
      const diff = Math.abs(Number(cols[index]) - expected)
      assert.ok(
        cols[index].trim() && diff < 1e-9,
        `hour ${h}, ${field}: ${cols[index]} vs ${expected}`,
      )
      maxDiff = Math.max(maxDiff, diff)
    }
  }
  console.log(
    `  Lab CSV: ${rows.length} × ${header.length} values, max |Δ| = ${maxDiff.toExponential(3)}`,
  )
}

async function sendToLab(dialog, mode) {
  const name = mode === 'single' ? /只发一项任务|One job only/ : /复算整组排程|Replay all starts/
  await dialog.getByRole('button', { name }).click()
  const tab = await popup(dialog.page(), () => dialog.locator('.send-lab').click(), lab)
  await dialog
    .locator('.success')
    .filter({ hasText: /已送至新页面预览|Ready in the new tab/ })
    .waitFor()
  await tab.locator('.handoff-preview').waitFor()
  return tab
}

async function fromWattShift(ctx, key) {
  const source = await visit(ctx, ws)
  const plan = plans[key]
  await source.getByTestId('plan').selectOption(key)
  await price(source, wsCost, plan.cost)
  await source.getByTestId('sync').click()
  const dialog = source.locator('dialog[open]')
  await dialog.locator('select').selectOption('1')
  if (key === 'joint') {
    const cancelled = await sendToLab(dialog, 'single')
    assert.match(
      await cancelled.locator('.handoff-note').innerText(),
      /只带入一项任务|Only the selected job/,
    )
    await price(cancelled, labCost, park.cost)
    await cancelled.locator('.handoff-preview .dialog-actions .btn:not(.primary)').click()
    await price(cancelled, labCost, park.cost)
    assert.deepEqual(await jobInputs(cancelled), [8, 22])
    await cancelled.close()
  }
  const tab = await sendToLab(dialog, 'replay')
  await price(tab, labCost, park.cost)
  assert.deepEqual(await jobInputs(tab), [8, 22])
  await applyReplay(tab, plan, 1, studio.jobs[1].duration)
}

async function applyReplay(tab, plan, index, duration) {
  const review = tab.locator('.handoff-preview')
  assert.match(
    await review.locator('.handoff-note').innerText(),
    /其余任务已计入基础负荷|Other jobs are included/,
  )
  await review.locator('.dialog-actions .primary').click()
  await review.waitFor({ state: 'hidden' })
  const start = plan.starts[index]
  assert.deepEqual(await jobInputs(tab), [start, start + duration])
  assert.equal(
    await tab
      .locator('.job-plans button')
      .nth(plan.simulation.strategy === 'baseline' ? 1 : 3)
      .getAttribute('aria-pressed'),
    'true',
  )
  await price(tab, labCost, plan.cost)
  await checkLedger(tab, plan)
}

// A same-origin sibling tab sends a valid envelope. Wait until the message
// actually arrives, then compare it with an identical message from the opener.
async function unrelated(ctx) {
  const opener = await visit(ctx, lab)
  await opener.evaluate(() => {
    window.receipts = 0
    window.addEventListener('message', (e) => {
      if (e.source !== window.recipient) return
      if (e.data?.type === 'READY') window.ready = true
      if (e.data?.type === 'RECEIVED') window.receipts++
      if (e.data?.type === 'PROBE_DELIVERED') window.delivered = true
    })
  })
  const target = await popup(
    opener,
    () =>
      opener.evaluate((url) => {
        window.recipient = window.open(url, '_blank')
      }, ws),
    ws,
  )
  await opener.waitForFunction(() => window.ready === true)
  const other = await popup(
    opener,
    () =>
      opener.evaluate((url) => {
        window.open(url, '_blank')
      }, lab),
    lab,
  )
  await target.evaluate(() =>
    window.addEventListener('message', (e) => {
      if (e.data?.type === 'PROFILE' && e.source !== window.opener)
        window.opener.postMessage({ type: 'PROBE_DELIVERED' }, location.origin)
    }),
  )
  const envelope = {
    channel: 'EnergyStorageLab.WattShift/v1',
    from: 'lab',
    type: 'PROFILE',
    profile: labProfile(preset('park'), 0, 'single', park.starts),
  }
  await other.evaluate(
    (data) => window.opener.recipient.postMessage(data, location.origin),
    envelope,
  )
  await opener.waitForFunction(() => window.delivered === true)
  assert.equal(await opener.evaluate(() => window.receipts), 0)
  assert.equal(await target.locator('dialog[open]').count(), 0)
  await price(target, wsCost, plans.joint.cost)
  await opener.evaluate((data) => window.recipient.postMessage(data, location.origin), envelope)
  await target.locator('dialog[open] .review-job').waitFor()
  await opener.waitForFunction(() => window.receipts === 1)
  await price(target, wsCost, plans.joint.cost)
}

try {
  console.log(live ? 'Public sites' : 'Local dist files at the two production URLs')
  await scenario('Lab → WattShift → Lab: preview, cancel, apply and replay', fromLab)
  await scenario('WattShift → Lab: single-job preview and joint replay', (ctx) =>
    fromWattShift(ctx, 'joint'),
  )
  await scenario('WattShift → Lab: no-storage replay', (ctx) => fromWattShift(ctx, 'shift'))
  await scenario('Unrelated same-origin window ignored, opener accepted', unrelated)
} finally {
  await browser.close()
}
