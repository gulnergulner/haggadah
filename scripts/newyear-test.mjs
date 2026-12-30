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
    await createNewYearCardHandler({ session: () => uid, now: () => Date.parse(at), save: save || (async (id, year, card) => ({ [year]: card })) })({ method, body }, res)
    assert.equal(res.headers['Cache-Control'], 'no-store')
    return res
  }
  const card = NEW_YEAR_CARDS[0].id
  assert.deepEqual((await call({ year: 2027, card })).data, { cards: { 2027: card } })
  assert.equal((await call({ year: 2027, card }, { uid: null })).code, 401)
  assert.equal((await call({ year: 2027, card }, { method: 'GET' })).code, 405)
  assert.equal((await call({ year: 2027, card }, { at: '2026-11-30T23:59:59+09:00' })).code, 400)
  assert.equal((await call({ year: 2027, card }, { at: '2028-06-01T00:00:00+09:00' })).code, 200)
  for (const body of [undefined, {}, { year: 2028, card }, { year: '2027', card }, { year: 2027, card: 'nope' }, { year: 2027, card: [card] }, { year: 2027, card, replace: 'nope' }]) {
    assert.equal((await call(body)).code, 400)
  }
  assert.equal((await call({ year: 2027, card }, { save: async () => null })).code, 404)
  const failed = await call({ year: 2027, card }, { save: async () => { throw new Error('private detail') } })
  assert.equal(failed.code, 500)
  assert.doesNotMatch(JSON.stringify(failed.data), /private/)
})

async function setup(t, { query = '?preview=newyear', at = '2027-01-01T09:00:00+09:00', account = null, cards = {}, local = null,
  lang = 'ko', theme, features = null, width = 375 } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 667 }, timezoneId: 'Asia/Seoul' })
  t.after(() => context.close())
  const page = await context.newPage()
  await page.clock.setFixedTime(new Date(at))
  const s = { page, errors: [], puts: [], account, cards: { ...cards }, code: 200, requests: [] }
  page.on('pageerror', (error) => s.errors.push(error.message))
  page.on('request', (request) => s.requests.push(request.url()))
  await page.route('**/api/me', (route) => route.fulfill({ json: s.account
    ? { loggedIn: true, trophyCacheId: s.account, nickname: '말씀새싹', haggadah: { counts: {}, newYearCards: s.cards } }
    : { loggedIn: false } }))
  await page.route('**/api/auth/logout', (route) => { s.account = null; return route.fulfill({ json: { ok: true } }) })
  await page.route('**/api/haggadah-state', (route) => route.fulfill({ json: { ok: true } }))
  await page.route('**/api/newyear-card', (route) => {
    const body = route.request().postDataJSON()
    s.puts.push(body)
    if (s.code === 200 && (!s.cards[body.year] || s.cards[body.year] === body.replace)) s.cards = { ...s.cards, [body.year]: body.card }
    return route.fulfill({ status: s.code, json: s.code === 200 ? { cards: s.cards } : { error: 'x' } })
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
  await s.page.locator('#newyear-banner').click()
  assert.equal(await s.page.locator('.newyear-back').count(), 5)
  if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/newyear-deck.png` })
  await s.pick(2)
  const { cards: { 2027: id } } = await s.local()
  const card = NEW_YEAR_CARDS.find((item) => item.id === id)
  assert.equal(await s.text('newyear-card-text'), card.ko)
  assert.equal(await s.text('newyear-card-ref'), card.ref.ko)
  assert.match(await s.text('newyear-status'), /이 기기에서만/)
  assert.ok(await s.page.locator('#btn-newyear-login').isVisible())
  await s.page.waitForTimeout(700)
  if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/newyear-card.png` })
  await s.page.keyboard.press('Escape')
  assert.ok(await s.page.locator('#newyear-banner').isHidden())
  await s.page.waitForFunction(() => document.activeElement.id === 'btn-stats', null, { timeout: 3000 })
  await s.visit()
  await s.ready()
  assert.ok(await s.page.locator('#newyear-banner').isHidden())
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
  await s.page.route('**/api/auth/kakao', (route) => {
    s.account = 'A'
    return route.fulfill({ status: 302, headers: { Location: `${BASE}/?login=ok&preview=newyear` } })
  })
  await s.page.locator('#btn-stats').click()
  await s.page.locator('#btn-newyear').click()
  await s.page.locator('#btn-newyear-login').click()
  await s.toast('카카오 계정에 보관했어요')
  assert.deepEqual(s.puts, [{ year: 2027, card: 'psa-23-1' }])
  assert.deepEqual(await s.local(), { owner: 'A', cards: { 2027: 'psa-23-1' }, replaces: {} })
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
  assert.deepEqual((await s.local()).cards, { 2027: 'mat-6-33' })
  assert.deepEqual(s.puts, [])

  const other = await setup(t, { account: 'A' })
  await other.page.locator('#newyear-banner').click()
  other.cards = { 2027: 'mat-6-33' } // 다른 기기에서 먼저 뽑았다.
  await other.pick()
  assert.match(await other.text('newyear-card-text'), /먼저 그의 나라와/)
  assert.deepEqual((await other.local()).cards, { 2027: 'mat-6-33' })
  assert.deepEqual([...s.errors, ...other.errors], [])
})

test('a failed save keeps the card and can be retried', async (t) => {
  const s = await setup(t, { account: 'A' })
  s.code = 500
  await s.page.locator('#newyear-banner').click()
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

test('a guest can draw again or keep the current card, and the last one stays', async (t) => {
  const s = await setup(t)
  await s.page.locator('#newyear-banner').click()
  assert.ok(await s.page.locator('#btn-newyear-redraw').isHidden())
  await s.pick()
  const first = (await s.local()).cards[2027]
  await s.page.locator('#btn-newyear-redraw').click()
  assert.match(await s.text('newyear-title'), /다시 뽑기/)
  assert.equal(await s.page.locator('.newyear-back').count(), 5)
  if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/newyear-redraw.png` })
  await s.page.locator('#btn-newyear-redraw').click()
  await s.page.locator('#newyear-card').waitFor()
  assert.equal((await s.local()).cards[2027], first)
  // 고르지 않고 닫아도 카드는 남는다.
  await s.page.locator('#btn-newyear-redraw').click()
  await s.page.keyboard.press('Escape')
  await s.page.locator('#btn-stats').click()
  await s.page.locator('#btn-newyear').click()
  await s.page.locator('#newyear-card').waitFor()
  await s.page.locator('#btn-newyear-redraw').click()
  await s.pick(1)
  const second = (await s.local()).cards[2027]
  assert.notEqual(second, first)
  assert.equal(await s.text('newyear-card-text'), NEW_YEAR_CARDS.find(({ id }) => id === second).ko)
  if (SHOTS) { await s.page.waitForTimeout(700); await s.page.screenshot({ path: `${SHOTS}/newyear-redrawn.png` }) }
  assert.deepEqual(s.errors, [])
})

test('a member’s redraw replaces the account card, survives a failed save, and never overwrites another device', async (t) => {
  const s = await setup(t, { account: 'A', cards: { 2027: 'mat-6-33' } })
  const open = async () => {
    await s.ready()
    await s.page.locator('#btn-stats').click()
    await s.page.locator('#btn-newyear').click()
  }
  await open()
  await s.page.locator('#btn-newyear-redraw').click()
  await s.pick()
  const second = (await s.local()).cards[2027]
  assert.deepEqual(s.puts, [{ year: 2027, card: second, replace: 'mat-6-33' }])
  assert.deepEqual(s.cards, { 2027: second })
  assert.match(await s.text('newyear-status'), /계정에 보관했어요/)

  s.code = 500
  await s.page.locator('#btn-newyear-redraw').click()
  await s.pick()
  const third = (await s.local()).cards[2027]
  assert.match(await s.text('newyear-status'), /아직 계정에 보관하지 못했어요/)
  assert.deepEqual(s.cards, { 2027: second })
  s.code = 200
  await s.visit()
  await s.toast('카카오 계정에 보관했어요')
  assert.deepEqual(s.cards, { 2027: third })
  assert.deepEqual(await s.local(), { owner: 'A', cards: { 2027: third }, replaces: {} })

  await open()
  await s.page.locator('#btn-newyear-redraw').click()
  const elsewhere = NEW_YEAR_CARDS.find(({ id }) => ![second, third].includes(id)).id
  s.cards = { 2027: elsewhere } // 그사이 다른 기기에서 다시 뽑았다.
  await s.pick()
  assert.match(await s.text('newyear-status'), /이미 보관해 둔 카드/)
  assert.deepEqual(s.cards, { 2027: elsewhere })
  assert.deepEqual((await s.local()).cards, { 2027: elsewhere })
  assert.deepEqual(s.errors, [])
})

test('another account on the same device does not inherit the card; logout keeps it on screen', async (t) => {
  const s = await setup(t, { account: 'B', local: { owner: 'A', cards: { 2027: 'psa-23-1' } } })
  await s.page.locator('#newyear-banner').click()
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
  const s = await setup(t, { at: '2028-01-02T09:00:00+09:00', account: 'A', cards: { 2027: 'mat-6-33' } })
  await s.page.locator('#newyear-banner').click()
  assert.deepEqual(await s.page.locator('.newyear-years button').allInnerTexts(), ['2028', '2027'])
  await s.page.locator('.newyear-years button[data-year="2027"]').click()
  assert.match(await s.text('newyear-card-text'), /먼저 그의 나라와/)
  await s.page.locator('.newyear-years button[data-year="2028"]').click()
  await s.pick()
  assert.deepEqual(Object.keys(s.cards), ['2027', '2028'])
  assert.deepEqual(s.errors, [])
})

test('simulated preview dates never save a card, even for members', async (t) => {
  const s = await setup(t, { at: '2026-12-30T09:00:00+09:00', query: '?preview=newyear&newyear-date=2027-01-01', account: 'A' })
  await s.page.locator('#newyear-banner').click()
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
    await s.page.locator('#newyear-banner').click()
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
