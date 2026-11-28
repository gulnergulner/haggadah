// 어드벤트 캘린더(12월 1일~24일 + 성탄 메시지).
// 그날 1회 이상 읊조리면 문이 열리고, 100회 이상이면 별이 붙는다.
// 별도 저장 없이 기기에 쌓인 일별 기록(counts)으로 판정한다.
import './styles/advent.css'
import { createElement, X } from 'lucide'
import { todayKey } from './storage.js'
import { GOAL } from './journey.js'
import { previewing, previewOption } from './preview.js'
import { ADVENT_QUESTIONS, CHRISTMAS_MESSAGE } from './advent-content.js'

const DOORS = ADVENT_QUESTIONS.length // 24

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

  function doorState(day, now) {
    if (day > now.date) return 'locked'
    const count = countOn(day, now)
    if (count >= GOAL) return 'star'
    if (count >= 1) return 'open'
    return day === now.date ? 'waiting' : 'missed'
  }

  function openedCount(now) {
    let opened = 0
    for (let day = 1; day <= Math.min(DOORS, now.date); day++) {
      if (countOn(day, now) >= 1) opened++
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
      ? t(`🎄 성탄을 기다리며 · ${opened}개의 문을 열었어요`, `🎄 Waiting for Christmas · ${opened} door${opened === 1 ? '' : 's'} opened`)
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
      <h3 id="advent-detail-date"></h3>
      <p id="advent-detail-status" class="advent-detail-status"></p>
      <p id="advent-detail-text" class="advent-detail-text"></p>
      <p id="advent-detail-together" class="advent-detail-together"></p>
      <button id="advent-back" class="btn done-btn" type="button"></button>
    </section>
    <p id="advent-note" class="calendar-note"></p>`
  document.body.append(dialog)
  $('advent-close').append(createElement(X, { width: 18, height: 18, 'aria-hidden': 'true' }))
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
    waiting: () => t('오늘 말씀을 읊조리면 열려요', 'Recite today’s verse to open'),
    missed: () => t('함께하지 못한 날', 'Not opened that day'),
    locked: () => t('아직 열 수 없어요', 'Not yet available'),
  }

  function renderDoors() {
    const now = season()
    $('advent-eyebrow').textContent = `Advent ${now.year}`
    $('advent-title').textContent = t('성탄을 기다리며', 'Waiting for Christmas')
    $('advent-close').setAttribute('aria-label', t('어드벤트 캘린더 닫기', 'Close Advent calendar'))
    $('advent-back').textContent = t('달력으로 돌아가기', 'Back to calendar')
    $('advent-note').textContent = t(
      '그날 말씀을 한 번 읊조리면 문이 열리고, 100회를 채우면 별이 붙어요.',
      'Recite the verse once that day to open its door; reach 100 to earn a star.')
    const opened = openedCount(now)
    $('advent-summary').textContent = t(
      `${DOORS}개의 문 가운데 ${opened}개를 열었어요`, `${opened} of ${DOORS} doors opened`)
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

  function showDetail(day) {
    const now = season()
    const lang = counter.getPref('lang') === 'ko' ? 'ko' : 'en'
    detailDay = day
    $('advent-detail-date').textContent = t(`12월 ${day}일`, `December ${day}`)
    if (day === 25) {
      $('advent-detail-status').textContent = ''
      $('advent-detail-text').textContent = CHRISTMAS_MESSAGE[lang]
    } else {
      const state = doorState(day, now)
      const count = countOn(day, now)
      $('advent-detail-status').textContent = state === 'missed' || state === 'waiting'
        ? STATE_LABEL[state]()
        : `${STATE_LABEL[state]()} · ${t(`${count}회`, `${count} recitation${count === 1 ? '' : 's'}`)}`
      // 오늘의 묵상은 문을 연 뒤에 보여 주고, 지난 날의 묵상은 언제든 읽을 수 있다.
      $('advent-detail-text').textContent = state === 'waiting'
        ? t('오늘의 묵상이 문 뒤에서 기다리고 있어요.', 'Today’s reflection is waiting behind the door.')
        : ADVENT_QUESTIONS[day - 1][lang]
    }
    renderTogether(day, now)
    doors.hidden = true
    $('advent-summary').hidden = true
    $('advent-note').hidden = true
    detail.hidden = false
    $('advent-back').focus()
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

  function close() {
    dialog.close()
    renderEntry()
    entry.focus()
  }

  entry.addEventListener('click', () => {
    detailDay = null
    detail.hidden = true
    doors.hidden = false
    $('advent-summary').hidden = false
    $('advent-note').hidden = false
    renderDoors()
    loadTogether(season())
    dialog.showModal()
    document.dispatchEvent(new CustomEvent('haggadah:advent-open'))
    ;(doors.querySelector('[aria-current="date"]:not(:disabled)') || $('advent-close')).focus()
  })
  doors.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-day]')
    if (button) showDetail(Number(button.dataset.day))
  })
  $('advent-back').addEventListener('click', showDoors)
  $('advent-close').addEventListener('click', close)
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault()
    if (detailDay) showDoors()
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
    showToast(t(`🎄 12월 ${now.date}일의 문이 열렸어요`, `🎄 The door for December ${now.date} is open`), 3000)
  })

  renderEntry()
}
