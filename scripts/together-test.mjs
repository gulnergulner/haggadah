import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright-core'
import { createTogetherHandler } from '../api/together.js'
import { createWeatherHandler } from '../api/weather.js'

const BASE = process.env.TEST_BASE_URL || 'http://localhost:5173'
const SHOTS = process.env.TEST_SHOT_DIR
let browser
before(async () => { browser = await chromium.launch({ channel: 'msedge', headless: true }) })
after(async () => { await browser?.close() })

function response() {
  return {
    headers: {}, code: 200, data: null,
    setHeader(key, value) { this.headers[key] = value },
    status(code) { this.code = code; return this },
    json(data) { this.data = data; return this },
  }
}

test('together API validates the range, caches success, and hides database errors', async () => {
  const seen = []
  const handler = createTogetherHandler({ read: async (from, to) => {
    seen.push([from, to])
    return { days: { [to]: { participants: 3, completed: 1 } }, participants: 5 }
  } })
  const ok = response()
  await handler({ method: 'GET', url: '/api/together?from=2026-11-22&to=2026-11-28' }, ok)
  assert.equal(ok.code, 200)
  assert.match(ok.headers['Cache-Control'], /s-maxage=60/)
  assert.equal(ok.data.participants, 5)
  for (const url of ['/api/together', '/api/together?from=2026-11-28&to=2026-11-22',
    '/api/together?from=2026-01-01&to=2026-11-28', "/api/together?from=2026-11-22&to=2026-11-28'--",
    '/api/together?from=2026-13-45&to=2026-13-46']) {
    const bad = response()
    await handler({ method: 'GET', url }, bad)
    assert.equal(bad.code, 400, url)
  }
  const write = response()
  await handler({ method: 'POST', url: '/api/together?from=2026-11-22&to=2026-11-28' }, write)
  assert.equal(write.code, 405)
  assert.deepEqual(seen, [['2026-11-22', '2026-11-28']])
  const failing = createTogetherHandler({ read: async () => { throw new Error('private database connection detail') } })
  const failure = response()
  await failing({ method: 'GET', url: '/api/together?from=2026-11-22&to=2026-11-28' }, failure)
  assert.equal(failure.code, 503)
  assert.equal(failure.headers['Cache-Control'], 'no-store')
  assert.doesNotMatch(JSON.stringify(failure.data), /private database/)
})

test('weather API reports snow only for snow codes and never caches failures', async () => {
  for (const [code, snowing] of [[0, false], [61, false], [71, true], [77, true], [86, true]]) {
    const res = response()
    await createWeatherHandler({ read: async () => code })({ method: 'GET' }, res)
    assert.deepEqual(res.data, { snowing })
    assert.match(res.headers['Cache-Control'], /s-maxage=1800/)
  }
  const failure = response()
  await createWeatherHandler({ read: async () => { throw new Error('down') } })({ method: 'GET' }, failure)
  assert.equal(failure.code, 503)
  assert.equal(failure.headers['Cache-Control'], 'no-store')
})

async function setup(t, query, { loggedIn = false, count = 0, theme, features = null } = {}) {
  const context = await browser.newContext({ viewport: { width: 375, height: 667 }, reducedMotion: t.name.includes('reduced') ? 'reduce' : 'no-preference' })
  t.after(() => context.close())
  const page = await context.newPage()
  const s = { page, errors: [], together: [], ranking: 0, weather: 0, settings: 0, featureReads: 0, code: 200, snowing: false, mode: null,
    data: { days: {}, participants: 18 } }
  page.on('pageerror', (error) => s.errors.push(error.message))
  await page.route('**/api/me', (route) => route.fulfill({ json: {
    loggedIn, trophyCacheId: loggedIn ? 'test-account' : null, nickname: '말씀새싹', haggadah: { counts: {} },
  } }))
  await page.route('**/api/haggadah-state', (route) => route.fulfill({ json: { ok: true } }))
  await page.route('**/api/leaderboard', (route) => {
    s.ranking++
    return route.fulfill({ json: { entries: [
      { rank: 1, nickname: '성도', total: 900, isMe: false },
    ], participants: 80, myEntry: null } })
  })
  await page.route('**/api/together?*', (route) => {
    const url = new URL(route.request().url())
    s.together.push(url.search)
    const to = url.searchParams.get('to')
    return route.fulfill({ status: s.code, json: { ...s.data, days: { [to]: { participants: 12, completed: 8 }, ...s.data.days } } })
  })
  await page.route('**/rest/v1/settings*', (route) => {
    if (route.request().url().includes('eq.features')) {
      s.featureReads++
      return route.fulfill({ json: features ? [{ value: features }] : [] })
    }
    s.settings++
    return route.fulfill({ json: s.mode ? [{ value: { mode: s.mode } }] : [] })
  })
  await page.route('**/api/weather', (route) => {
    s.weather++
    return route.fulfill({ json: { snowing: s.snowing } })
  })
  await page.addInitScript(({ count, theme }) => {
    if (localStorage.getItem('haggadah.v1')) return
    const now = new Date()
    const key = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    const d = new Date(Date.now() + 9 * 60 * 60 * 1000)
    d.setUTCDate(d.getUTCDate() - d.getUTCDay())
    localStorage.setItem('haggadah.verseCache', JSON.stringify({ data: {
      id: d.toISOString().slice(0, 10), reference: '시편', bodyKo: '말씀을 읊조려요',
    } }))
    localStorage.setItem('haggadah.kakaoNudge', '1')
    localStorage.setItem('haggadah.v1', JSON.stringify({ lang: 'ko', counts: count ? { [key]: count } : {} }))
    if (theme) localStorage.setItem('haggadah.theme', theme)
  }, { count, theme })
  await page.goto(`${BASE}/${query}`)
  await page.waitForFunction(() => document.getElementById('verse-body').innerText === '말씀을 읊조려요')
  return s
}

test('without preview the ranking opens as before and no new API is called', async (t) => {
  const s = await setup(t, '')
  await s.page.locator('#btn-ranking-shortcut').click()
  await s.page.locator('.leaderboard-row').first().waitFor()
  assert.equal(await s.page.locator('#together-panel').count(), 0)
  assert.equal(await s.page.locator('.snow-layer, #snow-toggle').count(), 0)
  assert.equal(await s.page.locator('.rank-trophy.place-1').count(), 1)
  assert.equal(s.ranking, 1)
  assert.deepEqual(s.together, [])
  assert.equal(s.weather, 0)
  assert.equal(s.settings, 0)
  // 관리자 공개 설정만 한 번 읽는다.
  await s.page.waitForTimeout(1500)
  assert.equal(s.featureReads, 1)
  assert.equal(await s.page.locator('#together-panel, #snow-toggle, #btn-advent').count(), 0)
  assert.deepEqual(s.errors, [])
})

test('features released by the admin turn on without the preview parameter', async (t) => {
  const s = await setup(t, '?advent-date=2026-12-10&snow=on', { features: { together: true, snow: true, advent: false } })
  await s.page.locator('#together-panel').waitFor({ state: 'attached' })
  await s.page.locator('#snow-toggle').waitFor({ state: 'attached' })
  assert.equal(await s.page.locator('#btn-advent').count(), 0)
  // 시험용 주소 값은 미리보기 기기에서만 받는다: 맑은 날씨이므로 눈이 내리지 않는다.
  await s.page.waitForTimeout(1500)
  assert.equal(s.weather, 1)
  assert.equal(await s.page.locator('.snow-layer').count(), 0)
  assert.equal(s.featureReads, 1)
  assert.deepEqual(s.errors, [])
})

test('picking a date in the verse calendar tells how many recited that verse', async (t) => {
  const s = await setup(t, '?preview=together')
  await s.page.locator('#together-panel').waitFor({ state: 'attached' })
  const week = await s.page.evaluate(() => JSON.parse(localStorage.getItem('haggadah.verseCache')).data.id)
  await s.page.route('**/rest/v1/haggadot*', (route) => route.fulfill({ json: [
    { id: week, reference: '시편', body_ko: '말씀을 읊조려요', reference_en: null, body_en: null },
  ] }))
  await s.page.locator('#btn-calendar').click()
  await s.page.locator('.calendar-day[aria-current="date"]').click()
  await s.page.waitForFunction(() => /이 말씀을 18명이 함께/.test(document.getElementById('toast').innerText))
  assert.match(s.together.at(-1), new RegExp(`^\\?from=${week}&to=\\d{4}-\\d{2}-\\d{2}$`))
  assert.deepEqual(s.errors, [])
})

test('snow also falls inside the Advent calendar', async (t) => {
  const s = await setup(t, '?preview=on&advent-date=2026-12-10&snow=on')
  await s.page.locator('.snow-layer canvas').waitFor({ state: 'attached' })
  await s.page.locator('#btn-stats').click()
  await s.page.locator('#btn-advent').click()
  assert.equal(await s.page.locator('#advent-dialog > .snow-layer i').count(), 14)
  await s.page.locator('.advent-door[data-day="1"]').click()
  assert.match(await s.page.locator('#advent-detail-text').innerText(), /성탄/)
  if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/advent-snow.png` })
  assert.deepEqual(s.errors, [])
})

test('together view shows this week and today first, ranking only on request', async (t) => {
  const s = await setup(t, '?preview=together')
  await s.page.locator('#together-panel').waitFor({ state: 'attached' })
  await s.page.locator('#btn-ranking-shortcut').click()
  await s.page.waitForFunction(() => /18명/.test(document.getElementById('together-week').textContent))
  assert.equal(await s.page.locator('#together-participants').innerText(), '12명')
  assert.equal(await s.page.locator('#together-completed').innerText(), '8명')
  assert.match(await s.page.locator('#together-mine').innerText(), /한 번만 읊조려도/)
  assert.match(await s.page.locator('#together-note').innerText(), /연결하면 내 기록도/)
  assert.ok(await s.page.locator('#btn-leaderboard-login').isVisible())
  assert.ok(await s.page.locator('#leaderboard-list').isHidden())
  assert.equal(s.ranking, 0)
  assert.equal(s.together.length, 1)
  assert.match(s.together[0], /^\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/)
  for (const width of [320, 375, 768]) {
    await s.page.setViewportSize({ width, height: 667 })
    assert.ok(await s.page.locator('.leaderboard-card').evaluate((el) => el.scrollWidth <= el.clientWidth))
  }
  await s.page.setViewportSize({ width: 375, height: 667 })
  if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/together.png` })

  await s.page.locator('#btn-together-ranking').click()
  await s.page.locator('.leaderboard-row').first().waitFor()
  assert.equal(s.ranking, 1)
  assert.ok(await s.page.locator('#btn-together-ranking').isHidden())
  assert.equal(await s.page.locator('.leaderboard-list .rank-trophy').evaluateAll((nodes) => nodes.filter((n) => getComputedStyle(n).display !== 'none').length), 0)
  if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/together-ranking.png` })

  // 다시 열면 첫 화면으로 돌아간다.
  await s.page.keyboard.press('Escape')
  assert.ok(await s.page.locator('#leaderboard-overlay').isHidden())
  await s.page.locator('#btn-ranking-shortcut').click()
  assert.ok(await s.page.locator('#leaderboard-list').isHidden())
  assert.ok(await s.page.locator('#btn-together-ranking').isVisible())
  assert.deepEqual(s.errors, [])
})

test('the header trophy marks today’s completion, also for guests', async (t) => {
  const s = await setup(t, '?preview=together', { count: 99 })
  await s.page.locator('#together-panel').waitFor({ state: 'attached' })
  assert.equal(await s.page.locator('#btn-ranking-shortcut .rank-trophy').count(), 0)
  await s.page.locator('#btn-increase').click()
  assert.equal(await s.page.locator('#btn-ranking-shortcut .rank-trophy').count(), 1)
  assert.match(await s.page.locator('#btn-ranking-shortcut').getAttribute('title'), /오늘 100회 완주/)
  await s.page.locator('#btn-done-close').click({ timeout: 5000 })
  await s.page.locator('#btn-reset').click()
  assert.equal(await s.page.locator('#btn-ranking-shortcut .rank-trophy').count(), 0)
  assert.deepEqual(s.errors, [])
})

test('a member is counted before the shared totals catch up; failures can be retried', async (t) => {
  const s = await setup(t, '?preview=together', { loggedIn: true, count: 100 })
  await s.page.locator('#together-panel').waitFor({ state: 'attached' })
  s.data = { days: {}, participants: 0 }
  await s.page.route('**/api/together?*', (route) => route.fulfill({ status: s.code, json: s.data }))
  await s.page.locator('#btn-ranking-shortcut').click()
  await s.page.waitForFunction(() => /1명/.test(document.getElementById('together-week').textContent))
  assert.equal(await s.page.locator('#together-participants').innerText(), '1명')
  assert.equal(await s.page.locator('#together-completed').innerText(), '1명')
  assert.match(await s.page.locator('#together-mine').innerText(), /완주 트로피를 받았어요/)
  assert.ok(await s.page.locator('#btn-leaderboard-login').isHidden())
  s.code = 503
  await s.page.keyboard.press('Escape')
  await s.page.locator('#btn-ranking-shortcut').click()
  await s.page.locator('#btn-together-retry').waitFor()
  assert.match(await s.page.locator('#together-status').innerText(), /불러오지 못했습니다/)
  s.code = 200
  await s.page.locator('#btn-together-retry').click()
  await s.page.waitForFunction(() => /1명/.test(document.getElementById('together-week').textContent))
  assert.ok(await s.page.locator('#btn-together-retry').isHidden())
  assert.deepEqual(s.errors, [])
})

test('snow falls only when it is snowing, can be turned off, and never blocks taps', async (t) => {
  const s = await setup(t, '?preview=snow')
  s.snowing = true
  await s.page.locator('#snow-toggle').waitFor({ state: 'attached' })
  await s.page.reload()
  await s.page.locator('.snow-layer canvas').waitFor({ state: 'attached' })
  // 떨어진 눈이 바닥에 닿으면 그 자리에 쌓인다.
  await s.page.waitForFunction(() => Number(document.querySelector('.snow-layer canvas').dataset.depth) > 0, null, { timeout: 15000 })
  // 조작 영역 위에 눈 더미와 눈사람이 놓이고, 버튼을 가로막지 않는다.
  assert.equal(await s.page.locator('.dock > .dock-snow .dock-snowman').count(), 1)
  assert.equal(await s.page.locator('.dock-snow').evaluate((el) => getComputedStyle(el).pointerEvents), 'none')
  // 글자 위에 눈이 쌓인다(애니메이션을 끝까지 돌려 확인).
  await s.page.locator('#verse-body').evaluate((el) => el.getAnimations().forEach((a) => a.finish()))
  assert.notEqual(await s.page.locator('#verse-body').evaluate((el) => getComputedStyle(el).textShadow), 'none')
  assert.equal(await s.page.locator('.snow-layer').evaluate((el) => getComputedStyle(el).pointerEvents), 'none')
  await s.page.locator('#btn-increase').click()
  assert.equal(await s.page.locator('#counter').innerText(), '1')
  if (SHOTS) await s.page.screenshot({ path: `${SHOTS}/snow.png` })
  await s.page.locator('#btn-stats').click()
  await s.page.locator('#snow-toggle').uncheck()
  assert.equal(await s.page.locator('.snow-layer').count(), 0)
  assert.equal(await s.page.locator('#verse-body').evaluate((el) => getComputedStyle(el).textShadow), 'none')
  assert.equal(await s.page.locator('.dock-snow').count(), 0)
  await s.page.reload()
  await s.page.locator('#snow-toggle').waitFor({ state: 'attached' })
  await s.page.waitForTimeout(1500)
  assert.equal(await s.page.locator('.snow-layer').count(), 0)
  assert.equal(await s.page.locator('#snow-toggle').isChecked(), false)
  assert.deepEqual(s.errors, [])
})

test('no snow in clear weather; forced preview and reduced motion', async (t) => {
  const s = await setup(t, '?preview=snow')
  await s.page.locator('#snow-toggle').waitFor({ state: 'attached' })
  await s.page.waitForTimeout(1500)
  assert.equal(s.weather, 1)
  assert.equal(await s.page.locator('.snow-layer').count(), 0)
  await s.page.goto(`${BASE}/?preview=snow&snow=on`)
  await s.page.locator('.snow-layer.is-still').waitFor({ state: 'attached' })
  assert.equal(await s.page.locator('.snow-layer i').count(), 0)
  assert.equal(s.weather, 1)
  assert.deepEqual(s.errors, [])
})

test('the admin setting overrides the weather in both directions', async (t) => {
  const s = await setup(t, '?preview=snow')
  s.mode = 'on'
  await s.page.locator('#snow-toggle').waitFor({ state: 'attached' })
  await s.page.reload()
  await s.page.locator('.snow-layer canvas').waitFor({ state: 'attached' })
  assert.equal(s.weather, 1) // 첫 접속(설정 없음) 때의 날씨 확인 한 번뿐

  s.mode = 'off'
  s.snowing = true
  await s.page.reload()
  await s.page.locator('#snow-toggle').waitFor({ state: 'attached' })
  await s.page.waitForTimeout(1500)
  assert.equal(await s.page.locator('.snow-layer').count(), 0)
  assert.equal(s.weather, 1)

  // 설정을 읽지 못하면 날씨에 맡긴다.
  await s.page.route('**/rest/v1/settings*', (route) => route.fulfill({ status: 404, json: { message: 'no table' } }))
  await s.page.reload()
  await s.page.locator('.snow-layer canvas').waitFor({ state: 'attached' })
  assert.equal(s.weather, 2)
  assert.deepEqual(s.errors, [])
})
