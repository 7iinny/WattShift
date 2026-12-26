// Responsive layout and keyboard checks against the same file users download.
import { chromium } from 'playwright'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
const link = process.argv[2] ? new URL(process.argv[2]) : pathToFileURL('release/WattShift.html')
const channel = process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined)
const browser = await chromium.launch({ channel })
const page = await browser.newPage({
  offline: link.protocol === 'file:',
  reducedMotion: 'reduce',
  locale: 'zh-CN',
})
const problems = []
const widths = [
  320, 360, 375, 390, 425, 550, 640, 700, 705, 768, 840, 970, 1024, 1140, 1280, 1440, 1920,
]
page.on('pageerror', (err) => problems.push(err.message))
page.setDefaultTimeout(8500)
async function measure(note) {
  const issues = await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    const hits = []
    if (document.documentElement.scrollWidth > innerWidth + 1)
      hits.push('page ' + document.documentElement.scrollWidth + 'px')
    for (const el of document.querySelectorAll(
      'nav, nav a, .brand, .heading, .main-tools, .top, .kpi-value, .overview p, .delta, .panel-title, .factors, .weather-result, .weather-bar, .tools, .config-tools, .run-bar,.timeline-grid,.timeline-foot,.lane,.job-info,.battery-head,.balance,.lesson,.notes,.audit,.triple,.scan-info,.power-legend,dialog[open],.modal-wrap,.modal-body,.modal-foot,.form-grid,.action-area,.modal-head,.check-card,.signal-head,.segments,.data-grid,.charge-state,.soc-current',
    )) {
      if (el.clientWidth && el.scrollWidth > el.clientWidth + 2)
        hits.push((el.className || el.localName) + ' +' + (el.scrollWidth - el.clientWidth))
    }
    const overlap = (a, b) => {
      const x = document.querySelector(a)?.getBoundingClientRect(),
        y = document.querySelector(b)?.getBoundingClientRect()
      if (
        x?.width &&
        y?.width &&
        Math.min(x.right, y.right) - Math.max(x.left, y.left) > 3 &&
        Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 4
      )
        hits.push(a + ' intersects ' + b)
    }
    overlap('.heading h1', '.site')
    overlap('.power-legend .legend', '.power-legend .hour-control')
    overlap('.plan-select', '.settings')
    overlap('nav', '.top-actions')
    return hits
  })
  for (const issue of issues) problems.push(note + ' ' + issue)
}
try {
  for (const [lang, theme] of [
    ['zh', 'light'],
    ['en', 'dark'],
  ]) {
    const url = new URL(link)
    url.searchParams.set('lang', lang)
    url.searchParams.set('theme', theme)
    await page.goto(url.href)
    await page.locator('h1').waitFor()
    for (const [tab, ready] of Object.entries({
      schedule: '.timeline',
      compare: '.multi tbody',
      solar: '.experiment',
      guide: '.lessons',
      ledger: '.ledger',
    })) {
      await page.locator('nav a[href="#' + tab + '"]').click()
      await page.locator(ready).first().waitFor()
      for (const w of widths) {
        await page.setViewportSize({ width: w, height: Math.max(640, Math.min(980, 2 * w)) })
        await measure([tab, w, lang].join(' '))
      }
    }
    await page.locator('nav a[href="#schedule"]').click()
    for (const sel of [
      '.job-info',
      '.main-tools .primary',
      '.main-tools .edit-data',
      '.main-tools .outline:not(.edit-data)',
      '.sync',
      '.settings',
    ]) {
      await page.locator(sel).first().click()
      await page.locator('dialog[open]').waitFor()
      for (const w of [320, 390, 800, 1440]) {
        await page.setViewportSize({ width: w, height: w < 500 ? 640 : 900 })
        await measure([sel, w, lang].join(' '))
      }
      await page.keyboard.press('Escape')
      await page.locator('dialog').waitFor({ state: 'hidden' })
    }
  }
  assert.deepEqual(problems, [])
  console.log(`PASS ${widths.length} widths × 2 languages × 5 views and 48 dialog layouts`)
} finally {
  await browser.close()
}
