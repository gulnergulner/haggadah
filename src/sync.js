// 카카오 로그인 + 하루핑 공유 DB 동기화.
// 로그인: 하루핑과 동일한 자체 카카오 OAuth(/api/auth/kakao) + HMAC 세션 쿠키.
//   쿠키가 .godagent.net 공유라서 하가다에서 로그인하면 하루핑에도 적용된다.
// 저장: 하루핑과 같은 HarupingUser 행의 haggadah 컬럼 (카카오 ID가 공통 키).
//
// 동기화: 로컬(localStorage)이 항상 기준이고, 서버는 백업/기기 간 동기화 계층이다.
// - 접속 시: 세션이 있으면 서버 기록을 읽어 로컬과 병합(일자별 큰 값 채택) 후 반영
// - 이후: 조작이 멈춘 뒤 3초 / 화면 이탈 시에만 저장

import { keepPreviewForLogin } from './preview.js'

export const SYNC_ENABLED = true

const PUSH_DELAY_MS = 3000

let loggedIn = false
let nickname = null
let harupingXp = 0
// 서버(/api/me) 응답 전에는 레벨을 표시하지 않는다 — 응답 후 합산 레벨만 노출
let xpReady = !SYNC_ENABLED
let counter = null
let onChange = null
let pushTimer = null
let loginPending = false
let accountId = null
let newYearCards = {}
let pointsSpent = 0
const loginButtons = ['btn-stats-kakao', 'btn-done-sync', 'btn-leaderboard-login']

function showLoginProgress({ message = '카카오 로그인 진행 중…', hint = '잠시만 기다려 주세요.' } = {}) {
  document.getElementById('login-progress-hint').textContent = hint
  document.getElementById('login-progress-message').textContent = message
  document.getElementById('login-progress').hidden = false
  for (const id of loginButtons) {
    const button = document.getElementById(id)
    button.disabled = true
    button.setAttribute('aria-busy', 'true')
  }
}

function clearLoginProgress() {
  loginPending = false
  document.getElementById('login-progress').hidden = true
  for (const id of loginButtons) {
    const button = document.getElementById(id)
    button.disabled = false
    button.removeAttribute('aria-busy')
  }
}

// 로그인 화면에서 뒤로 돌아온 경우 BFCache에 남아 있는 대기 표시를 해제한다.
window.addEventListener('pageshow', (event) => {
  if (event.persisted) clearLoginProgress()
})

export function isLoggedIn() {
  return loggedIn
}

/** 하루핑에서 쌓은 XP (합산 레벨 계산용, 비로그인 시 0) */
export function getHarupingXp() {
  return harupingXp
}

/** 레벨 표시 가능 여부 — /api/me 응답(성공/실패 무관)이 온 뒤에만 true */
export function isXpReady() {
  return xpReady
}

export function getNickname() {
  return nickname
}

/** 계정을 구분하는 익명 id (비로그인 시 null) */
export function getAccountId() {
  return accountId
}

/** 접속할 때 서버에서 받은 신년 말씀카드 { 연도: [카드 id, …] } */
export function getNewYearCards() {
  return newYearCards
}

/** 다시 뽑기 등에 지금까지 쓴 XP. 레벨을 정하는 누적 XP는 줄지 않는다. */
export function getPointsSpent() {
  return pointsSpent
}

/** 하루핑 XP와 쓴 XP를 다시 읽는다. 값이 바뀌었으면 true. */
export async function refreshXp() {
  try {
    const res = await fetch('/api/me', { cache: 'no-store', signal: AbortSignal.timeout(8000) })
    const me = res.ok ? await res.json() : null
    if (!me?.loggedIn || !loggedIn || me.trophyCacheId !== accountId) return false
    const before = harupingXp - pointsSpent
    harupingXp = typeof me.harupingXp === 'number' ? me.harupingXp : 0
    pointsSpent = me.haggadah?.pointsSpent || 0
    return harupingXp - pointsSpent !== before
  } catch {
    return false
  }
}

/** 카드를 계정에 보관하고 서버에 보관된 카드 전체를 돌려준다. redraw면 XP를 쓰고 카드를 더한다. XP가 부족하면 더해지지 않는다. */
export async function saveNewYearCard(year, card, redraw = false) {
  const res = await fetch('/api/newyear-card', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ year, card, redraw }),
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) throw new Error(`카드 보관 실패 (${res.status})`)
  const saved = await res.json()
  newYearCards = saved.cards
  pointsSpent = saved.pointsSpent || 0
  return newYearCards
}

// 나중에 불러오는 기능(신년 말씀카드)에 로그인 상태가 정해졌거나 바뀌었음을 알린다.
function announceAccount() {
  document.dispatchEvent(new CustomEvent('haggadah:account'))
}

export function initSync(opts) {
  if (!SYNC_ENABLED) return
  counter = opts.counter
  onChange = opts.onChange

  // 카카오 로그인에서 돌아온 경우 URL 정리 + 실패 안내
  const params = new URLSearchParams(location.search)
  const justLoggedIn = params.get('login') === 'ok'
  if (justLoggedIn) showLoginProgress({ message: '카카오 로그인 확인 중…', ...opts.returnProgress })
  if (params.has('login')) {
    const failed = params.get('login') === 'failed'
    history.replaceState(null, '', location.pathname)
    if (failed) opts.onLoginError?.()
  }

  // 세션 확인 → 로그인 상태면 서버 기록 병합
  fetch('/api/me', { cache: 'no-store' })
    .then((res) => (res.ok ? res.json() : { loggedIn: false }))
    .then((me) => {
      loggedIn = !!me.loggedIn
      nickname = me.nickname ?? null
      harupingXp = loggedIn && typeof me.harupingXp === 'number' ? me.harupingXp : 0
      xpReady = true
      accountId = loggedIn ? me.trophyCacheId ?? null : null
      newYearCards = (loggedIn && me.haggadah?.newYearCards) || {}
      pointsSpent = (loggedIn && me.haggadah?.pointsSpent) || 0
      opts.onUser?.(loggedIn, justLoggedIn, me.trophyCacheId)
      announceAccount()
      if (loggedIn) {
        const changed = counter.mergeRemote(me.haggadah || null)
        if (changed) onChange?.()
        flushPush() // 병합 결과(또는 첫 백업)를 서버에 기록
      }
    })
    .catch(() => {
      // 오프라인/로컬 개발 등 — 비로그인·로컬 XP 기준으로 표시
      xpReady = true
      opts.onUser?.(false, false)
      announceAccount()
    })
    .finally(() => { if (justLoggedIn) clearLoginProgress() })

  // 화면을 벗어날 때 저장 대기분을 즉시 반영
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPush()
  })
}

/** progress: 진행 표시에 쓸 문구 { message, hint } (생략하면 기본 문구) */
export function login(progress) {
  if (loginPending) return
  loginPending = true
  showLoginProgress(progress)
  keepPreviewForLogin()
  // 메시지가 한 프레임 그려진 뒤 페이지를 이동한다.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (loginPending) location.href = '/api/auth/kakao'
  }))
}

/** 닉네임 변경 (하루핑과 공유되는 닉네임) */
export async function changeNickname(name) {
  try {
    const res = await fetch('/api/nickname', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: name }),
    })
    const data = await res.json().catch(() => ({}))
    if (res.ok && data.ok) {
      nickname = data.nickname
      return { ok: true, nickname: data.nickname }
    }
    return { ok: false, error: data.error || '닉네임 변경에 실패했어요' }
  } catch {
    return { ok: false, error: '네트워크 오류가 발생했어요' }
  }
}

export async function logout() {
  try { await fetch('/api/auth/logout', { method: 'POST' }) } catch { /* 무시 */ }
  loggedIn = false
  nickname = null
  harupingXp = 0
  accountId = null
  newYearCards = {}
  pointsSpent = 0
  announceAccount()
}

// 조작이 멈춘 뒤 PUSH_DELAY_MS 후 저장 (연타 중에는 쓰기 없음)
export function schedulePush() {
  if (!loggedIn) return
  clearTimeout(pushTimer)
  pushTimer = setTimeout(flushPush, PUSH_DELAY_MS)
}

export async function flushPush({ signal } = {}) {
  if (!loggedIn) return
  clearTimeout(pushTimer)
  pushTimer = null
  try {
    await fetch('/api/haggadah-state', {
      signal,
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(counter.exportState()),
    })
  } catch (err) {
    console.error('동기화 저장 실패:', err)
  }
}
