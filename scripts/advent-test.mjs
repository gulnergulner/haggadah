import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright-core'

// 시험용 날짜는 실제 날짜의 기록과 겹치지 않도록 지난해(2025년 12월)를 쓴다.
const BASE = process.env.TEST_BASE_URL || 'http://localhost:5173'
const SHOTS = process.env.TEST_SHOT_DIR
let browser
before(async () => { browser = await chromium.launch({ channel: 'msedge', headless: true }) })
after(async () => { await browser?.close() })

async function setup(t, query = '', { counts = {}, lang = 'ko', theme, features = null } = {}) {
  const context = await browser.newContext({ viewport: { width: 375, height: 667 } })
  t.after(() => context.close())
  const page = await context.newPage()
  const errors = []
  const requests = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (request) => requests.push(request.url()))
  await page.route('**/api/me', (route) => route.fulfill({ json: { loggedIn: false } }))
  await page.route('**/rest/v1/settings*', (route) => route.fulfill({ json: features && route.request().url().includes('eq.features') ? [{ value: features }] : [] }))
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
  const { page, errors, requests } = await setup(t, '?advent-date=2025-12-10')
  await page.locator('#btn-stats').click()
  await page.waitForTimeout(300)
  assert.equal(await page.locator('#btn-advent').count(), 0)
  assert.equal(await page.locator('#advent-dialog').count(), 0)
  assert.equal(requests.filter((url) => /advent/.test(url.replace(/\?.*$/, ''))).length, 0)
  assert.deepEqual(errors, [])
})

test('preview is not remembered: without the parameter the next visit is the normal screen', async (t) => {
  const { page } = await setup(t, '?preview=on&advent-date=2025-12-10')
  await page.locator('#btn-advent').waitFor({ state: 'attached' })
  // 예전 버전이 저장해 둔 설정도 다시 켜지지 않는다.
  await page.evaluate(() => localStorage.setItem('haggadah.preview', 'on'))
  await page.goto(`${BASE}/`)
  await page.waitForFunction(() => /읊조려요/.test(document.getElementById('verse-body').innerText))
  await page.waitForTimeout(1500)
  assert.equal(await page.locator('#btn-advent, #advent-strip, .snow-layer').count(), 0)
  assert.equal(await page.evaluate(() => localStorage.getItem('haggadah.preview')), null)
})

test('outside December the entry stays hidden even in preview', async (t) => {
  const { page, errors } = await setup(t, '?preview=advent&advent-date=2026-11-28')
  await page.locator('#btn-advent').waitFor({ state: 'attached' })
  await page.locator('#btn-stats').click()
  assert.ok(await page.locator('#btn-advent').isHidden())
  assert.deepEqual(errors, [])
})

test('doors follow the daily record', async (t) => {
  const counts = { '2025-12-01': 3, '2025-12-02': 100, '2025-12-05': 140 }
  const { page, errors } = await setup(t, '?preview=on&advent-date=2025-12-10', { counts })
  await page.locator('#btn-advent').waitFor({ state: 'attached' })
  await page.locator('#btn-stats').click()
  assert.match(await page.locator('#btn-advent').innerText(), /3조각을 모았어요/)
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
  assert.match(await page.locator('#advent-summary').innerText(), /24조각 가운데 3조각/)
  for (const width of [320, 375, 768]) {
    await page.setViewportSize({ width, height: 667 })
    assert.ok(await page.locator('#advent-dialog').evaluate((el) => el.scrollWidth <= el.clientWidth))
  }
  await page.setViewportSize({ width: 375, height: 667 })
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/advent-doors.png` })

  // 읊조리지 못한 날도 날짜를 누르면 조각을 얻는다.
  await page.locator('.advent-door[data-day="3"]').click()
  assert.match(await page.locator('#advent-detail-status').innerText(), /^조각을 모았어요$/)
  assert.match(await page.locator('#advent-piece-name').innerText(), /^약속$/)
  assert.match(await page.locator('#advent-piece-ref').innerText(), /이사야 7:14/)
  assert.match(await page.locator('#advent-detail-text').innerText(), /기다리고 있는 일/)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/advent-detail.png` })
  await page.keyboard.press('Escape')
  assert.ok(await page.locator('#advent-doors').isVisible())
  assert.ok(await page.locator('.advent-door[data-day="3"]').evaluate((el) => el === document.activeElement))
  assert.match(await state(3), /is-open/)
  assert.match(await page.locator('#advent-summary').innerText(), /24조각 가운데 4조각/)
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('haggadah.advent'))), { 2025: [3] })

  // 오늘도 읊조리기 전에 눌러서 조각을 얻을 수 있다.
  await page.locator('.advent-door[data-day="10"]').click()
  assert.match(await page.locator('#advent-detail-text').innerText(), /맡기지 못하고/)
  assert.match(await page.locator('#advent-piece-name').innerText(), /^평화의 길$/)
  await page.locator('#advent-back').click()
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('#advent-dialog').evaluate((el) => el.open), false)
  assert.ok(await page.locator('#btn-advent').evaluate((el) => el === document.activeElement))
  // 눌러서 얻은 조각은 다시 접속해도 남아 있다.
  await page.reload()
  await page.locator('.advent-chip[data-day="3"] .advent-piece-mark').waitFor()
  assert.equal(await page.locator('.advent-chip[data-day="4"] .advent-piece-mark').count(), 0)
  assert.deepEqual(errors, [])
})

test('the first recitation of the day opens the door and is saved under the real date', async (t) => {
  const { page, errors } = await setup(t, '?preview=on&advent-date=2025-12-10')
  await page.locator('#btn-advent').waitFor({ state: 'attached' })
  await page.locator('#btn-increase').click()
  assert.match(await page.locator('#toast').innerText(), /12월 10일의 문이 열렸어요 · 평화의 길/)
  await page.locator('#btn-increase').click()
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('haggadah.v1')).counts)
  const realToday = await page.evaluate(() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })
  assert.deepEqual(saved, { [realToday]: 2 })
  await page.locator('#btn-stats').click()
  assert.match(await page.locator('#btn-advent').innerText(), /1조각을 모았어요/)
  await page.locator('#btn-advent').click()
  await page.locator('.advent-door[data-day="10"]').click()
  assert.match(await page.locator('#advent-detail-status').innerText(), /문이 열렸어요 · 2회/)
  assert.match(await page.locator('#advent-piece-name').innerText(), /^평화의 길$/)
  assert.match(await page.locator('#advent-piece-ref').innerText(), /누가복음 1:78-79/)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/advent-piece.png` })
  assert.match(await page.locator('#advent-detail-text').innerText(), /맡기지 못하고/)
  assert.deepEqual(errors, [])
})

test('Christmas message, English text, and the demo pattern', async (t) => {
  const { page, errors } = await setup(t, '?preview=on&advent-date=2025-12-25&advent-demo=on', { lang: 'en', theme: 'midnight' })
  await page.locator('#btn-advent').waitFor({ state: 'attached' })
  await page.locator('#btn-stats').click()
  assert.match(await page.locator('#btn-advent').innerText(), /18 pieces collected/)
  await page.locator('#btn-advent').click()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/advent-midnight.png` })
  await page.locator('.advent-door[data-day="25"]').click()
  assert.match(await page.locator('#advent-detail-text').innerText(), /Merry Christmas/)
  assert.ok(await page.locator('#advent-detail-piece').isHidden())
  assert.deepEqual(errors, [])
})

test('the date strip above the dock lists 1 to 24 and opens that day', async (t) => {
  const counts = { '2025-12-01': 3, '2025-12-02': 100 }
  const { page, errors } = await setup(t, '?preview=on&advent-date=2025-12-10&snow=on', { counts })
  await page.locator('#advent-strip .advent-chip').first().waitFor()
  assert.deepEqual(await page.locator('#advent-strip .advent-chip').evaluateAll((chips) => chips.map((chip) => chip.dataset.day)),
    Array.from({ length: 24 }, (_, i) => String(i + 1)))
  // 문을 연 날은 숫자 대신 그날의 조각이 놓인다.
  assert.equal(await page.locator('.advent-chip[data-day="1"] .advent-piece-mark').innerText(), '🕯️')
  assert.equal(await page.locator('.advent-chip[data-day="3"] .advent-piece-mark').count(), 0)
  const state = (day) => page.locator(`.advent-chip[data-day="${day}"]`).getAttribute('class')
  assert.match(await state(1), /is-open/)
  assert.match(await state(2), /is-star/)
  assert.match(await state(3), /is-missed/)
  assert.match(await state(10), /is-waiting/)
  assert.ok(await page.locator('.advent-chip[data-day="11"]').isDisabled())
  // 성탄 트리가 날짜 줄 위에 서고, 눈이 올 때 가지에 눈이 얹힌다.
  const treeBox = await page.locator('.advent-tree').boundingBox()
  assert.ok(Math.abs(treeBox.y + treeBox.height - (await page.locator('#advent-strip').boundingBox()).y) <= 2)
  assert.equal(await page.locator('.advent-tree').evaluate((el) => getComputedStyle(el).pointerEvents), 'none')
  await page.locator('.dock-snow').waitFor({ state: 'attached' })
  assert.equal(await page.locator('.advent-tree .tree-snow').evaluate((el) => getComputedStyle(el).display), 'block')
  // 오늘 날짜가 보이고, 말씀과 겹치지 않으며, 화면이 옆으로 넘치지 않는다.
  await expectInView(page, '.advent-chip[data-day="10"]')
  const [mainBox, stripBox, dockBox] = await Promise.all(['.verse-main', '#advent-strip', '.dock'].map((sel) => page.locator(sel).boundingBox()))
  assert.ok(mainBox.y + mainBox.height <= stripBox.y + 0.5)
  assert.ok(stripBox.y + stripBox.height <= dockBox.y + 0.5)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/advent-strip.png` })

  await page.locator('.advent-chip[data-day="1"]').click()
  assert.match(await page.locator('#advent-detail-date').innerText(), /12월 1일/)
  assert.match(await page.locator('#advent-detail-text').innerText(), /성탄/)
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('#advent-dialog').evaluate((el) => el.open), false)
  assert.ok(await page.locator('.advent-chip[data-day="1"]').evaluate((el) => el === document.activeElement))

  // 펼친 채로 이전 날·다음 날로 넘긴다. 처음과 오늘에서 멈춘다.
  await page.locator('.advent-chip[data-day="2"]').click()
  assert.ok(await page.locator('#advent-prev').isEnabled())
  await page.locator('#advent-prev').click()
  assert.match(await page.locator('#advent-detail-date').innerText(), /12월 1일/)
  assert.match(await page.locator('#advent-piece-ref').innerText(), /이사야 9:2/)
  assert.ok(await page.locator('#advent-prev').isDisabled())
  assert.ok(await page.locator('#advent-back').evaluate((el) => el === document.activeElement))
  await page.locator('#advent-next').click()
  await page.keyboard.press('ArrowRight')
  assert.match(await page.locator('#advent-detail-date').innerText(), /12월 3일/)
  for (let n = 0; n < 9; n++) await page.keyboard.press('ArrowRight')
  assert.match(await page.locator('#advent-detail-date').innerText(), /12월 10일/)
  assert.ok(await page.locator('#advent-next').isDisabled())
  await page.keyboard.press('Escape')

  // 오늘의 첫 읊조림으로 줄의 문도 열린다.
  await page.locator('#btn-increase').click()
  assert.match(await state(10), /is-open/)
  assert.deepEqual(errors, [])
})

async function expectInView(page, selector) {
  const box = await page.locator(selector).boundingBox()
  assert.ok(box.x >= 0 && box.x + box.width <= page.viewportSize().width, `${selector} is off screen`)
}

test('the date strip is absent outside December', async (t) => {
  const { page } = await setup(t, '?preview=on&advent-date=2026-11-28')
  await page.locator('#advent-strip').waitFor({ state: 'attached' })
  assert.ok(await page.locator('#advent-strip').isHidden())
  assert.ok(await page.locator('.advent-tree').isHidden())
})

test('once released, the next visit lays out the Advent strip from the first paint', async (t) => {
  const { page, errors } = await setup(t, '', { features: { advent: true } })
  const december = await page.evaluate(() => new Date().getMonth() === 11)
  if (!december) return t.skip('실제 날짜가 12월일 때만 확인한다')
  // 첫 접속: 공개 설정을 읽은 뒤에 나타나고, 다음 접속을 위해 기억한다.
  await page.locator('#advent-strip .advent-chip').first().waitFor()
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('haggadah.features'))), ['advent'])
  const settled = await page.locator('.dock').boundingBox()
  const settledFont = await page.locator('.verse-card').evaluate((el) => el.style.fontSize)

  // 다음 접속: 날짜 줄 코드가 늦게 도착해도 조작 영역과 말씀 크기는 처음부터 제자리다.
  await page.route('**/advent.js*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1200))
    return route.continue()
  })
  await page.reload()
  await page.waitForFunction(() => /읊조려요/.test(document.getElementById('verse-body').innerText))
  assert.equal(await page.locator('#advent-strip').count(), 0)
  assert.ok(await page.evaluate(() => document.body.classList.contains('advent-reserved')))
  assert.ok(Math.abs((await page.locator('.dock').boundingBox()).y - settled.y) <= 0.5)
  assert.equal(await page.locator('.verse-card').evaluate((el) => el.style.fontSize), settledFont)
  await page.locator('#advent-strip .advent-chip').first().waitFor()
  assert.equal(await page.evaluate(() => document.body.classList.contains('advent-reserved')), false)
  assert.ok(Math.abs((await page.locator('.dock').boundingBox()).y - settled.y) <= 0.5)
  assert.equal(await page.locator('.verse-card').evaluate((el) => el.style.fontSize), settledFont)
  assert.deepEqual(errors, [])
})

test('the date strip centres today, follows rotation, and leaves a user scroll alone', async (t) => {
  const { page, errors } = await setup(t, '?preview=on&advent-date=2025-12-12')
  await page.locator('.advent-chip[aria-current="date"]').waitFor()
  const offCentre = () => page.evaluate(() => {
    const strip = document.getElementById('advent-strip').getBoundingClientRect()
    const chip = document.querySelector('.advent-chip[aria-current="date"]').getBoundingClientRect()
    return Math.abs(chip.left + chip.width / 2 - (strip.left + strip.width / 2))
  })
  assert.ok(await offCentre() <= 1, 'today is centred on first paint')
  await page.setViewportSize({ width: 667, height: 375 })
  await page.waitForFunction(() => {
    const strip = document.getElementById('advent-strip').getBoundingClientRect()
    const chip = document.querySelector('.advent-chip[aria-current="date"]').getBoundingClientRect()
    return Math.abs(chip.left + chip.width / 2 - (strip.left + strip.width / 2)) <= 1
  })
  // 직접 넘겨 본 뒤에는 화면 크기가 바뀌어도 위치를 그대로 둔다.
  await page.locator('#advent-strip').dispatchEvent('pointerdown')
  await page.evaluate(() => { document.getElementById('advent-strip').scrollLeft = 0 })
  await page.setViewportSize({ width: 375, height: 667 })
  await page.waitForTimeout(200)
  assert.equal(await page.evaluate(() => document.getElementById('advent-strip').scrollLeft), 0)
  assert.deepEqual(errors, [])
})
