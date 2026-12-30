import './styles/base.css'
import './styles/main.css'
import { createElement, RefreshCw, ChevronLeft, ChevronRight, ChevronDown, Minus, Plus, ChartNoAxesColumnIncreasing } from 'lucide'
import { initCalendar } from './calendar.js'
import { todayKey } from './storage.js'
import { createCounter } from './counter.js'
import { cachedCurrentWeekVerse, currentWeekKey, fetchLatest, fetchArchivedVerse } from './verse.js'
import { celebrateMinor, celebrateGrand } from './celebrate.js'
import {
  GOAL, currentStreak, monthlyAchieved,
  haggadahXp, xpStateFromTotal, levelBadge,
  streakTitle, nextStreakTitle, treeStage,
} from './journey.js'
import * as sync from './sync.js'
import * as wakelock from './wakelock.js'
import { initLeaderboard, restoreRankingShortcut } from './leaderboard.js'
import { initShare } from './share.js'
import { initVerseSpeech } from './speech.js'
import { previewing, previewOption, release } from './preview.js'
import { supabase, isConfigured } from './supabase.js'
import { newYearSeason, loadCards, drawAfterLogin, linkProgress } from './newyear-state.js'

// 20/40/60/80회 짧은 피드백 메시지
const MILESTONE_MSGS = {
  20: '🌱 말씀이 마음에 심기고 있어요',
  40: '🌿 조금씩 익숙해지고 있어요',
  60: '🔥 절반을 훌쩍 넘었어요',
  80: '✨ 오늘의 말씀 완주가 가까워요',
}

const $ = (id) => document.getElementById(id)
const els = {
  date: $('date'),
  btnPrevVerse: $('btn-prev-verse'),
  btnNextVerse: $('btn-next-verse'),
  badge: $('title-badge'),
  ref: $('verse-ref'),
  body: $('verse-body'),
  counter: $('counter'),
  goalProgress: $('goal-progress'),
  goalFill: $('goal-fill'),
  goalText: $('goal-text'),
  toast: $('toast'),
  btnReset: $('btn-reset'),
  btnLang: $('btn-lang'),
  btnShare: $('btn-share'),
  btnRefreshVerse: $('btn-refresh-verse'),
  btnIncrease: $('btn-increase'),
  fontDecrease: $('font-decrease'),
  fontIncrease: $('font-increase'),
  doneOverlay: $('done-overlay'),
  btnDoneClose: $('btn-done-close'),
  btnStats: $('btn-stats'),
  btnDoneSync: $('btn-done-sync'),
  statsOverlay: $('stats-overlay'),
}

const themeSelect = $('theme-select')
themeSelect.value = document.documentElement.dataset.theme
function updateBrowserThemeColor() {
  document.querySelector('meta[name="theme-color"]').content =
    getComputedStyle(document.documentElement).getPropertyValue('--page-bg').trim()
}
updateBrowserThemeColor()
themeSelect.addEventListener('change', () => {
  document.documentElement.dataset.theme = themeSelect.value
  updateBrowserThemeColor()
  try { localStorage.setItem('haggadah.theme', themeSelect.value) } catch { /* 현재 화면에는 적용 */ }
})

const counter = createCounter()
// 다른 브라우저로 넘어올 때 붙인 언어(?lang=en)를 적용하고 주소에서는 지운다(speech.js).
{
  const url = new URL(location.href)
  const lang = url.searchParams.get('lang')
  if (lang === 'en' || lang === 'ko') {
    counter.setPref('lang', lang)
    url.searchParams.delete('lang')
    history.replaceState(history.state, '', url)
  }
}

const verseSpeech = initVerseSpeech({
  container: $('verse-audio'),
  button: $('btn-verse-audio'),
  referenceElement: $('verse-ref'),
  bodyElement: $('verse-body'),
  repeatInput: $('verse-audio-repeat'),
  speedSelect: $('verse-audio-rate'),
  savedSpeed: counter.getPref('speechRate'),
  onSpeedChange: (speed) => counter.setPref('speechRate', speed),
  onError: () => showToast('Unable to play audio. Please check your device’s speech settings.'),
})
initLeaderboard()
let verse = cachedCurrentWeekVerse()
let verseLoading = !verse
let latestVerseId = verse?.id
let browsingHistory = false
let navigationBusy = false
let oldestVerseId = null
let verseRequest = 0
let selectedDate = null
let calendar
for (const [button, icon, size] of [
  [els.btnPrevVerse, ChevronLeft, 22],
  [els.btnNextVerse, ChevronRight, 22],
  [els.fontDecrease, Minus, 18],
  [els.fontIncrease, Plus, 18],
  [els.btnStats, ChartNoAxesColumnIncreasing, 20],
  [els.btnRefreshVerse, RefreshCw, 16],
  [els.btnIncrease, Plus, 24],
  [$('date-chevron'), ChevronDown, 13],
]) {
  button.prepend(createElement(icon, {
    width: size, height: size, 'stroke-width': 1.8,
    'aria-hidden': 'true', focusable: 'false',
  }))
}

// ---------- 날짜 ----------
function displayedDateKey() {
  return selectedDate || (browsingHistory ? verse?.id : null) || todayKey()
}

function renderDate() {
  els.date.innerText = displayedDateKey().replaceAll('-', '.')
  const busy = navigationBusy || verseLoading || els.btnRefreshVerse.disabled
  els.btnPrevVerse.disabled = busy || !verse || verse.id === oldestVerseId
  els.btnNextVerse.disabled = busy || !browsingHistory
  $('btn-calendar').disabled = busy
  $('btn-calendar').setAttribute('aria-label', `${els.date.innerText} · 말씀 달력 열기`)
}

// ---------- 헤더 배지: 칭호 · 레벨 · 연속 ----------
// 레벨은 하루핑 XP와 합산 (로그인 시 서버에서 하루핑 XP를 받아온다)
function combinedXpState() {
  return xpStateFromTotal(haggadahXp(counter.stats()) + sync.getHarupingXp())
}

function renderBadge() {
  const s = counter.stats()
  const streak = currentStreak(s.counts)
  const parts = []
  const title = streakTitle(streak)
  if (title) parts.push(title)
  // 레벨은 서버 응답(하루핑 XP) 도착 후에만 표시 — 값이 바뀌어 보이는 혼란 방지
  if (sync.isXpReady()) {
    const xp = combinedXpState()
    if (xp.total > 0) parts.push(`${levelBadge(xp.level)} Lv.${xp.level}`)
  }
  if (streak >= 1) parts.push(`🔥 ${streak}일 연속`)
  els.badge.innerText = parts.length ? parts.join(' · ') : '🙏 오늘 첫 100회에 도전해요'
}

// ---------- 말씀 렌더 ----------
function renderVerse() {
  renderDate()
  const lang = counter.getPref('lang')
  const ko = lang === 'ko'
  $('theme-label').textContent = ko ? '색상 테마' : 'Color theme'
  for (const option of themeSelect.options) option.textContent = option.dataset[ko ? 'ko' : 'en']
  verseSpeech.update({
    visible: !ko,
    body: !verseLoading ? verse?.bodyEn : '',
    reference: verse?.referenceEn,
  })
  els.btnLang.innerText = ko ? '영문' : 'Korean'
  els.btnReset.innerText = ko ? '리셋' : 'Reset'
  els.btnShare.innerText = ko ? '공유' : 'Share'
  els.btnShare.setAttribute('aria-label', ko ? '카카오톡으로 읊조림 기록 공유' : 'Share your count on KakaoTalk')
  els.btnPrevVerse.setAttribute('aria-label', ko ? '이전 말씀' : 'Previous verse')
  els.btnNextVerse.setAttribute('aria-label', ko ? '다음 말씀' : 'Next verse')
  els.btnIncrease.setAttribute('aria-label', ko ? '읊조림 횟수 1회 추가' : 'Add one recitation')
  const refreshLabel = ko ? '말씀 새로고침' : 'Refresh verse'
  els.btnRefreshVerse.title = refreshLabel
  els.btnRefreshVerse.setAttribute('aria-label', refreshLabel)
  els.body.setAttribute('aria-busy', String(verseLoading))
  if (verseLoading) {
    els.ref.innerText = ''
    els.body.innerText = ko ? '말씀을 불러오는 중입니다.' : 'Loading the verse...'
    return
  }
  if (!verse) {
    els.ref.innerText = ''
    els.body.innerText = ko
      ? '아직 게시된 말씀이 없습니다.'
      : 'No verse has been published yet.'
    return
  }
  const en = !ko && verse.bodyEn
  const ref = (en ? verse.referenceEn : verse.reference) || ''
  const referenceText = ref ? `📖 ${ref}` : ''
  const bodyText = (en ? verse.bodyEn : verse.bodyKo) || ''
  // 같은 말씀을 다시 확인할 때 재생 중인 글자 범위를 유지한다.
  if (els.ref.textContent !== referenceText) els.ref.textContent = referenceText
  if (els.body.textContent !== bodyText) els.body.textContent = bodyText
}

renderDate()
renderVerse()
async function refreshVerse(options) {
  if (navigationBusy || (browsingHistory && !options?.force)) return
  const request = ++verseRequest
  const refreshed = browsingHistory
    ? await fetchArchivedVerse(verse.id)
    : await fetchLatest(options)
  if (request !== verseRequest) return
  if (browsingHistory && !refreshed) throw new Error('말씀이 삭제되었습니다.')
  verse = refreshed
  if (!browsingHistory) latestVerseId = verse?.id
  verseLoading = false
  renderVerse()
  applyFontSize()
}
refreshVerse()

async function navigateVerse(direction) {
  if (navigationBusy || verseLoading || !verse) return
  verseSpeech.stop()
  navigationBusy = true
  ++verseRequest // 먼저 시작한 자동 조회가 탐색한 말씀을 덮어쓰지 않도록 한다.
  els.btnRefreshVerse.disabled = true
  els.body.setAttribute('aria-busy', 'true')
  renderDate()
  try {
    const selected = await fetchArchivedVerse(verse.id, direction)
    if (!selected) {
      if (direction === 'previous') oldestVerseId = verse.id
      showToast(counter.getPref('lang') === 'ko'
        ? (direction === 'previous' ? '가장 이전 말씀입니다.' : '최신 말씀입니다.')
        : (direction === 'previous' ? 'This is the earliest verse.' : 'This is the latest verse.'))
      if (direction === 'next') {
        browsingHistory = false
        selectedDate = null
        latestVerseId = verse.id
      }
      return
    }
    verse = selected
    selectedDate = null
    browsingHistory = selected.id < latestVerseId
    if (!browsingHistory) latestVerseId = selected.id
  } catch {
    showToast(counter.getPref('lang') === 'ko'
      ? '말씀을 불러오지 못했습니다. 연결 상태를 확인해 주세요.'
      : 'Could not load the verse. Please check your connection.')
  } finally {
    navigationBusy = false
    els.btnRefreshVerse.disabled = false
    renderVerse()
    applyFontSize()
  }
}
els.btnPrevVerse.addEventListener('click', () => navigateVerse('previous'))
els.btnNextVerse.addEventListener('click', () => navigateVerse('next'))

calendar = initCalendar({
  getCounts: () => counter.stats().counts,
  getSelectedDate: displayedDateKey,
  async onSelect(day) {
    if (navigationBusy || verseLoading) return false
    verseSpeech.stop()
    navigationBusy = true
    ++verseRequest
    els.btnRefreshVerse.disabled = true
    renderDate()
    try {
      // 날짜 문자열의 요일로 주일을 계산해 기기 시간대의 영향을 피한다.
      const date = new Date(`${day}T00:00:00Z`)
      date.setUTCDate(date.getUTCDate() - date.getUTCDay())
      const week = date.toISOString().slice(0, 10)
      const selected = await fetchArchivedVerse(week).catch(() => {
        throw new Error('말씀을 불러오지 못했어요. 연결 상태를 확인하고 다시 선택해 주세요.')
      })
      if (!selected) throw new Error('선택한 주에는 게시된 말씀이 없어요. 다른 날짜를 선택해 주세요.')
      verse = selected
      selectedDate = day
      browsingHistory = selected.id < currentWeekKey()
      if (!browsingHistory) latestVerseId = selected.id
      document.dispatchEvent(new CustomEvent('haggadah:verse-selected', { detail: { week } }))
      return true
    } finally {
      navigationBusy = false
      els.btnRefreshVerse.disabled = false
      renderVerse()
      applyFontSize()
    }
  },
})

// 금주 말씀 수신 전과 다음 주 진입 시에만 조회하며, 숨겨진 탭은 건너뛴다.
setInterval(() => {
  if (document.visibilityState === 'visible' && !cachedCurrentWeekVerse()) refreshVerse()
}, 60 * 1000)
window.addEventListener('online', () => refreshVerse())
window.addEventListener('pageshow', (event) => {
  if (event.persisted) refreshVerse()
})

els.btnRefreshVerse.addEventListener('click', async () => {
  els.btnRefreshVerse.disabled = true
  els.btnRefreshVerse.setAttribute('aria-busy', 'true')
  renderDate()
  try {
    await refreshVerse({ force: true })
    showToast(counter.getPref('lang') === 'ko'
      ? (browsingHistory ? '말씀을 확인했습니다.' : '최신 말씀을 확인했습니다.')
      : 'Verse is up to date.')
  } catch {
    showToast(counter.getPref('lang') === 'ko'
      ? '말씀을 확인하지 못했습니다. 연결 상태를 확인해 주세요.'
      : 'Could not check the verse. Please check your connection.')
  } finally {
    els.btnRefreshVerse.disabled = false
    els.btnRefreshVerse.setAttribute('aria-busy', 'false')
    renderDate()
  }
})

els.btnLang.addEventListener('click', () => {
  counter.setPref('lang', counter.getPref('lang') === 'ko' ? 'en' : 'ko')
  renderVerse()
  applyFontSize()
})

// ---------- 글자 크기: 화면에 잘리지 않는 최대 크기로 자동 맞춤 ----------
// 사용자가 조절한 크기는 해당 말씀에만 적용하고 새 말씀은 자동 맞춤으로 시작한다.
const MIN_FONT = 12
const MAX_FONT = 44
const MAX_MANUAL_FONT = 80
const FONT_FIT_KEY = 'haggadah.verseFontFit.v1'
let fontDelta = parseInt(localStorage.getItem('verseFontDelta'), 10) || 0
let lastFontFit = null
try { lastFontFit = JSON.parse(localStorage.getItem(FONT_FIT_KEY)) } catch { /* 저장값이 없으면 자동 맞춤 */ }
let fontDeltaVerseId = null
try { fontDeltaVerseId = JSON.parse(lastFontFit?.key)[0] } catch { /* 이전 말씀을 알 수 없으면 자동 맞춤 */ }

const verseMain = document.querySelector('.verse-main')
const verseCard = document.querySelector('.verse-card')
let pinchGesture = null

// 이진 탐색으로 컨테이너를 넘치지 않는 최대 폰트 크기를 찾는다
function fitFontSize() {
  const mainStyle = getComputedStyle(verseMain)
  const avail = verseMain.clientHeight - parseFloat(mainStyle.paddingTop) - parseFloat(mainStyle.paddingBottom)
  if (avail <= 0) return null
  let lo = MIN_FONT
  let hi = MAX_FONT
  let best = MIN_FONT
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2)
    verseCard.style.fontSize = `${mid}px`
    if (verseCard.scrollHeight <= avail) {
      best = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return best
}

function fontFitKeys() {
  const keyParts = [verse.id, counter.getPref('lang'), els.ref.textContent, els.body.textContent, fontDelta]
  return {
    key: JSON.stringify(keyParts),
    // 이전 버전은 줄바꿈을 <br>로 저장해 textContent에 줄바꿈이 없었다.
    previousKey: JSON.stringify([keyParts[0], keyParts[1], keyParts[2], keyParts[3].replace(/\r\n?|\n/g, ''), fontDelta]),
  }
}

function rememberFontSize(key, size, manual = false, allowOverflow = false) {
  lastFontFit = { key, size, manual, ...(manual && { allowOverflow }) }
  try { localStorage.setItem(FONT_FIT_KEY, JSON.stringify(lastFontFit)) } catch { /* 저장할 수 없어도 화면은 유지 */ }
}

function applyFontSize({ preferredSize, keepManual = false } = {}) {
  if (pinchGesture) return
  if (verseLoading || !verse) {
    verseCard.style.fontSize = '20px'
    return
  }
  if (fontDeltaVerseId !== verse.id) {
    fontDelta = 0
    localStorage.setItem('verseFontDelta', '0')
    fontDeltaVerseId = verse.id
  }
  const fit = fitFontSize()
  if (fit === null) return
  const { key, previousKey } = fontFitKeys()
  let manual = preferredSize !== undefined
  let allowOverflow = manual && keepManual
  let size = Math.max(MIN_FONT, Math.min(allowOverflow ? MAX_MANUAL_FONT : fit, preferredSize ?? fit + fontDelta))
  let rememberedSize = size
  const savedManual = lastFontFit?.manual === true
    || (lastFontFit?.manual === undefined && fontDelta < 0)
  if (preferredSize === undefined && savedManual
    && (lastFontFit?.key === key || lastFontFit?.key === previousKey) && Number.isFinite(lastFontFit.size)
    && lastFontFit.size >= MIN_FONT && lastFontFit.size <= MAX_MANUAL_FONT) {
    manual = true
    // 이전 버전의 manual 값은 두 손가락 확대에만 사용됐다.
    allowOverflow = lastFontFit.manual === true && lastFontFit.allowOverflow !== false
    size = Math.min(allowOverflow ? MAX_MANUAL_FONT : fit, lastFontFit.size)
    rememberedSize = lastFontFit.size
  }
  verseCard.style.fontSize = `${size}px`
  rememberFontSize(key, manual ? rememberedSize : size, manual, allowOverflow)
  verseSpeech.refreshHighlight()
}

els.fontIncrease.addEventListener('click', () => {
  const currentSize = parseFloat(getComputedStyle(verseCard).fontSize)
  const keepManual = lastFontFit?.manual === true && lastFontFit.allowOverflow !== false
  fontDelta = Math.min(0, fontDelta + 4)
  localStorage.setItem('verseFontDelta', fontDelta)
  applyFontSize({ preferredSize: currentSize + 4, keepManual })
})
els.fontDecrease.addEventListener('click', () => {
  const currentSize = parseFloat(getComputedStyle(verseCard).fontSize)
  const keepManual = lastFontFit?.manual === true && lastFontFit.allowOverflow !== false
  fontDelta = Math.max(-(MAX_FONT - MIN_FONT), fontDelta - 4)
  localStorage.setItem('verseFontDelta', fontDelta)
  applyFontSize({ preferredSize: currentSize - 4, keepManual })
})

// 말씀 영역의 두 손가락 거리로 글자만 확대한다. 듣기 컨트롤은 일반 터치로 동작한다.
function touchDistance(touches) {
  return Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY)
}

function finishPinch() {
  if (!pinchGesture) return
  const gesture = pinchGesture
  pinchGesture = null
  if (verseLoading || !verse) return
  const { key } = fontFitKeys()
  if (key !== gesture.key) {
    applyFontSize()
  } else if (gesture.changed) {
    rememberFontSize(key, gesture.size, true, true)
    verseSpeech.refreshHighlight()
  } else {
    applyFontSize()
  }
}

verseMain.addEventListener('touchstart', (event) => {
  if (event.touches.length !== 2) {
    if (event.touches.length > 2) finishPinch()
    return
  }
  if (verseLoading || !verse) return
  for (const touch of Array.from(event.touches)) {
    const target = touch.target instanceof Element ? touch.target : touch.target?.parentElement
    if (!target || !verseMain.contains(target) || target.closest('.verse-audio, button, select, input, textarea, a, label')) return
  }
  const distance = touchDistance(event.touches)
  if (distance < 10) return
  const size = parseFloat(getComputedStyle(verseCard).fontSize)
  pinchGesture = { distance, startSize: size, size, changed: false, key: fontFitKeys().key }
  if (event.cancelable) event.preventDefault()
}, { passive: false })

verseMain.addEventListener('touchmove', (event) => {
  if (!pinchGesture || event.touches.length !== 2) return
  if (event.cancelable) event.preventDefault()
  const size = Math.max(MIN_FONT, Math.min(MAX_MANUAL_FONT,
    Math.round(pinchGesture.startSize * touchDistance(event.touches) / pinchGesture.distance)))
  if (size === pinchGesture.size) return
  pinchGesture.size = size
  pinchGesture.changed = true
  verseCard.style.fontSize = `${size}px`
  verseSpeech.refreshHighlight()
}, { passive: false })

verseMain.addEventListener('touchend', (event) => { if (event.touches.length < 2) finishPinch() })
verseMain.addEventListener('touchcancel', finishPinch)
window.addEventListener('pagehide', finishPinch)

applyFontSize()
window.addEventListener('resize', applyFontSize)
document.fonts?.ready.then(applyFontSize) // 세리프 폰트 로드 후 재계산
if (typeof ResizeObserver === 'function') {
  let lastWidth = 0
  let lastHeight = 0
  new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect
    if (width === lastWidth && height === lastHeight) return
    lastWidth = width
    lastHeight = height
    applyFontSize()
  }).observe(verseMain)
}

// ---------- 카운터 + 진행바 ----------
function renderCount(n) {
  els.counter.innerText = n
  els.goalFill.style.width = `${Math.min(n / GOAL, 1) * 100}%`
  els.goalText.innerText = `${n} / ${GOAL}`
  els.goalProgress.classList.toggle('goal-done', n >= GOAL)
  renderBadge()
  calendar?.refresh()
}

renderCount(counter.get())

// 자정 넘김: 다시 화면에 보일 때 오늘 날짜/카운트로 갱신
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    renderDate()
    renderCount(counter.get())
    refreshVerse()
  }
})

// ---------- 토스트 ----------
let toastTimer = null
function showToast(message, ms = 2200) {
  els.toast.innerText = message
  els.toast.hidden = false
  els.toast.classList.remove('toast-in')
  void els.toast.offsetWidth // 애니메이션 재시작
  els.toast.classList.add('toast-in')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { els.toast.hidden = true }, ms)
}

initShare({
  button: els.btnShare, counter, showToast,
  getVerse: () => verseLoading ? null : verse,
})

// ---------- 100회 완료 카드 ----------
function showDoneCard() {
  const s = counter.stats()
  const streak = currentStreak(s.counts)
  const xp = combinedXpState()
  const stage = treeStage(s.achievedDays)
  const prevStage = treeStage(Math.max(0, s.achievedDays - 1))
  const next = nextStreakTitle(streak)

  $('done-streak').innerText = `🔥 ${streak}일 연속 달성!`
  $('done-tree').innerText = prevStage.emoji !== stage.emoji
    ? `${prevStage.emoji} → ${stage.emoji}  말씀의 나무가 자랐어요!`
    : `${stage.emoji} 말씀의 나무가 자라는 중 (${s.achievedDays}일째)`
  $('done-total').innerText =
    `지금까지 ${s.total.toLocaleString()}번 읊조렸습니다`
    + (sync.isXpReady()
      ? ` · ${levelBadge(xp.level)} Lv.${xp.level} (다음 레벨까지 ${(xp.xpNeed - xp.xpInto).toLocaleString()} XP)`
      : '')
  $('done-month').innerText =
    `✅ 이번 달 ${monthlyAchieved(s.counts)}일 달성 · 🏆 최고 연속 ${s.bestStreak}일`

  const lines = [`🔥 내일 달성하면 ${streak + 1}일 연속`]
  if (next) {
    lines.push(next.remain === 1
      ? `내일이면 『${next.name}』 달성!`
      : `『${next.name}』까지 ${next.remain}일`)
  }
  $('done-tomorrow').innerText = lines.join('\n')

  els.doneOverlay.hidden = false
}

els.btnDoneClose.addEventListener('click', () => {
  els.doneOverlay.hidden = true
})

// ---------- +1 ----------
els.btnIncrease.addEventListener('click', () => {
  const prev = counter.get()
  const n = counter.increment()
  navigator.vibrate?.(10)
  renderCount(n)

  if (prev < GOAL && n >= GOAL) {
    // 오늘의 100회 달성: 대형 효과를 잠깐 보여준 뒤 완료 카드
    celebrateGrand()
    setTimeout(showDoneCard, 1000)
    sync.flushPush() // 달성 순간은 바로 저장
  } else {
    if (n % 100 === 0) {
      celebrateGrand()
    } else if (n % 10 === 0) {
      celebrateMinor()
      const msg = MILESTONE_MSGS[n]
      if (msg) showToast(msg)
    }
    sync.schedulePush()
  }
})

els.btnReset.addEventListener('click', () => {
  renderCount(counter.reset())
  sync.schedulePush()
})

// ---------- 상황판: 나의 말씀 여정 ----------
function renderStats() {
  const s = counter.stats()
  const streak = currentStreak(s.counts)
  const xp = combinedXpState()
  const stage = treeStage(s.achievedDays)
  const next = nextStreakTitle(streak)

  $('st-tree-emoji').innerText = stage.emoji
  $('st-tree-label').innerText = s.achievedDays > 0
    ? `말씀의 나무 — ${stage.name} (${s.achievedDays}일 달성)`
    : '말씀의 나무 — 씨앗 (첫 100회를 기다려요)'

  const title = streakTitle(streak)
  const titleParts = []
  if (title) titleParts.push(title)
  if (next) titleParts.push(`다음 칭호 『${next.name}』까지 ${next.remain}일`)
  $('st-title').innerText = titleParts.join(' · ') || '오늘 100회를 달성하면 여정이 시작돼요'

  $('st-streak').innerText = `🔥 ${streak}일`
  $('st-best').innerText = `🏆 ${s.bestStreak}일`
  $('st-month').innerText = `✅ ${monthlyAchieved(s.counts)}일`
  $('st-total').innerText = s.total.toLocaleString()

  if (sync.isXpReady()) {
    $('st-level').innerText =
      `${levelBadge(xp.level)} Lv.${xp.level} · ${xp.total.toLocaleString()} XP`
      + (sync.isLoggedIn() ? ' (하루핑 합산)' : '')
    $('st-level-remain').innerText = `Lv.${xp.level + 1}까지 ${(xp.xpNeed - xp.xpInto).toLocaleString()} XP`
    $('st-level-fill').style.width = `${Math.round((xp.xpInto / xp.xpNeed) * 100)}%`
  } else {
    $('st-level').innerText = '⏳ 레벨 불러오는 중'
    $('st-level-remain').innerText = ''
    $('st-level-fill').style.width = '0%'
  }

  $('st-today').innerText = `${counter.get()} / ${GOAL}`

  // 카카오 동기화 섹션
  const section = $('st-sync-section')
  section.hidden = !sync.SYNC_ENABLED
  if (sync.SYNC_ENABLED) {
    const on = sync.isLoggedIn()
    const name = sync.getNickname()
    $('st-sync-msg').innerText = on
      ? `☁️ ${name ? `${name}님, ` : ''}카카오 연결됨 — 기록이 자동 저장되고 하루핑과 XP가 합산돼요`
      : '지금 기록은 이 기기에만 저장되고 있어요.\n카카오로 로그인하면 안전하게 보관되고, 하루핑과 XP·레벨이 합산돼요.'
    $('btn-stats-kakao').hidden = on
    $('btn-stats-nickname').hidden = !on
    $('btn-stats-logout').hidden = !on
  }
}

function openStats() {
  renderStats()
  els.statsOverlay.hidden = false
}

$('btn-more-services').addEventListener('click', ({ currentTarget }) => {
  const more = $('more-services')
  more.hidden = !more.hidden
  currentTarget.setAttribute('aria-expanded', String(!more.hidden))
  currentTarget.textContent = more.hidden ? '더 보기' : '접기'
})

els.btnStats.addEventListener('click', openStats)
els.badge.addEventListener('click', openStats)
$('btn-stats-close').addEventListener('click', () => { els.statsOverlay.hidden = true })
$('btn-stats-kakao').addEventListener('click', () => sync.login())
$('btn-stats-nickname').addEventListener('click', async () => {
  const name = prompt('새 닉네임을 입력하세요 (1~16자)\n하루핑에도 함께 적용됩니다.', sync.getNickname() || '')
  if (name === null) return
  const result = await sync.changeNickname(name)
  if (result.ok) {
    showToast(`닉네임을 '${result.nickname}'(으)로 변경했어요`)
    renderStats()
  } else {
    showToast(result.error)
  }
})

$('btn-stats-logout').addEventListener('click', async () => {
  if (confirm('카카오 연결을 해제할까요?\n(기록은 이 기기와 서버에 그대로 남습니다)')) {
    await sync.logout()
    restoreRankingShortcut()
    renderSyncUI()
    showToast('카카오 연결을 해제했어요')
    renderStats()
  }
})

// ---------- 카카오 동기화 ----------
function renderSyncUI() {
  const on = sync.isLoggedIn()
  els.btnStats.classList.toggle('sync-on', sync.SYNC_ENABLED && on)
  els.btnDoneSync.hidden = !sync.SYNC_ENABLED || on
  if (!els.statsOverlay.hidden) renderStats()
}

renderSyncUI()
sync.initSync({
  counter,
  returnProgress: drawAfterLogin.pending() ? linkProgress('returning', counter.getPref('lang')) : undefined,
  onChange: () => renderCount(counter.get()), // 서버 기록 병합 후 화면 갱신
  onUser: (user, justLoggedIn, cacheId) => {
    restoreRankingShortcut(user && cacheId)
    renderSyncUI()
    renderCount(counter.get()) // 하루핑 XP 반영해 배지(합산 레벨) 갱신
    if (user && justLoggedIn) showToast('☁️ 카카오 연결됨 — 기록이 안전하게 저장돼요')
  },
  onLoginError: () => showToast('카카오 로그인에 실패했어요. 다시 시도해 주세요'),
})

els.btnDoneSync.addEventListener('click', () => sync.login())

// 로그인 안내: 기기당 1회, 접속 2초 후 살짝 보여준다
if (sync.SYNC_ENABLED && !localStorage.getItem('haggadah.kakaoNudge')) {
  setTimeout(() => {
    if (!sync.isLoggedIn()) {
      showToast('📊 왼쪽 위 버튼에서 내 여정 확인 + 카카오로 기록을 지킬 수 있어요', 3500)
      try { localStorage.setItem('haggadah.kakaoNudge', '1') } catch { /* 무시 */ }
    }
  }, 2000)
}

// ---------- 새 기능: ?preview=on 으로 켠 기기, 또는 관리자가 공개한 기능만 불러온다 ----------
const featureLoaders = {
  advent: () => import('./advent.js').then(({ initAdvent }) => initAdvent({ counter, showToast })),
  together: () => import('./together.js').then(({ initTogether }) => initTogether({ counter, showToast })),
  snow: () => import('./snow.js').then(({ initSnow }) => initSnow({ counter })),
  newyear: () => import('./newyear.js').then(({ initNewYear }) => initNewYear({ counter, showToast })),
}
// 지난 접속에서 확인한 공개 기능은 기억해 두었다가 바로 켠다(설정을 읽는 동안 화면이 뒤늦게 바뀌지 않게).
const RELEASED_KEY = 'haggadah.features'
try {
  release(JSON.parse(localStorage.getItem(RELEASED_KEY)) || [])
} catch { /* 기억한 값 없이 시작 */ }
// 어드벤트 날짜 줄과 트리가 놓일 자리를 말씀을 처음 그릴 때부터 비워 둔다(advent.js가 채운 뒤 해제).
const adventDay = /^\d{4}-\d{2}-\d{2}$/.test(previewOption('advent-date') || '') ? previewOption('advent-date') : todayKey()
if (previewing('advent') && adventDay.slice(5, 7) === '12') document.body.classList.add('advent-reserved')
// 신년 말씀카드 안내 줄도 아직 뽑지 않았거나 카카오를 연계하지 않은 동안에는 자리를 비워 둔다(newyear.js가 채운 뒤 해제).
const newYearDay = previewOption('newyear-date')
const newYear = newYearSeason(/^\d{4}-\d{2}-\d{2}$/.test(newYearDay || '') ? newYearDay : todayKey())
if (previewing('newyear') && newYear.active && (newYearDay || !loadCards().owner || !loadCards().cards[newYear.year])) {
  document.body.classList.add('newyear-reserved')
}

// 기능을 불러오지 못해도 기존 화면은 그대로 동작한다.
const startFeature = (feature) => featureLoaders[feature]().catch(() => {
  if (feature === 'advent' || feature === 'newyear') document.body.classList.remove(`${feature}-reserved`)
})
for (const feature of Object.keys(featureLoaders)) {
  if (previewing(feature)) startFeature(feature)
}
// 관리자 화면의 '새 기능 공개' 설정을 말씀 표시 뒤에 읽는다. 읽지 못하면 기억한 값 그대로 둔다.
// 새로 공개된 기능은 바로 켜고, 숨겨진 기능은 다음 접속부터 사라진다.
// 화면을 열어 둔 성도에게도 새로 고침 없이 나타나도록, 화면에 돌아올 때와 보고 있는 동안 2분마다 다시 확인한다.
const RELEASE_CHECK_MS = 2 * 60 * 1000
const RELEASE_CHECK_GAP_MS = 10 * 1000 // 앱을 빠르게 오갈 때 반복해서 읽지 않는다.
let releaseCheckedAt = -Infinity
async function checkReleased() {
  if (document.visibilityState !== 'visible' || performance.now() - releaseCheckedAt < RELEASE_CHECK_GAP_MS) return
  releaseCheckedAt = performance.now()
  try {
    const { data, error } = await supabase.from('settings').select('value').eq('key', 'features').limit(1)
      .abortSignal(AbortSignal.timeout(5000))
    if (error) return
    const value = data?.[0]?.value || {}
    const released = Object.keys(featureLoaders).filter((name) => value[name] === true)
    try { localStorage.setItem(RELEASED_KEY, JSON.stringify(released)) } catch { /* 다음 접속에 다시 읽는다 */ }
    for (const feature of release(released)) startFeature(feature)
  } catch { /* 공개 설정 없이 동작 */ }
}
if (isConfigured) {
  (window.requestIdleCallback || ((run) => setTimeout(run, 1200)))(checkReleased)
  document.addEventListener('visibilitychange', checkReleased)
  window.addEventListener('pageshow', (event) => { if (event.persisted) checkReleased() })
  window.addEventListener('online', checkReleased)
  setInterval(checkReleased, RELEASE_CHECK_MS)
}

// ---------- 화면 꺼짐 방지 (버튼 없이 첫 조작 시 자동 활성화) ----------
if (wakelock.supported) {
  let wakeRequested = false
  els.btnIncrease.addEventListener('click', () => {
    if (wakeRequested) return
    wakeRequested = true
    wakelock.enable()
    wakelock.reacquireOnVisible(() => true)
  })
}
