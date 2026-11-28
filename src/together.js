// 함께 읊조리기: 누적 순위 대신 '이번 주·오늘 함께한 사람'을 먼저 보여 준다.
// 트로피는 순위가 아니라 오늘의 100회 완주를 기념하며, 누적 순위는 한 단계 안쪽에 둔다.
import './styles/together.css'
import { todayKey } from './storage.js'
import { GOAL } from './journey.js'
import * as sync from './sync.js'
import { enableTogether } from './leaderboard.js'

export function initTogether({ counter, showToast }) {
  const $ = (id) => document.getElementById(id)
  const card = document.querySelector('.leaderboard-card')
  card.classList.add('together-on')

  const panel = document.createElement('div')
  panel.id = 'together-panel'
  panel.innerHTML = `
    <p id="together-week" class="together-week" aria-live="polite"></p>
    <div class="together-today">
      <div><b id="together-participants">–</b><span>오늘 함께한 사람</span></div>
      <div><b id="together-completed">–</b><span>오늘 100회 완주</span></div>
    </div>
    <p id="together-mine" class="together-mine"></p>
    <p id="together-status" class="together-status" role="status"></p>
    <button id="btn-together-retry" class="together-link" type="button" hidden>다시 불러오기</button>
    <p id="together-note" class="together-note"></p>
    <button id="btn-together-ranking" class="together-link" type="button">누적 기록 보기 <span aria-hidden="true">›</span></button>`
  card.querySelector('.leaderboard-heading').after(panel)
  $('btn-leaderboard').firstChild.textContent = '🏆 함께 읊조리기 '

  const rankingParts = [
    card.querySelector('.leaderboard-description'), $('leaderboard-summary'), $('leaderboard-status'),
    $('leaderboard-list'), card.querySelector('.leaderboard-note'), $('btn-leaderboard-refresh'),
  ]

  const completedToday = () => counter.get() >= GOAL

  const ranking = enableTogether({
    renderShortcut(button, { trophyIcon, listIcon }) {
      const done = completedToday()
      button.replaceChildren(done ? trophyIcon(1) : listIcon())
      button.title = done ? '함께 읊조리기 · 오늘 100회 완주' : '함께 읊조리기 보기'
      button.setAttribute('aria-label', button.title)
    },
    open() {
      for (const part of rankingParts) part.hidden = true
      $('leaderboard-mine').hidden = true
      $('btn-together-ranking').hidden = false
      load()
    },
  })

  function renderMine() {
    const count = counter.get()
    $('together-mine').textContent = count >= GOAL
      ? '🏆 오늘의 100회를 채워 완주 트로피를 받았어요'
      : count >= 1
        ? `오늘 ${count}회 함께했어요 · ${GOAL - count}회 더 읊조리면 완주 트로피를 받아요`
        : '오늘 한 번만 읊조려도 함께한 사람이 돼요'
    $('together-note').textContent = sync.isLoggedIn()
      ? '카카오로 연결한 성도들의 기록을 모아 보여 줘요.'
      : '카카오로 연결한 성도들의 기록을 모아 보여 줘요. 연결하면 내 기록도 함께한 사람에 포함돼요.'
    $('btn-leaderboard-login').hidden = sync.isLoggedIn()
  }

  let requestId = 0
  async function load() {
    const id = ++requestId
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 8000)
    const today = todayKey()
    const sunday = new Date()
    sunday.setDate(sunday.getDate() - sunday.getDay())
    renderMine()
    $('together-week').textContent = '함께한 기록을 불러오는 중입니다.'
    $('together-status').textContent = ''
    $('btn-together-retry').hidden = true
    try {
      // 방금 읊조린 내 기록이 집계에 들어가도록 먼저 저장한다.
      if (sync.isLoggedIn()) await sync.flushPush({ signal: controller.signal })
      const res = await fetch(`/api/together?from=${todayKey(sunday)}&to=${today}`, { signal: controller.signal })
      if (!res.ok) throw new Error('조회 실패')
      const data = await res.json()
      if (id !== requestId) return
      // 집계는 1분 단위로 갱신되므로, 연결된 내 기록이 아직 반영되기 전이면 나를 포함해 보여 준다.
      const mine = sync.isLoggedIn() ? counter.get() : 0
      const day = data.days?.[today] || { participants: 0, completed: 0 }
      const participants = Math.max(day.participants, mine >= 1 ? 1 : 0)
      const completed = Math.max(day.completed, mine >= GOAL ? 1 : 0)
      const week = Math.max(data.participants || 0, participants)
      $('together-week').textContent = week
        ? `이번 주, 같은 말씀을 ${week.toLocaleString()}명이 읊조렸어요`
        : '이번 주 말씀을 가장 먼저 읊조려 보세요'
      $('together-participants').textContent = `${participants.toLocaleString()}명`
      $('together-completed').textContent = `${completed.toLocaleString()}명`
    } catch {
      if (id !== requestId) return
      $('together-week').textContent = ''
      $('together-participants').textContent = '–'
      $('together-completed').textContent = '–'
      $('together-status').textContent = '함께한 기록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'
      $('btn-together-retry').hidden = false
    } finally {
      clearTimeout(timer)
    }
  }

  $('btn-together-retry').addEventListener('click', load)
  $('btn-together-ranking').addEventListener('click', () => {
    for (const part of rankingParts) part.hidden = false
    $('btn-together-ranking').hidden = true
    ranking.loadRanking()
    // 눌린 버튼이 사라지므로 포커스를 카드 안에 남겨 Esc와 Tab 이동이 계속 동작하게 한다.
    $('btn-leaderboard-dismiss').focus()
  })

  // 말씀 달력에서 날짜를 고르면 그 주의 말씀을 함께 읊조린 사람 수를 알려 준다.
  let weekRequest = 0
  document.addEventListener('haggadah:verse-selected', async ({ detail }) => {
    const id = ++weekRequest
    const end = new Date(`${detail.week}T00:00:00Z`)
    end.setUTCDate(end.getUTCDate() + 6)
    const today = todayKey()
    const to = end.toISOString().slice(0, 10) < today ? end.toISOString().slice(0, 10) : today
    try {
      const res = await fetch(`/api/together?from=${detail.week}&to=${to}`, { signal: AbortSignal.timeout(8000) })
      const people = res.ok ? (await res.json()).participants || 0 : 0
      if (id === weekRequest && people) showToast(`이 말씀을 ${people.toLocaleString()}명이 함께 읊조렸어요`, 3000)
    } catch { /* 인원 안내 없이 말씀만 표시 */ }
  })

  // 오늘 100회를 채우거나 리셋하면 헤더의 완주 트로피를 바로 갱신한다(main.js 처리 뒤에 실행).
  for (const id of ['btn-increase', 'btn-reset']) $(id).addEventListener('click', ranking.refreshShortcut)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') ranking.refreshShortcut()
  })
}
