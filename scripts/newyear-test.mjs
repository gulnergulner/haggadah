import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright-core'
import { createNewYearCardHandler } from '../api/newyear-card.js'
import { NEW_YEAR_CARDS } from '../src/newyear-content.js'
import { newYearSeason } from '../src/newyear-state.js'

const BASE = process.env.TEST_BASE_URL || 'http://localhost:5173'
const SHOTS = process.env.TEST_SHOT_DIR
let browser
before(async () => { browser = await chromium.launch({ channel: 'msedge', headless: true }) })
after(async () => { await browser?.close() })

test('cards are complete and the season runs from Dec 31 to Jan 31', () => {
  assert.equal(new Set(NEW_YEAR_CARDS.map((card) => card.id)).size, NEW_YEAR_CARDS.length)
  for (const card of NEW_YEAR_CARDS) {
    for (const text of [card.ko, card.en, card.ref.ko, card.ref.en]) assert.ok(text && text === text.trim(), card.id)
    assert.match(card.ko, /^[가-힣 ,]+$/, card.id)
  }
  for (const [day, active, year] of [['2026-12-30', false, 2026], ['2026-12-31', true, 2027],
    ['2027-01-01', true, 2027], ['2027-01-31', true, 2027], ['2027-02-01', false, 2027]]) {
    assert.deepEqual(newYearSeason(day), { active, year }, day)
  }
})

test('card API requires login, validates input, and hides database errors', async () => {
  const call = async (body, { method = 'PUT', uid = 'user', at = '2026-12-31T00:00:00+09:00', save } = {}) => {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v }, status(c) { this.code = c; return this }, json(d) { this.data = d; return this } }
    await createNewYearCardHandler({ session: () => uid, now: () => Date.parse(at), save: save || (async (id, year, card) => ({ cards: { [year]: card }, pointsSpent: 0 })) })({ method, body }, res)
    assert.equal(res.headers['Cache-Control'], 'no-store')
    return res
  }
  const card = NEW_YEAR_CARDS[0].id
  assert.deepEqual((await call({ year: 2027, card })).data, { cards: { 2027: card }, pointsSpent: 0 })
  assert.equal((await call({ year: 2027, card }, { uid: null })).code, 401)
  assert.equal((await call({ year: 2027, card }, { method: 'GET' })).code, 405)
  assert.equal((await call({ year: 2027, card }, { at: '2026-11-30T23:59:59+09:00' })).code, 400)
  assert.equal((await call({ year: 2027, card }, { at: '2028-06-01T00:00:00+09:00' })).code, 200)
  for (const body of [undefined, {}, { year: 2028, card }, { year: '2027', card }, { year: 2027, card: 'nope' }, { year: 2027, card: [card] }, { year: 2027, card, redraw: 'yes' }]) {
    assert.equal((await call(body)).code, 400)
  }
  assert.equal((await call({ year: 2027, card }, { save: async () => null })).code, 404)
  const failed = await call({ year: 2027, card }, { save: async () => { throw new Error('private detail') } })
  assert.equal(failed.code, 500)
  assert.doesNotMatch(JSON.stringify(failed.data), /private/)
})

async function setup(t, { query = '?preview=newyear', at = '2027-01-01T09:00:00+09:00', account = null, cards = {}, local = null,
  lang = 'ko', theme, features = null, width = 375,
  xp = 0, spent = 0, total = 0, days = 0 } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 667 }, timezoneId: 'Asia/Seoul' })
  t.after(() => context.close())
  const page = await context.newPage()
  await page.clock.setFixedTime(new Date(at))
  const s = { page, errors: [], puts: [], account, cards: { ...cards }, code: 200, requests: [], spent }
  page.on('pageerror', (error) => s.errors.push(error.message))
  page.on('request', (request) => s.requests.push(request.url()))
  await page.route('**/api/me', (route) => route.fulfill({ json: s.account
    ? { loggedIn: true, trophyCacheId: s.account, nickname: '말씀새싹', harupingXp: xp + (s.earned || 0),
      haggadah: { counts: {}, total, achievedDays: days, bestStreak: 0, newYearCards: s.cards, pointsSpent: s.spent } }
    : { loggedIn: false } }))
  // 기본값은 카카오 화면에서 연계를 취소하고 돌아오는 경우
  await page.route('**/api/auth/kakao', (route) => {
    s.logins = (s.logins || 0) + 1
    if (s.connectAs) s.account = s.connectAs
    return route.fulfill({ status: 302, headers: { Location: `${BASE}/?login=${s.connectAs ? 'ok' : 'failed'}` } })
  })
  await page.route('**/api/auth/logout', (route) => { s.account = null; return route.fulfill({ json: { ok: true } }) })
  await page.route('**/api/haggadah-state', (route) => route.fulfill({ json: { ok: true } }))
  await page.route('**/api/newyear-card', (route) => {
    const body = route.request().postDataJSON()
    s.puts.push(body)
    if (s.code === 200) {
      const list = [].concat(s.cards[body.year] || [])
      const paid = list.length > 0 && body.redraw && !list.includes(body.card) && total + days * 100 + xp + (s.earned || 0) + 100 - s.spent >= 100
      if (paid) s.spent += 100
      if (paid || !list.length) s.cards = { ...s.cards, [body.year]: [...list, body.card] }
    }
    return route.fulfill({ status: s.code, json: s.code === 200 ? { cards: s.cards, pointsSpent: s.spent } : { error: 'x' } })
  })
  await page.route('**/api/together?*', (route) => route.fulfill({ json: { days: {}, participants: 0 } }))
  await page.route('**/api/weather', (route) => route.fulfill({ json: { snowing: false } }))
  await page.route('**/rest/v1/settings*', (route) => route.fulfill({
    json: features && route.request().url().includes('eq.features') ? [{ value: features }] : [] }))
  await page.addInitScript(({ lang, theme, local }) => {
    if (localStorage.getItem('haggadah.v1')) return
    const d = new Date(Date.now() + 9 * 60 * 60 * 1000)
    d.setUTCDate(d.getUTCDate() - d.getUTCDay())
    localStorage.setItem('haggadah.verseCache', JSON.stringify({ data: {
      id: d.toISOString().slice(0, 10), reference: '시편', bodyKo: '말씀을 읊조려요', bodyEn: 'Recite the Word',
    } }))
    localStorage.setItem('haggadah.kakaoNudge', '1')
    localStorage.setItem('haggadah.v1', JSON.stringify({ lang, counts: {} }))
    if (theme) localStorage.setItem('haggadah.theme', theme)
    if (local) localStorage.setItem('haggadah.newyear', JSON.stringify(local))
  }, { lang, theme, local })
  s.visit = async (next = query) => {
    await page.goto(`${BASE}/${next}`)
    await page.waitForFunction(() => /읊조려요|Recite/.test(document.getElementById('verse-body').innerText))
  }
  s.local = () => page.evaluate(() => JSON.parse(localStorage.getItem('haggadah.newyear')))
  s.text = (id) => page.locator(`#${id}`).innerText()
  s.ready = () => page.locator('#btn-newyear').waitFor({ state: 'attached' })
  s.openDeck = async () => {
    await page.locator('#newyear-banner').click()
    await page.locator('.newyear-back:not(:disabled)').first().waitFor()
  }
  s.pick = async (n = 0) => {
    await page.locator('.newyear-back:not(:disabled)').nth(n).click()
    await page.locator('#newyear-card').waitFor()
  }
  s.toast = (pattern) => page.waitForFunction((source) => new RegExp(source).test(document.getElementById('toast').innerText), pattern)
  await s.visit()
  return s
}

test('nothing is loaded or shown until released', async (t) => {
  const s = await setup(t, { query: '?newyear-date=2027-01-01' })
  await s.page.waitForTimeout(1500)
  assert.equal(await s.page.locator('#newyear-banner, #btn-newyear, #newyear-dialog').count(), 0)
  assert.equal(await s.page.evaluate(() => document.body.classList.contains('newyear-reserved')), false)
  assert.equal(s.requests.filter((url) => /newyear(-content)?\.(js|css)/.test(url)).length, 0)
  assert.deepEqual(s.errors, [])
})

test('released by the admin: a guest draws one card, and it stays on this device', async (t) => {
  const s = await setup(t, { query: '', features: { newyear: true } })
  await s.openDeck()
  assert.equal(await s.page.locator('.newyear-back').count(), 5)
  if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/newyear-deck.png` })
  await s.pick(2)
  const { cards: { 2027: [id] } } = await s.local()
  const card = NEW_YEAR_CARDS.find((item) => item.id === id)
  assert.equal(await s.text('newyear-card-text'), card.ko)
  assert.equal(await s.text('newyear-card-ref'), card.ref.ko)
  assert.match(await s.text('newyear-status'), /이 기기에서만/)
  assert.ok(await s.page.locator('#btn-newyear-login').isVisible())
  await s.page.waitForTimeout(700)
  if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/newyear-card.png` })
  await s.page.keyboard.press('Escape')
  // 연계하지 않은 동안에는 뽑은 뒤에도 하단 안내가 남는다.
  assert.ok(await s.page.locator('#newyear-banner').isVisible())
  await s.page.waitForFunction(() => document.activeElement.id === 'newyear-banner', null, { timeout: 3000 })
  await s.visit()
  await s.ready()
  assert.ok(await s.page.locator('#newyear-banner').isVisible())
  await s.page.locator('#btn-stats').click()
  await s.page.locator('#btn-newyear').click()
  assert.equal(await s.text('newyear-card-text'), card.ko)
  assert.ok(await s.page.locator('#newyear-deck').isHidden())
  assert.deepEqual(s.puts, [])
  assert.deepEqual(s.errors, [])
})

test('the login button starts Kakao login, and the guest card is saved after returning', async (t) => {
  const s = await setup(t, { local: { owner: null, cards: { 2027: 'psa-23-1' } } })
  await s.ready()
  s.connectAs = 'A'
  await s.page.locator('#btn-stats').click()
  await s.page.locator('#btn-newyear').click()
  await s.page.locator('#btn-newyear-login').click()
  await s.toast('카카오 계정에 보관했어요')
  assert.deepEqual(s.puts, [{ year: 2027, card: 'psa-23-1', redraw: false }])
  assert.deepEqual(await s.local(), { owner: 'A', cards: { 2027: ['psa-23-1'] } })
  await s.page.locator('#btn-stats').click()
  await s.page.locator('#btn-newyear').click()
  assert.match(await s.text('newyear-status'), /계정에 보관했어요/)
  assert.ok(await s.page.locator('#btn-newyear-login').isHidden())
  // 이미 보관한 카드는 다시 보내지 않는다.
  await s.visit()
  await s.ready()
  await s.page.waitForTimeout(300)
  assert.equal(s.puts.length, 1)
  assert.deepEqual(s.errors, [])
})

test('a member’s card follows the account to a new device, also after the season', async (t) => {
  const s = await setup(t, { at: '2027-03-01T09:00:00+09:00', account: 'A', cards: { 2027: 'mat-6-33' } })
  await s.ready()
  await s.page.locator('#btn-stats').click()
  await s.page.locator('#btn-newyear').click()
  assert.match(await s.text('newyear-card-text'), /먼저 그의 나라와/)
  assert.ok(await s.page.locator('#newyear-banner').isHidden())
  assert.ok(await s.page.locator('#btn-newyear-redraw').isHidden())
  assert.deepEqual(s.puts, [])
  assert.deepEqual(s.errors, [])
})

test('the card saved first wins, both on login and on a simultaneous draw', async (t) => {
  const s = await setup(t, { account: 'A', cards: { 2027: 'mat-6-33' }, local: { owner: null, cards: { 2027: 'psa-23-1' } } })
  await s.toast('먼저 보관해 둔')
  assert.deepEqual((await s.local()).cards, { 2027: ['mat-6-33'] })
  assert.deepEqual(s.puts, [])

  const other = await setup(t, { account: 'A' })
  await other.openDeck()
  other.cards = { 2027: 'mat-6-33' } // 다른 기기에서 먼저 뽑았다.
  await other.pick()
  assert.match(await other.text('newyear-card-text'), /먼저 그의 나라와/)
  assert.deepEqual((await other.local()).cards, { 2027: ['mat-6-33'] })
  assert.deepEqual([...s.errors, ...other.errors], [])
})

test('a failed save keeps the card and can be retried', async (t) => {
  const s = await setup(t, { account: 'A' })
  s.code = 500
  await s.openDeck()
  await s.pick()
  const drawn = (await s.local()).cards
  assert.match(await s.text('newyear-status'), /아직 계정에 보관하지 못했어요/)
  s.code = 200
  await s.page.locator('#btn-newyear-retry').click()
  await s.page.waitForFunction(() => /계정에 보관했어요/.test(document.getElementById('newyear-status').innerText))
  assert.ok(await s.page.locator('#btn-newyear-retry').isHidden())
  assert.deepEqual(s.cards, drawn)
  assert.deepEqual(s.errors, [])
})

test('a guest is asked to connect before drawing again', async (t) => {
  const s = await setup(t)
  await s.openDeck()
  await s.pick()
  assert.ok(await s.page.locator('#btn-newyear-redraw').isHidden())
  assert.ok(await s.page.locator('#newyear-haruping').isHidden())
  assert.match(await s.text('newyear-status'), /한 번 다시 뽑을 수 있는 100 XP를 선물/)
  assert.deepEqual(s.errors, [])
})

test('drawing again spends XP and adds a card; going back or a failure costs nothing', async (t) => {
  // 하가다 130 + 달성 1일 100 + 하루핑 50 + 첫 뽑기 선물 100 − 이미 쓴 100 = 280 XP → 두 번까지
  // 한 장만 두던 예전 형식으로 저장된 카드에서 시작한다.
  const s = await setup(t, { account: 'A', cards: { 2027: 'mat-6-33' }, xp: 50, spent: 100, total: 130, days: 1 })
  const redraw = s.page.locator('#btn-newyear-redraw')
  const list = s.page.locator('#btn-newyear-list')
  await s.ready()
  await s.page.locator('#btn-stats').click()
  await s.page.locator('#btn-newyear').click()
  assert.match(await s.text('newyear-status'), /사용할 수 있는 XP 280/)
  assert.equal(await redraw.innerText(), '다시 뽑기 · 100 XP')
  assert.ok(await list.isHidden())

  await redraw.click()
  assert.match(await s.text('newyear-title'), /다시 뽑기/)
  assert.match(await s.text('newyear-status'), /100 XP를 사용해요. 지금 카드도 그대로 간직돼요[^]*사용할 수 있는 XP 280/)
  if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/newyear-redraw.png` })
  await redraw.click() // 뽑지 않고 돌아가기
  await s.page.locator('#newyear-card').waitFor()
  assert.deepEqual([s.puts.length, s.spent], [0, 100])

  s.code = 500
  await redraw.click()
  await s.pick()
  assert.match(await s.text('newyear-status'), /다시 뽑지 못했어요/)
  assert.match(await s.text('newyear-card-text'), /먼저 그의 나라와/)
  assert.deepEqual((await s.local()).cards, { 2027: ['mat-6-33'] })
  s.code = 200

  await redraw.click()
  await s.pick(1)
  const second = (await s.local()).cards[2027][1]
  assert.deepEqual(s.puts.at(-1), { year: 2027, card: second, redraw: true })
  assert.deepEqual(s.cards, { 2027: ['mat-6-33', second] })
  const text = (id) => NEW_YEAR_CARDS.find((card) => card.id === id).ko
  assert.equal(await s.text('newyear-card-text'), text(second))
  assert.match(await s.text('newyear-status'), /사용할 수 있는 XP 180/)

  await redraw.click()
  await s.pick()
  const third = s.cards[2027][2]
  assert.equal(new Set(s.cards[2027]).size, 3)
  assert.match(await s.text('newyear-status'), /20 XP가 더 필요/)
  assert.ok(await redraw.isDisabled())
  if (SHOTS) { await s.page.waitForTimeout(700); await s.page.screenshot({ path: `${SHOTS}/newyear-short.png` }) }

  // 모아 보기: 최근 카드부터 모두 보이고, 누르면 크게 본다.
  assert.equal(await list.innerText(), '보유한 카드 3장 보기')
  await list.click()
  assert.equal(await s.text('newyear-title'), '나의 말씀카드 3장')
  const minis = s.page.locator('.newyear-mini span')
  assert.deepEqual(await minis.allTextContents(), [third, second, 'mat-6-33'].map(text))
  if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/newyear-list.png` })
  await s.page.locator('.newyear-mini').nth(2).click()
  assert.match(await s.text('newyear-card-text'), /먼저 그의 나라와/)

  await s.visit()
  await s.ready()
  await s.page.locator('#btn-stats').click()
  assert.match(await s.text('st-level'), /280 XP/) // 레벨에 쓰는 XP는 그대로다.
  assert.match(await s.text('btn-newyear'), /3장/)
  await s.page.locator('#btn-newyear').click() // 여러 장이면 모아 보기부터 열린다.
  assert.equal(await minis.count(), 3)
  assert.ok(await redraw.isDisabled())
  // 하루핑에서 XP를 쌓고 돌아오면 새로 고침 없이 다시 뽑을 수 있다.
  const haruping = s.page.locator('#newyear-haruping')
  assert.match(await haruping.innerText(), /하루핑에서 말씀을 필사하면 XP를 더/)
  assert.equal(await haruping.getAttribute('href'), 'https://haruping.godagent.net/')
  s.earned = 40
  await s.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await s.page.waitForFunction(() => !document.getElementById('btn-newyear-redraw').disabled)
  await redraw.click()
  await s.pick()
  assert.equal(s.cards[2027].length, 4)
  assert.deepEqual(s.errors, [])
})

test('the deck shrinks to the cards left, and drawing ends when every card is collected', async (t) => {
  const ids = NEW_YEAR_CARDS.map(({ id }) => id)
  const s = await setup(t, { account: 'A', cards: { 2027: ids.slice(0, -2) }, xp: 1000, width: 320 })
  await s.ready()
  await s.page.locator('#btn-stats').click()
  await s.page.locator('#btn-newyear').click()
  assert.ok(await s.page.locator('#newyear-dialog').evaluate((el) => el.scrollWidth <= el.clientWidth))
  for (const left of [2, 1]) {
    await s.page.locator('#btn-newyear-redraw').click()
    assert.equal(await s.page.locator('.newyear-back').count(), left)
    await s.pick()
  }
  assert.deepEqual([...s.cards[2027]].sort(), [...ids].sort())
  assert.match(await s.text('newyear-status'), /모두 모았어요/)
  // 전부 모은 화면과 가장 긴 말씀도 작은 화면에 가로로 넘치지 않는다.
  const fits = () => s.page.locator('#newyear-dialog').evaluate((el) => el.scrollWidth <= el.clientWidth)
  await s.page.locator('#btn-newyear-list').click()
  assert.equal(await s.page.locator('.newyear-mini').count(), ids.length)
  assert.ok(await fits())
  if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/newyear-all.png` })
  const longest = NEW_YEAR_CARDS.reduce((best, card) => (card.ko.length > best.ko.length ? card : best))
  await s.page.locator('.newyear-mini', { hasText: longest.ref.ko }).click()
  await s.page.locator('#newyear-card').waitFor()
  await s.page.waitForTimeout(800)
  assert.ok(await fits())
  assert.ok(await s.page.locator('#newyear-card').evaluate((el) => el.scrollHeight <= el.clientHeight))
  if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/newyear-longest.png` })
  assert.ok(await s.page.locator('#btn-newyear-redraw').isHidden())
  assert.deepEqual(s.errors, [])
})

test('the first draw comes with enough XP for exactly one redraw, without raising the level', async (t) => {
  const s = await setup(t, { account: 'A' })
  await s.openDeck()
  await s.pick()
  assert.match(await s.text('newyear-status'), /첫 뽑기 선물로 100 XP를 드렸어요[^]*사용할 수 있는 XP 100/)
  if (SHOTS) { await s.page.waitForTimeout(700); await s.page.screenshot({ path: `${SHOTS}/newyear-gift.png` }) }
  await s.page.locator('#btn-newyear-redraw').click()
  await s.pick()
  assert.equal(s.spent, 100)
  assert.doesNotMatch(await s.text('newyear-status'), /선물/)
  assert.ok(await s.page.locator('#btn-newyear-redraw').isDisabled())
  // 새로 접속해도 다시 받지 않는다.
  await s.visit()
  await s.ready()
  await s.page.locator('#btn-stats').click()
  assert.match(await s.text('st-level'), /Lv\.1 · 0 XP/)
  await s.page.locator('#btn-newyear').click()
  assert.match(await s.text('newyear-status'), /100 XP가 더 필요/)
  assert.ok(await s.page.locator('#btn-newyear-redraw').isDisabled())
  assert.deepEqual(s.errors, [])
})

test('the server has the last word on points', async (t) => {
  const s = await setup(t, { account: 'A', cards: { 2027: 'mat-6-33' } })
  await s.ready()
  await s.page.locator('#btn-stats').click()
  await s.page.locator('#btn-newyear').click()
  s.spent = 100 // 다른 곳에서 이미 썼다.
  await s.page.locator('#btn-newyear-redraw').click()
  await s.pick()
  assert.match(await s.text('newyear-status'), /XP가 부족/)
  assert.match(await s.text('newyear-card-text'), /먼저 그의 나라와/)
  assert.ok(await s.page.locator('#btn-newyear-redraw').isDisabled())
  assert.deepEqual(s.errors, [])
})

test('another account on the same device does not inherit the card; logout keeps it on screen', async (t) => {
  const s = await setup(t, { account: 'B', local: { owner: 'A', cards: { 2027: 'psa-23-1' } } })
  await s.openDeck()
  assert.ok(await s.page.locator('#newyear-deck').isVisible())
  assert.deepEqual(s.puts, [])
  await s.pick()
  await s.page.keyboard.press('Escape')
  s.page.on('dialog', (dialog) => dialog.accept())
  await s.page.locator('#btn-stats').click()
  await s.page.locator('#btn-stats-logout').click()
  await s.page.locator('#btn-newyear').click()
  assert.match(await s.text('newyear-status'), /이 기기에서만/)
  await s.page.locator('#newyear-card').waitFor()
  assert.deepEqual(s.errors, [])
})

test('past years stay in the collection next to this year’s draw', async (t) => {
  const s = await setup(t, { at: '2028-01-02T09:00:00+09:00', account: 'A', cards: { 2027: ['mat-6-33', 'psa-23-1'] } })
  await s.openDeck()
  await s.page.locator('#btn-newyear-list').click()
  assert.deepEqual(await s.page.locator('.newyear-list h3').allInnerTexts(), ['2027년 · 2장'])
  await s.page.locator('.newyear-mini').nth(1).click()
  assert.match(await s.text('newyear-card-text'), /먼저 그의 나라와/)
  assert.ok(await s.page.locator('#btn-newyear-redraw').isHidden())
  await s.page.keyboard.press('Escape')
  await s.openDeck()
  await s.pick()
  await s.page.locator('#btn-newyear-list').click()
  assert.deepEqual(await s.page.locator('.newyear-list h3').allInnerTexts(), ['2028년 · 1장', '2027년 · 2장'])
  assert.deepEqual(Object.keys(s.cards), ['2027', '2028'])
  assert.deepEqual(s.errors, [])
})

test('simulated preview dates never save a card, even for members', async (t) => {
  const s = await setup(t, { at: '2026-12-30T09:00:00+09:00', query: '?preview=newyear&newyear-date=2027-01-01', account: 'A' })
  await s.openDeck()
  await s.pick()
  assert.match(await s.text('newyear-status'), /저장되지 않아요/)
  assert.equal(await s.local(), null)
  assert.deepEqual(s.puts, [])
  await s.visit('?preview=newyear')
  await s.ready()
  assert.ok(await s.page.locator('#newyear-banner').isHidden())
  assert.ok(await s.page.locator('#btn-newyear').evaluate((el) => el.hidden))
  assert.deepEqual(s.errors, [])
})

test('layout fits small screens, English, dark theme, and Dec 31 next to the Advent strip', async (t) => {
  for (const [name, options] of Object.entries({
    en: { lang: 'en', width: 320 }, dark: { theme: 'midnight' },
    advent: { query: '?preview=newyear,advent', at: '2026-12-31T22:00:00+09:00' },
  })) {
    const s = await setup(t, options)
    if (name === 'advent') {
      await s.page.locator('#advent-strip').waitFor()
      const [strip, tree, banner, dock] = await Promise.all(['#advent-strip', '.advent-tree', '#newyear-banner', '.dock']
        .map((selector) => s.page.locator(selector).boundingBox()))
      assert.ok(tree.y + tree.height <= strip.y + 2 && strip.y + strip.height <= banner.y && banner.y + banner.height <= dock.y)
    }
    await s.page.waitForTimeout(400)
    if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/newyear-${name}-main.png` })
    await s.openDeck()
    const fits = () => s.page.locator('#newyear-dialog').evaluate((el) => el.scrollWidth <= el.clientWidth)
    assert.ok(await fits(), `${name} deck`)
    if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/newyear-${name}-deck.png` })
    await s.pick()
    await s.page.waitForTimeout(700)
    assert.ok(await fits(), `${name} card`)
    if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/newyear-${name}-card.png` })
    if (name === 'en') assert.match(await s.text('newyear-title'), /My verse for 2027/)
    assert.deepEqual(s.errors, [])
  }
})

test('the admin switch turns the feature on and off for members', async (t) => {
  const context = await browser.newContext({ viewport: { width: 420, height: 800 }, timezoneId: 'Asia/Seoul' })
  t.after(() => context.close())
  let features = { advent: true, together: false, snow: true }
  let fail = false
  const user = { id: '00000000-0000-0000-0000-000000000001', aud: 'authenticated', role: 'authenticated', email: 'admin@example.com' }
  // 운영 Supabase에는 닿지 않도록 모든 요청을 모의 응답으로 처리한다.
  await context.route(/supabase\.co\//, (route) => {
    const request = route.request()
    const url = request.url()
    if (url.includes('/auth/v1/token')) {
      const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
      const exp = Math.floor(Date.now() / 1000) + 3600
      return route.fulfill({ json: { access_token: `${part({ alg: 'HS256' })}.${part({ sub: user.id, exp })}.x`, token_type: 'bearer',
        expires_in: 3600, expires_at: exp, refresh_token: 'r', user } })
    }
    if (url.includes('/rest/v1/settings') && request.method() === 'POST') {
      if (fail) return route.fulfill({ status: 403, json: { message: 'denied' } })
      const row = request.postDataJSON()
      if (row.key === 'features') features = row.value
      return route.fulfill({ status: 201, body: '' })
    }
    return route.fulfill({ json: url.includes('eq.features') ? [{ value: features }] : [] })
  })
  await context.route('**/api/**', (route) => route.fulfill({ json: { loggedIn: false } }))

  const admin = await context.newPage()
  await admin.goto(`${BASE}/admin.html`)
  await admin.locator('#login-email').fill('admin@example.com')
  await admin.locator('#login-password').fill('pw')
  await admin.locator('#login-form button[type="submit"]').click()
  const toggle = admin.locator('input[name="feature"][value="newyear"]')
  await admin.waitForFunction(() => document.querySelector('input[name="feature"][value="advent"]').checked)
  assert.equal(await toggle.isChecked(), false)

  const member = await context.newPage()
  await member.clock.setFixedTime(new Date('2027-01-01T09:00:00+09:00'))
  const status = (pattern) => admin.waitForFunction((source) => new RegExp(source).test(document.getElementById('feature-status').textContent), pattern)

  await toggle.check()
  await status('신년 말씀카드.*공개했습니다')
  assert.deepEqual(features, { advent: true, together: false, snow: true, newyear: true })
  if (SHOTS) await admin.locator('#feature-release').screenshot({ path: `${SHOTS}/newyear-admin.png` })
  await member.goto(`${BASE}/`)
  await member.locator('#newyear-banner').waitFor()

  // 저장에 실패하면 스위치가 실제 공개 상태로 돌아온다.
  fail = true
  await toggle.click()
  await status('저장에 실패')
  assert.equal(await toggle.isChecked(), true)
  fail = false

  await toggle.uncheck()
  await status('신년 말씀카드.*숨겼습니다')
  assert.equal(features.newyear, false)
  await member.reload()
  await member.waitForFunction(() => !JSON.parse(localStorage.getItem('haggadah.features')).includes('newyear'))
  await member.reload()
  await member.waitForTimeout(1500)
  assert.equal(await member.locator('#newyear-banner, #btn-newyear').count(), 0)
})

test('a page left open shows the feature after release, on return and while being watched', async (t) => {
  for (const how of ['return', 'watching']) {
    const context = await browser.newContext({ viewport: { width: 375, height: 667 }, timezoneId: 'Asia/Seoul' })
    t.after(() => context.close())
    const page = await context.newPage()
    await page.clock.install({ time: new Date('2026-12-31T22:00:00+09:00') })
    let features = {}
    let reads = 0
    let status = 200
    await page.route(/supabase\.co\//, (route) => {
      if (!route.request().url().includes('eq.features')) return route.fulfill({ json: [] })
      reads++
      return route.fulfill({ status, json: status === 200 ? [{ value: features }] : { message: 'x' } })
    })
    await page.route('**/api/**', (route) => route.fulfill({ json: { loggedIn: false } }))
    const until = async (count) => { for (let i = 0; i < 50 && reads < count; i++) await page.waitForTimeout(50); assert.equal(reads, count) }
    await page.goto(`${BASE}/`)
    await page.clock.runFor(1500)
    await until(1)
    const back = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await back() // 방금 확인했으므로 다시 읽지 않는다.
    await page.waitForTimeout(200)
    assert.equal(reads, 1)
    await page.locator('#btn-increase').click()
    const next = async () => { await page.clock.runFor(how === 'return' ? 11000 : 121000); if (how === 'return') await back() }
    status = 500 // 읽지 못해도 화면은 그대로이고 다음에 다시 확인한다.
    await next()
    await until(2)
    status = 200
    features = { newyear: true }
    await next()
    await page.locator('#newyear-banner').waitFor({ timeout: 5000 })
    assert.equal(reads, 3)
    assert.equal(await page.locator('#counter').innerText(), '1')
    await next()
    await until(4)
    assert.equal(await page.locator('.newyear-banner').count(), 1)
  }
})

test('the hologram drifts on its own, follows touch and tilt, and respects reduced motion', async (t) => {
  const s = await setup(t, { local: { owner: null, cards: { 2027: 'isa-41-10' } } })
  await s.ready()
  await s.page.locator('#btn-stats').click()
  await s.page.locator('#btn-newyear').click()
  const card = s.page.locator('#newyear-card')
  await s.page.waitForTimeout(800)
  const light = () => card.evaluate((el) => getComputedStyle(el).getPropertyValue('--holo-x'))
  const tilt = () => card.evaluate((el) => el.style.getPropertyValue('--tilt-y'))
  const first = await light()
  await s.page.waitForTimeout(500)
  assert.notEqual(await light(), first)
  const box = await card.boundingBox()
  await s.page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.3)
  assert.ok(parseFloat(await tilt()) > 4)
  await s.page.waitForTimeout(250)
  if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/holo-lit.png` })
  assert.ok(await s.page.locator('#newyear-dialog').evaluate((el) => el.scrollWidth <= el.clientWidth))
  await s.page.mouse.move(2, 2)
  assert.equal(await tilt(), '')
  const lean = (gamma) => s.page.evaluate((value) => window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { beta: 40, gamma: value })), gamma)
  await lean(0)
  await lean(-15)
  assert.ok(parseFloat(await tilt()) < -4)
  await s.page.keyboard.press('Escape')
  await s.page.waitForFunction(() => !document.getElementById('newyear-card').classList.contains('is-lit'))
  await lean(15)
  assert.equal(await tilt(), '')

  await s.page.emulateMedia({ reducedMotion: 'reduce' })
  await s.page.locator('#btn-newyear').click()
  await s.page.mouse.move(box.x + 40, box.y + 60)
  assert.equal(await tilt(), '')
  assert.equal(await card.evaluate((el) => getComputedStyle(el).animationName), 'none')
  assert.deepEqual(s.errors, [])
})

test('the picked card rises, turns over from its back to the verse, and stays still with reduced motion', async (t) => {
  const s = await setup(t, { account: 'A', xp: 500 })
  await s.openDeck()
  // 화면에 그려지는 매 순간의 상태를 기록한다.
  await s.page.evaluate(() => {
    window.frames_ = []
    const angle = (el) => new DOMMatrix(getComputedStyle(el).transform)
    const step = () => {
      const card = document.getElementById('newyear-card')
      const back = document.querySelector('.newyear-back.is-picked')
      const el = card.hidden ? back : card
      if (el) {
        const r = el.getBoundingClientRect()
        window.frames_.push({ face: card.hidden ? 'back' : 'front', cos: angle(el).m11, x: r.x + r.width / 2, y: r.y + r.height / 2 })
      }
      requestAnimationFrame(step)
    }
    step()
  })
  await s.page.locator('.newyear-back').first().click()
  if (SHOTS) for (const [ms, name] of [[450, 'lift'], [280, 'turn']]) { await s.page.waitForTimeout(ms); await s.page.screenshot({ path: `${SHOTS}/flip-${name}.png` }) }
  await s.page.locator('#newyear-card').waitFor()
  if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/flip-front.png` })
  await s.page.waitForTimeout(900)
  const frames = await s.page.evaluate(() => window.frames_)
  const back = frames.filter((f) => f.face === 'back')
  const front = frames.filter((f) => f.face === 'front')
  const [end, start] = [back.at(-1), front[0]]
  assert.ok(end.cos < 0.6 && start.cos < 0.6, `옆으로 섰을 때 바뀐다: ${end.cos} → ${start.cos}`)
  assert.ok(Math.abs(end.x - start.x) < 12 && Math.abs(end.y - start.y) < 25, `같은 자리에서 이어진다: ${JSON.stringify([end, start])}`)
  assert.ok(Math.abs(front.at(-1).cos - 1) < 0.01)
  assert.deepEqual(s.errors, [])

  await s.page.emulateMedia({ reducedMotion: 'reduce' })
  await s.page.locator('#btn-newyear-redraw').click()
  await s.page.evaluate(() => { window.frames_ = [] })
  await s.pick()
  assert.ok((await s.page.evaluate(() => window.frames_)).every((f) => f.face === 'back' || Math.abs(f.cos - 1) < 0.01))
  assert.deepEqual(s.errors, [])
})

test('the banner connects KakaoTalk first with a progress message, then opens the draw', async (t) => {
  const s = await setup(t)
  await s.ready()
  await s.page.waitForTimeout(300)
  s.connectAs = 'A'
  let arrive
  const kakao = new Promise((resolve) => { arrive = resolve })
  let confirm
  const session = new Promise((resolve) => { confirm = resolve })
  await s.page.route('**/api/auth/kakao', async (route) => { await kakao; return route.fallback() })
  const progress = () => s.page.evaluate(() => ({ shown: !document.getElementById('login-progress').hidden,
    text: document.getElementById('login-progress').innerText }))
  await s.page.evaluate(() => document.getElementById('newyear-banner').click())
  const leaving = await progress()
  assert.ok(leaving.shown)
  assert.match(leaving.text, /카카오톡 연계 진행 중[^]*말씀카드 뽑기가 바로 열려요/)
  if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/link-progress.png` })
  await s.page.route('**/api/me', async (route) => { await session; return route.fallback() })
  arrive()
  await s.page.waitForFunction(() => /연계 확인 중/.test(document.getElementById('login-progress-message').textContent))
  confirm()
  await s.page.locator('.newyear-back:not(:disabled)').first().waitFor()
  assert.equal((await progress()).shown, false)
  assert.ok(await s.page.locator('#btn-newyear-login').isHidden())
  await s.pick()
  assert.equal(s.puts.length, 1)
  assert.match(await s.text('newyear-status'), /계정에 보관했어요/)
  // 이어서 여는 것은 한 번뿐이다.
  await s.visit()
  await s.ready()
  await s.page.waitForTimeout(400)
  assert.equal(await s.page.locator('#newyear-dialog').evaluate((el) => el.open), false)
  assert.equal(s.logins, 1)
  assert.deepEqual(s.errors, [])
})

test('an account that already has a card shows it after connecting; cancelling still allows a draw', async (t) => {
  const s = await setup(t)
  await s.ready()
  s.connectAs = 'A'
  s.cards = { 2027: 'mat-6-33' }
  await s.page.locator('#newyear-banner').click()
  await s.page.locator('#newyear-card').waitFor()
  assert.match(await s.text('newyear-card-text'), /먼저 그의 나라와/)
  assert.deepEqual(s.puts, [])

  const other = await setup(t)
  await other.openDeck()
  assert.match(await other.text('newyear-status'), /연계가 끝나지 않았어요/)
  if (SHOTS) await other.page.screenshot({ path: `${SHOTS}/link-cancelled.png` })
  other.connectAs = 'B'
  await other.page.locator('#btn-newyear-login').click()
  await other.page.waitForFunction(() => /기도하는 마음/.test(document.getElementById('newyear-status')?.innerText))
  await other.pick()
  assert.equal(other.puts.length, 1)
  assert.deepEqual([...s.errors, ...other.errors], [])
})

test('a tap while the session is still being checked continues by itself, and an old attempt does not pop up', async (t) => {
  const s = await setup(t, { account: 'A' })
  let confirm
  const session = new Promise((resolve) => { confirm = resolve })
  await s.page.route('**/api/me', async (route) => { await session; return route.fallback() })
  await s.visit()
  await s.page.locator('#newyear-banner').click()
  assert.match(await s.text('newyear-banner'), /확인하고 있어요/)
  confirm()
  await s.page.locator('.newyear-back:not(:disabled)').first().waitFor()
  assert.equal(s.logins, undefined)

  await s.page.evaluate(() => localStorage.setItem('haggadah.newyear.draw', String(Date.now() - 11 * 60 * 1000)))
  await s.visit()
  await s.ready()
  await s.page.waitForTimeout(400)
  assert.equal(await s.page.locator('#newyear-dialog').evaluate((el) => el.open), false)
  assert.deepEqual(s.errors, [])
})

test('the banner stays until KakaoTalk is connected, and connecting from it keeps the card already drawn', async (t) => {
  const s = await setup(t, { local: { owner: null, cards: { 2027: 'psa-23-1' } } })
  await s.ready()
  s.connectAs = 'A'
  await s.page.locator('#newyear-banner').click()
  await s.page.locator('#newyear-card').waitFor()
  await s.page.waitForFunction(() => /계정에 보관했어요/.test(document.getElementById('newyear-status').innerText))
  assert.deepEqual(s.puts.map(({ year, card }) => [year, card]), [[2027, 'psa-23-1']])
  assert.ok(await s.page.locator('#btn-newyear-redraw').isVisible())
  await s.page.keyboard.press('Escape')
  assert.ok(await s.page.locator('#newyear-banner').isHidden())
  await s.visit()
  await s.ready()
  assert.ok(await s.page.locator('#newyear-banner').isHidden())
  assert.deepEqual(s.errors, [])
})

test('every English verse fits the card on a small screen and carries the NIV copyright', async (t) => {
  const ids = NEW_YEAR_CARDS.map(({ id }) => id)
  const s = await setup(t, { account: 'A', cards: { 2027: ids }, lang: 'en', width: 320 })
  await s.ready()
  await s.page.locator('#btn-stats').click()
  await s.page.locator('#btn-newyear').click()
  const notice = s.page.locator('#newyear-copyright')
  assert.match(await notice.innerText(), /New International Version.*Biblica/)
  if (await s.page.locator('#newyear-list').isHidden()) await s.page.locator('#btn-newyear-list').click()
  await s.page.locator('.newyear-mini').first().click()
  await s.page.locator('#newyear-card').waitFor()
  await s.page.waitForTimeout(800)
  // 카드 글자만 바꿔 가며 잰다(100장을 모두 여는 시간을 줄인다).
  const overflowing = await s.page.evaluate((cards) => {
    const card = document.getElementById('newyear-card')
    const dialog = document.getElementById('newyear-dialog')
    return cards.filter(({ en, ref }) => {
      document.getElementById('newyear-card-text').textContent = en
      document.getElementById('newyear-card-ref').textContent = ref.en
      return !card.clientHeight || card.scrollHeight > card.clientHeight || dialog.scrollWidth > dialog.clientWidth
    }).map(({ id }) => id)
  }, NEW_YEAR_CARDS)
  assert.deepEqual(overflowing, [])
  if (SHOTS) {
    await s.page.locator('#btn-newyear-list').click()
    await s.page.screenshot({ path: `${SHOTS}/newyear-niv-list.png` })
    const longest = NEW_YEAR_CARDS.reduce((best, card) => (card.en.length > best.en.length ? card : best))
    await s.page.locator('.newyear-mini', { hasText: longest.ref.en }).click()
    await s.page.waitForTimeout(800)
    await notice.scrollIntoViewIfNeeded()
    await s.page.screenshot({ path: `${SHOTS}/newyear-niv.png` })
  }
  assert.deepEqual(s.errors, [])
})

test('the NIV copyright stays hidden on Korean cards', async (t) => {
  const s = await setup(t, { account: 'A', cards: { 2027: ['psa-23-1'] } })
  await s.ready()
  await s.page.locator('#btn-stats').click()
  await s.page.locator('#btn-newyear').click()
  await s.page.locator('#newyear-card').waitFor()
  assert.ok(await s.page.locator('#newyear-copyright').isHidden())
})
