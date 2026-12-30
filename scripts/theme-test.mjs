import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright-core'

const BASE = process.env.TEST_BASE_URL || 'http://localhost:5173'
let browser
before(async () => { browser = await chromium.launch({ channel: 'msedge', headless: true }) })
after(async () => { await browser?.close() })

test('aqua is the default, and a theme someone chose is kept', async (t) => {
  const context = await browser.newContext({ viewport: { width: 375, height: 667 } })
  t.after(() => context.close())
  const page = await context.newPage()
  await page.route('**/api/**', (route) => route.fulfill({ json: { loggedIn: false } }))
  await page.route(/supabase\.co\//, (route) => route.fulfill({ json: [] }))
  const theme = () => page.evaluate(() => [document.documentElement.dataset.theme, document.getElementById('theme-select').value])
  const visit = async (saved) => {
    await page.goto(`${BASE}/`)
    await page.evaluate((value) => (value ? localStorage.setItem('haggadah.theme', value) : localStorage.removeItem('haggadah.theme')), saved)
    await page.reload()
    await page.waitForFunction(() => document.getElementById('theme-select').value)
  }
  if (process.env.TEST_SHOT_DIR) { await visit(null); await page.waitForTimeout(500); await page.screenshot({ path: `${process.env.TEST_SHOT_DIR}/theme-default.png` }) }
  for (const [saved, shown] of [[null, 'aqua'], ['unknown', 'aqua'], ['modern', 'original'],
    ...['aqua', 'original', 'liquid-glass', 'paper', 'forest', 'midnight'].map((name) => [name, name])]) {
    await visit(saved)
    assert.deepEqual(await theme(), [shown, shown], String(saved))
  }
  await page.locator('#theme-select').evaluate((el) => { el.value = 'liquid-glass'; el.dispatchEvent(new Event('change')) })
  await page.reload()
  assert.equal((await theme())[0], 'liquid-glass')
})
