// Capture the offline release with no access to the network or saved preferences.
import { chromium } from 'playwright'
import { pathToFileURL } from 'node:url'
import { mkdir } from 'node:fs/promises'
const channel = process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined)
const browser = await chromium.launch({ channel })
const file = pathToFileURL('release/WattShift.html')
await mkdir('docs/images', { recursive: true })
try {
  for (const lang of ['zh', 'en']) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 1100 },
      deviceScaleFactor: 1,
      offline: true,
      locale: 'zh-CN',
      reducedMotion: 'reduce',
    })
    const target = new URL(file)
    target.searchParams.set('lang', lang)
    await page.goto(target.href)
    await page.locator('.power-row').waitFor()
    await page.evaluate(() => document.fonts.ready)
    const capture = async (name) => {
      await page.mouse.move(0, 0)
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      )
      await page.screenshot({
        path: 'docs/images/' + name + '.png',
        fullPage: true,
        animations: 'disabled',
      })
    }
    await capture('dashboard-' + lang)
    if (lang === 'zh') {
      await page.locator('.top-actions .icon').nth(1).click()
      await page.locator('nav a[href="#compare"]').click()
      await page.locator('.multi tbody').waitFor()
      await capture('compare-zh')
    }
    await page.close()
  }
} finally {
  await browser.close()
}
