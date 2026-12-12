// 어드벤트 캘린더(12월 1일~24일 + 성탄 메시지).
// 그날 1회 이상 읊조리거나 날짜를 눌러 보면 성탄 이야기의 조각 하나를 얻고, 100회 이상이면 별이 붙는다.
// 읊조림은 기기에 쌓인 일별 기록(counts)으로, 눌러서 얻은 조각은 기기에 따로 저장해 판정한다.
import './styles/advent.css'
import { createElement, ChevronLeft, ChevronRight, X } from 'lucide'
import { todayKey } from './storage.js'
import { GOAL } from './journey.js'
import { previewing, previewOption } from './preview.js'
import { ADVENT_QUESTIONS, ADVENT_PIECES, CHRISTMAS_MESSAGE } from './advent-content.js'

const DOORS = ADVENT_QUESTIONS.length // 24
const PICKED_KEY = 'haggadah.advent' // { 연도: [눌러서 조각을 얻은 날짜들] }

// 미리보기에서는 ?advent-date=2026-12-10 으로 달력에 표시할 '오늘'을 바꿔 볼 수 있다.
// 읊조림 기록은 언제나 실제 날짜에 저장된다.
function adventToday() {
  const simulated = previewOption('advent-date') || ''
  return /^\d{4}-\d{2}-\d{2}$/.test(simulated) ? simulated : todayKey()
}

// 미리보기 전용 표시 예시(?advent-demo=on): 지난 날짜에 열린 문·별·빈 문을 섞어 보여 준다.
function demoCount(day) {
  if (day % 4 === 0) return 0
  return day % 3 === 0 ? GOAL : 12
}

export function initAdvent({ counter, showToast }) {
  const $ = (id) => document.getElementById(id)
  const t = (ko, en) => (counter.getPref('lang') === 'ko' ? ko : en)
  const demo = previewOption('advent-demo') === 'on'

  function season() {
    const today = adventToday()
    const [year, month, date] = today.split('-').map(Number)
    return { today, year, date, active: month === 12 }
  }

  function countOn(day, { today, year }) {
    const key = `${year}-12-${String(day).padStart(2, '0')}`
    if (key === today) return counter.get()
    if (demo && key < today) return demoCount(day)
    return counter.stats().counts[key] || 0
  }

  // 읊조리지 못한 날도 날짜를 눌러 보면 조각을 얻는다(이 기기에 저장).
  let picked = {}
  try { picked = JSON.parse(localStorage.getItem(PICKED_KEY)) || {} } catch { /* 빈 상태로 시작 */ }
  const isPicked = (day, now) => Array.isArray(picked[now.year]) && picked[now.year].includes(day)
  function pick(day, now) {
    if (day > Math.min(DOORS, now.date) || isPicked(day, now)) return
    picked[now.year] = [...(Array.isArray(picked[now.year]) ? picked[now.year] : []), day]
    try { localStorage.setItem(PICKED_KEY, JSON.stringify(picked)) } catch { /* 이번 접속에만 적용 */ }
  }

  function doorState(day, now) {
    if (day > now.date) return 'locked'
    const count = countOn(day, now)
    if (count >= GOAL) return 'star'
    if (count >= 1 || isPicked(day, now)) return 'open'
    return day === now.date ? 'waiting' : 'missed'
  }

  function openedCount(now) {
    let opened = 0
    for (let day = 1; day <= Math.min(DOORS, now.date); day++) {
      if (countOn(day, now) >= 1 || isPicked(day, now)) opened++
    }
    return opened
  }

  // ---------- 나의 말씀 여정의 진입 버튼 ----------
  const entry = document.createElement('button')
  entry.id = 'btn-advent'
  entry.type = 'button'
  entry.className = 'leaderboard-open advent-open'
  entry.setAttribute('aria-haspopup', 'dialog')
  const entryLabel = document.createElement('span')
  const entryArrow = document.createElement('span')
  entryArrow.setAttribute('aria-hidden', 'true')
  entryArrow.textContent = '›'
  entry.append(entryLabel, entryArrow)
  $('btn-leaderboard').after(entry)

  function renderEntry() {
    const now = season()
    entry.hidden = !now.active
    if (!now.active) return
    const opened = openedCount(now)
    entryLabel.textContent = opened
      ? t(`🎄 성탄을 기다리며 · ${opened}조각을 모았어요`, `🎄 Waiting for Christmas · ${opened} piece${opened === 1 ? '' : 's'} collected`)
      : t('🎄 성탄을 기다리며 · 오늘의 문을 열어 보세요', '🎄 Waiting for Christmas · Open today’s door')
  }

  // ---------- 달력 ----------
  const dialog = document.createElement('dialog')
  dialog.id = 'advent-dialog'
  dialog.className = 'calendar-dialog advent-dialog'
  dialog.setAttribute('aria-labelledby', 'advent-title')
  dialog.innerHTML = `
    <div class="calendar-topline"><span id="advent-eyebrow" class="calendar-eyebrow"></span><button id="advent-close" class="calendar-icon" type="button"></button></div>
    <h2 id="advent-title"></h2>
    <p id="advent-summary" class="advent-summary" aria-live="polite"></p>
    <div id="advent-doors" class="advent-doors" role="group"></div>
    <section id="advent-detail" class="advent-detail" hidden>
      <div class="advent-detail-nav">
        <button id="advent-prev" class="calendar-icon" type="button"></button>
        <h3 id="advent-detail-date" aria-live="polite"></h3>
        <button id="advent-next" class="calendar-icon" type="button"></button>
      </div>
      <p id="advent-detail-status" class="advent-detail-status"></p>
      <div id="advent-detail-piece" class="advent-piece">
        <span id="advent-piece-icon" class="advent-piece-icon" aria-hidden="true"></span>
        <strong id="advent-piece-name"></strong>
        <p id="advent-piece-line"></p>
        <span id="advent-piece-ref" class="advent-piece-ref"></span>
      </div>
      <p id="advent-detail-text" class="advent-detail-text"></p>
      <p id="advent-detail-together" class="advent-detail-together"></p>
      <button id="advent-back" class="btn done-btn" type="button"></button>
    </section>
    <p id="advent-note" class="calendar-note"></p>`
  document.body.append(dialog)
  for (const [id, icon] of [['advent-close', X], ['advent-prev', ChevronLeft], ['advent-next', ChevronRight]]) {
    $(id).append(createElement(icon, { width: 18, height: 18, 'aria-hidden': 'true' }))
  }
  const doors = $('advent-doors')
  const detail = $('advent-detail')
  let detailDay = null

  // 함께하는 달력: 달력을 열 때 한 번, 날짜별로 함께한 사람 수를 받아 온다.
  // 받지 못하면 인원 문구만 빼고 개인 달력은 그대로 동작한다.
  let together = {}
  async function loadTogether(now) {
    if (!previewing('together')) return
    try {
      const to = `${now.year}-12-${String(Math.min(now.date, 25)).padStart(2, '0')}`
      const res = await fetch(`/api/together?from=${now.year}-12-01&to=${to}`, { signal: AbortSignal.timeout(8000) })
      if (res.ok) together = (await res.json()).days || {}
    } catch { /* 인원 문구 없이 표시 */ }
    if (detailDay) renderTogether(detailDay, now)
  }

  function renderTogether(day, now) {
    const people = together[`${now.year}-12-${String(day).padStart(2, '0')}`]?.participants || 0
    $('advent-detail-together').textContent = people
      ? t(`이날 ${people.toLocaleString()}명이 함께 말씀을 읊조렸어요`,
        `${people.toLocaleString()} ${people === 1 ? 'person' : 'people'} recited the Word together that day`)
      : ''
  }

  const STATE_LABEL = {
    star: () => t('100회를 채워 별을 받았어요', 'Completed 100 — star earned'),
    open: () => t('문이 열렸어요', 'Door opened'),
    waiting: () => t('눌러서 오늘의 조각을 받아 보세요', 'Tap to collect today’s piece'),
    missed: () => t('눌러서 조각을 받아 보세요', 'Tap to collect this piece'),
    locked: () => t('아직 열 수 없어요', 'Not yet available'),
  }

  function pieceIcon(day) {
    const icon = document.createElement('span')
    icon.className = 'advent-piece-mark'
    icon.setAttribute('aria-hidden', 'true')
    icon.textContent = ADVENT_PIECES[day - 1].icon
    return icon
  }

  function renderDoors() {
    const now = season()
    $('advent-eyebrow').textContent = `Advent ${now.year}`
    $('advent-title').textContent = t('성탄을 기다리며', 'Waiting for Christmas')
    $('advent-close').setAttribute('aria-label', t('어드벤트 캘린더 닫기', 'Close Advent calendar'))
    $('advent-back').textContent = t('달력으로 돌아가기', 'Back to calendar')
    $('advent-note').textContent = t(
      '날짜를 누르거나 그날 말씀을 읊조리면 성탄 이야기의 조각을 얻고, 100회를 채우면 별이 붙어요.',
      'Tap a date or recite the verse that day to collect a piece of the Christmas story; reach 100 to earn a star.')
    const opened = openedCount(now)
    $('advent-summary').textContent = t(
      `성탄 이야기 ${DOORS}조각 가운데 ${opened}조각을 모았어요`, `${opened} of ${DOORS} pieces of the Christmas story collected`)
    doors.setAttribute('aria-label', t('날짜별 문', 'Doors by date'))

    const buttons = []
    for (let day = 1; day <= DOORS; day++) {
      const state = doorState(day, now)
      const button = document.createElement('button')
      button.type = 'button'
      button.className = `advent-door is-${state}`
      button.dataset.day = day
      button.disabled = state === 'locked'
      if (day === now.date) button.setAttribute('aria-current', 'date')
      const number = document.createElement('span')
      number.className = 'advent-door-number'
      number.textContent = day
      if (state === 'open' || state === 'star') button.append(pieceIcon(day))
      button.append(number)
      if (state === 'star') {
        const star = document.createElement('span')
        star.className = 'advent-door-star'
        star.setAttribute('aria-hidden', 'true')
        star.textContent = '★'
        button.append(star)
      }
      button.setAttribute('aria-label',
        `${t(`12월 ${day}일`, `December ${day}`)}${day === now.date ? t(', 오늘', ', today') : ''}, ${STATE_LABEL[state]()}`)
      buttons.push(button)
    }
    const christmas = document.createElement('button')
    christmas.type = 'button'
    christmas.className = `advent-door advent-christmas ${now.date >= 25 ? 'is-open' : 'is-locked'}`
    christmas.dataset.day = 25
    christmas.disabled = now.date < 25
    christmas.textContent = t('🎄 12월 25일 · 성탄', '🎄 December 25 · Christmas')
    buttons.push(christmas)
    doors.replaceChildren(...buttons)
  }

  // 펼쳐 볼 수 있는 마지막 날: 오늘까지, 25일부터는 성탄 메시지까지.
  const lastDay = (now) => (now.date >= 25 ? 25 : Math.min(DOORS, now.date))

  // 묵상을 펼친 채로 이전 날·다음 날로 넘긴다(버튼, 좌우 화살표 키, 좌우로 밀기).
  function step(offset) {
    if (!detailDay) return
    const day = detailDay + offset
    if (day < 1 || day > lastDay(season())) return
    showDetail(day, { keepFocus: true })
  }

  function showDetail(day, { keepFocus = false } = {}) {
    const now = season()
    const lang = counter.getPref('lang') === 'ko' ? 'ko' : 'en'
    detailDay = day
    $('advent-detail-date').textContent = t(`12월 ${day}일`, `December ${day}`)
    const piece = ADVENT_PIECES[day - 1]
    $('advent-detail-piece').hidden = !piece
    if (day === 25) {
      $('advent-detail-status').textContent = ''
      $('advent-detail-text').textContent = CHRISTMAS_MESSAGE[lang]
    } else {
      // 날짜를 눌러 보면 읊조리지 못한 날의 조각도 얻는다.
      pick(day, now)
      const state = doorState(day, now)
      const count = countOn(day, now)
      $('advent-detail-status').textContent = count >= 1
        ? `${STATE_LABEL[state]()} · ${t(`${count}회`, `${count} recitation${count === 1 ? '' : 's'}`)}`
        : t('조각을 모았어요', 'Piece collected')
      $('advent-detail-text').textContent = ADVENT_QUESTIONS[day - 1][lang]
      $('advent-piece-icon').textContent = piece.icon
      $('advent-piece-name').textContent = piece[lang]
      $('advent-piece-line').textContent = piece.line[lang]
      $('advent-piece-ref').textContent = piece.ref[lang]
      renderStrip()
    }
    renderTogether(day, now)
    doors.hidden = true
    $('advent-summary').hidden = true
    $('advent-note').hidden = true
    detail.hidden = false
    $('advent-prev').disabled = day <= 1
    $('advent-next').disabled = day >= lastDay(now)
    $('advent-prev').setAttribute('aria-label', t('이전 날', 'Previous day'))
    $('advent-next').setAttribute('aria-label', t('다음 날', 'Next day'))
    dialog.scrollTop = 0
    // 넘기던 버튼이 끝에 닿아 꺼지면 포커스를 잃지 않게 옮긴다.
    if (!keepFocus || document.activeElement?.disabled || !dialog.contains(document.activeElement)) $('advent-back').focus()
  }

  function showDoors() {
    const day = detailDay
    detailDay = null
    detail.hidden = true
    doors.hidden = false
    $('advent-summary').hidden = false
    $('advent-note').hidden = false
    renderDoors()
    ;(doors.querySelector(`[data-day="${day}"]:not(:disabled)`) || $('advent-close')).focus()
  }

  let opener = entry
  function close() {
    dialog.close()
    renderEntry()
    renderStrip()
    opener.focus()
  }

  // day를 주면 그날의 묵상을 바로 펼친다(말씀 화면 아래 날짜 줄에서 열 때).
  function openCalendar(from, day = null) {
    opener = from
    detailDay = null
    detail.hidden = true
    doors.hidden = false
    $('advent-summary').hidden = false
    $('advent-note').hidden = false
    renderDoors()
    loadTogether(season())
    dialog.showModal()
    document.dispatchEvent(new CustomEvent('haggadah:advent-open'))
    if (day) showDetail(day)
    else (doors.querySelector('[aria-current="date"]:not(:disabled)') || $('advent-close')).focus()
  }
  entry.addEventListener('click', () => openCalendar(entry))

  // ---------- 말씀 화면 아래의 날짜 줄: 왼쪽부터 1~24 ----------
  const strip = document.createElement('nav')
  strip.id = 'advent-strip'
  strip.className = 'advent-strip'
  document.querySelector('.dock').before(strip)
  let stripSignature = ''
  let stripDay = 0
  let stripTouched = false // 사용자가 직접 넘겨 본 뒤에는 위치를 빼앗지 않는다.

  // 오늘(지난 뒤에는 마지막) 날짜를 날짜 줄 가운데로 옮긴다.
  function centerToday() {
    if (stripTouched || strip.hidden || !strip.clientWidth) return
    const current = strip.querySelector('[aria-current="date"]') || strip.lastElementChild
    if (!current) return
    const offset = current.getBoundingClientRect().left - strip.getBoundingClientRect().left
    strip.scrollLeft += offset - (strip.clientWidth - current.offsetWidth) / 2
  }
  for (const type of ['pointerdown', 'touchstart', 'wheel', 'keydown']) {
    strip.addEventListener(type, () => { stripTouched = true }, { passive: true })
  }
  // 처음 자리를 잡을 때, 화면이 돌아가거나 크기가 바뀔 때, 글꼴이 늦게 들어올 때도 다시 맞춘다.
  if ('ResizeObserver' in window) new ResizeObserver(() => centerToday()).observe(strip)
  window.addEventListener('load', () => centerToday())
  document.fonts?.ready.then(() => centerToday())

  // 날짜 줄 오른쪽 위에 서는 성탄 트리(장식용, 조작을 가로막지 않는다). 눈이 오면 가지에 눈이 얹힌다.
  const tree = document.createElement('div')
  tree.className = 'advent-tree'
  tree.setAttribute('aria-hidden', 'true')
  tree.innerHTML = `
    <svg viewBox="0 0 48 60">
      <rect class="trunk" x="20" y="49" width="8" height="10" rx="1.5"/>
      <path class="tier tier-3" d="M24 24 45 51H3Z"/>
      <path class="tier tier-2" d="M24 14 40 37H8Z"/>
      <path class="tier tier-1" d="M24 6 35 24H13Z"/>
      <g class="tree-snow">
        <path d="M14.5 23q4.5-2.5 9.5 0t9.5 0"/><path d="M10 36q7-3 14 0t14 0"/><path d="M5.5 50q9-3.5 18.5 0t18.5 0"/>
      </g>
      <circle class="light l1" cx="21" cy="19" r="1.9"/><circle class="light l2" cx="29" cy="30" r="2.1"/>
      <circle class="light l3" cx="17" cy="31" r="2.1"/><circle class="light l1" cx="33" cy="44" r="2.3"/>
      <circle class="light l2" cx="13" cy="45" r="2.3"/><circle class="light l3" cx="24" cy="42" r="2.3"/>
      <path class="tree-star" d="m24 0 2 4.1 4.5.6-3.3 3.2.8 4.5L24 10.3l-4 2.1.8-4.5-3.3-3.2 4.5-.6Z"/>
    </svg>`
  document.querySelector('.dock').prepend(tree)

  function renderStrip() {
    const now = season()
    strip.hidden = !now.active
    tree.hidden = !now.active
    // 날짜 줄과 트리가 자리를 잡았으므로 미리 비워 둔 자리(main.js)를 돌려준다.
    document.body.classList.remove('advent-reserved')
    if (!now.active) return
    strip.setAttribute('aria-label', t('어드벤트 캘린더', 'Advent calendar'))
    const states = Array.from({ length: DOORS }, (_, i) => doorState(i + 1, now))
    const signature = `${now.today}|${counter.getPref('lang')}|${states.join()}`
    if (signature === stripSignature) return
    stripSignature = signature
    // 날짜가 바뀌면(자정을 넘겨 다시 열었을 때 등) 새 오늘로 다시 가운데 맞춘다.
    if (now.today !== stripDay) { stripDay = now.today; stripTouched = false }
    strip.replaceChildren(...states.map((state, i) => {
      const day = i + 1
      const button = document.createElement('button')
      button.type = 'button'
      button.className = `advent-chip is-${state}`
      button.dataset.day = day
      button.disabled = state === 'locked'
      const number = document.createElement('span')
      number.textContent = day
      const collected = state === 'open' || state === 'star'
      if (collected) button.append(pieceIcon(day))
      button.append(number)
      if (day === now.date) button.setAttribute('aria-current', 'date')
      button.setAttribute('aria-label',
        `${t(`12월 ${day}일`, `December ${day}`)}${day === now.date ? t(', 오늘', ', today') : ''}, ${STATE_LABEL[state]()}`
        + (collected ? `, ${ADVENT_PIECES[i][counter.getPref('lang') === 'ko' ? 'ko' : 'en']}` : ''))
      return button
    }))
    centerToday()
    requestAnimationFrame(() => centerToday())
  }
  strip.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-day]')
    if (button) openCalendar(button, Number(button.dataset.day))
  })
  for (const id of ['btn-increase', 'btn-reset', 'btn-lang']) $(id).addEventListener('click', renderStrip)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') renderStrip()
  })
  doors.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-day]')
    if (button) showDetail(Number(button.dataset.day))
  })
  $('advent-back').addEventListener('click', showDoors)
  $('advent-prev').addEventListener('click', () => step(-1))
  $('advent-next').addEventListener('click', () => step(1))
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft') step(-1)
    else if (event.key === 'ArrowRight') step(1)
  })
  let swipeStart = null
  detail.addEventListener('touchstart', (event) => {
    swipeStart = event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null
  }, { passive: true })
  detail.addEventListener('touchend', (event) => {
    if (!swipeStart) return
    const dx = event.changedTouches[0].clientX - swipeStart.x
    const dy = event.changedTouches[0].clientY - swipeStart.y
    swipeStart = null
    // 위아래 스크롤과 구분되는 뚜렷한 가로 밀기만 받는다.
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1)
  }, { passive: true })
  $('advent-close').addEventListener('click', close)
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault()
    if (detailDay && opener === entry) showDoors()
    else close()
  })
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return
    const rect = dialog.getBoundingClientRect()
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close()
  })

  // 나의 말씀 여정을 열 때마다 열린 문 개수를 다시 센다(main.js의 열기 처리 뒤에 실행된다).
  for (const id of ['btn-stats', 'title-badge']) $(id).addEventListener('click', renderEntry)

  // 그날의 첫 읊조림으로 문이 열리는 순간을 알린다.
  let announcedDay = null
  $('btn-increase').addEventListener('click', () => {
    const now = season()
    if (!now.active || now.date > DOORS || counter.get() !== 1 || announcedDay === now.today) return
    announcedDay = now.today
    const piece = ADVENT_PIECES[now.date - 1]
    showToast(t(`${piece.icon} 12월 ${now.date}일의 문이 열렸어요 · ${piece.ko}`, `${piece.icon} The door for December ${now.date} is open · ${piece.en}`), 3000)
  })

  renderEntry()
  renderStrip()
}
