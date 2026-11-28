import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright-core'

const BASE = process.env.TEST_BASE_URL || 'http://localhost:5173'
const SHOTS = process.env.TEST_SHOT_DIR
let browser
before(async () => { browser = await chromium.launch({ channel: 'msedge', headless: true }) })
after(async () => { await browser?.close() })

async function setup(t, query = '', { counts = {}, lang = 'ko', theme } = {}) {
  const context = await browser.newContext({ viewport: { width: 375, height: 667 } })
  t.after(() => context.close())
  const page = await context.newPage()
  const errors = []
  const requests = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (request) => requests.push(request.url()))
  await page.route('**/api/me', (route) => route.fulfill({ json: { loggedIn: false } }))
  await page.route('**/rest/v1/settings*', (route) => route.fulfill({ json: [] }))
  await page.route('**/api/together?*', (route) => route.fulfill({ json: { days: {}, participants: 0 } }))
  await page.route('**/api/weather', (route) => route.fulfill({ json: { snowing: false } }))
  await page.addInitScript(({ counts, lang, theme }) => {
    if (localStorage.getItem('haggadah.v1')) return
    const d = new Date(Date.now() + 9 * 60 * 60 * 1000)
    d.setUTCDate(d.getUTCDate() - d.getUTCDay())
    localStorage.setItem('haggadah.verseCache', JSON.stringify({ data: {
      id: d.toISOString().slice(0, 10), reference: '시편', bodyKo: '말씀을 읊조려요', bodyEn: 'Recite the Word',
    } }))
    localStorage.setItem('haggadah.kakaoNudge', '1')
    localStorage.setItem('haggadah.v1', JSON.stringify({ lang, counts }))
    if (theme) localStorage.setItem('haggadah.theme', theme)
  }, { counts, lang, theme })
  await page.goto(`${BASE}/${query}`)
  await page.waitForFunction(() => /읊조려요|Recite/.test(document.getElementById('verse-body').innerText))
  return { page, errors, requests }
}

test('without the preview parameter nothing is loaded or shown', async (t) => {
  const { page, errors, requests } = await setup(t, '?advent-date=2026-12-10')
  await page.locator('#btn-stats').click()
  await page.waitForTimeout(300)
  assert.equal(await page.locator('#btn-advent').count(), 0)
  assert.equal(await page.locator('#advent-dialog').count(), 0)
  assert.equal(requests.filter((url) => /advent/.test(url.replace(/\?.*$/, ''))).length, 0)
  assert.deepEqual(errors, [])
})

test('preview stays on across visits and turns off again', async (t) => {
  const { page } = await setup(t, '?preview=on&advent-date=2026-12-10')
  await page.locator('#btn-advent').waitFor({ state: 'attached' })
  await page.goto(`${BASE}/`)
  await page.locator('#btn-advent').waitFor({ state: 'attached' })
  await page.goto(`${BASE}/?preview=off`)
  await page.waitForFunction(() => /읊조려요/.test(document.getElementById('verse-body').innerText))
  await page.waitForTimeout(300)
  assert.equal(await page.locator('#btn-advent').count(), 0)
})

test('outside December the entry stays hidden even in preview', async (t) => {
  const { page, errors } = await setup(t, '?preview=advent&advent-date=2026-11-28')
  await page.locator('#btn-advent').waitFor({ state: 'attached' })
  await page.locator('#btn-stats').click()
  assert.ok(await page.locator('#btn-advent').isHidden())
  assert.deepEqual(errors, [])
})

test('doors follow the daily record', async (t) => {
  const counts = { '2026-12-01': 3, '2026-12-02': 100, '2026-12-05': 140 }
  const { page, errors } = await setup(t, '?preview=on&advent-date=2026-12-10', { counts })
  await page.locator('#btn-advent').waitFor({ state: 'attached' })
  await page.locator('#btn-stats').click()
  assert.match(await page.locator('#btn-advent').innerText(), /3개의 문을 열었어요/)
  await page.locator('#btn-advent').click()
  const state = (day) => page.locator(`.advent-door[data-day="${day}"]`).getAttribute('class')
  assert.match(await state(1), /is-open/)
  assert.match(await state(2), /is-star/)
  assert.match(await state(3), /is-missed/)
  assert.match(await state(5), /is-star/)
  assert.match(await state(10), /is-waiting/)
  assert.match(await state(11), /is-locked/)
  assert.ok(await page.locator('.advent-door[data-day="11"]').isDisabled())
  assert.ok(await page.locator('.advent-door[data-day="25"]').isDisabled())
  assert.equal(await page.locator('.advent-door-star').count(), 2)
  assert.match(await page.locator('#advent-summary').innerText(), /24개의 문 가운데 3개/)
  for (const width of [320, 375, 768]) {
    await page.setViewportSize({ width, height: 667 })
    assert.ok(await page.locator('#advent-dialog').evaluate((el) => el.scrollWidth <= el.clientWidth))
  }
  await page.setViewportSize({ width: 375, height: 667 })
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/advent-doors.png` })

  // 지난 날의 묵상은 참여하지 않았어도 읽을 수 있다.
  await page.locator('.advent-door[data-day="3"]').click()
  assert.match(await page.locator('#advent-detail-status').innerText(), /함께하지 못한 날/)
  assert.match(await page.locator('#advent-detail-text').innerText(), /기다리고 있는 일/)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/advent-detail.png` })
  await page.keyboard.press('Escape')
  assert.ok(await page.locator('#advent-doors').isVisible())
  assert.ok(await page.locator('.advent-door[data-day="3"]').evaluate((el) => el === document.activeElement))

  // 오늘의 묵상은 문을 열기 전에는 가려 둔다.
  await page.locator('.advent-door[data-day="10"]').click()
  assert.match(await page.locator('#advent-detail-text').innerText(), /문 뒤에서 기다리고/)
  await page.locator('#advent-back').click()
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('#advent-dialog').evaluate((el) => el.open), false)
  assert.ok(await page.locator('#btn-advent').evaluate((el) => el === document.activeElement))
  assert.deepEqual(errors, [])
})

test('the first recitation of the day opens the door and is saved under the real date', async (t) => {
  const { page, errors } = await setup(t, '?preview=on&advent-date=2026-12-10')
  await page.locator('#btn-advent').waitFor({ state: 'attached' })
  await page.locator('#btn-increase').click()
  assert.match(await page.locator('#toast').innerText(), /12월 10일의 문이 열렸어요/)
  await page.locator('#btn-increase').click()
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('haggadah.v1')).counts)
  const realToday = await page.evaluate(() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })
  assert.deepEqual(saved, { [realToday]: 2 })
  await page.locator('#btn-stats').click()
  assert.match(await page.locator('#btn-advent').innerText(), /1개의 문을 열었어요/)
  await page.locator('#btn-advent').click()
  await page.locator('.advent-door[data-day="10"]').click()
  assert.match(await page.locator('#advent-detail-status').innerText(), /문이 열렸어요 · 2회/)
  assert.match(await page.locator('#advent-detail-text').innerText(), /맡기지 못하고/)
  assert.deepEqual(errors, [])
})

test('Christmas message, English text, and the demo pattern', async (t) => {
  const { page, errors } = await setup(t, '?preview=on&advent-date=2026-12-25&advent-demo=on', { lang: 'en', theme: 'midnight' })
  await page.locator('#btn-advent').waitFor({ state: 'attached' })
  await page.locator('#btn-stats').click()
  assert.match(await page.locator('#btn-advent').innerText(), /18 doors opened/)
  await page.locator('#btn-advent').click()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/advent-midnight.png` })
  await page.locator('.advent-door[data-day="25"]').click()
  assert.match(await page.locator('#advent-detail-text').innerText(), /Merry Christmas/)
  assert.deepEqual(errors, [])
})
