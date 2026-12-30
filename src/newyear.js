// 신년 말씀카드: 한 해에 한 장을 간직하고, 뽑기 기간에는 다시 뽑아 바꿀 수 있다.
// 로그인하지 않으면 이 기기에만 두고, 카카오로 연결하면 계정에 보관해 다른 기기에서도 본다.
import './styles/newyear.css'
import { createElement, X } from 'lucide'
import { todayKey } from './storage.js'
import { previewOption } from './preview.js'
import { newYearSeason, loadCards, storeCards } from './newyear-state.js'
import { NEW_YEAR_CARDS } from './newyear-content.js'
import * as sync from './sync.js'
import { initHologram } from './hologram.js'

const DECK_SIZE = 5
const FLIP_DELAY_MS = 700

export function initNewYear({ counter, showToast }) {
  const $ = (id) => document.getElementById(id)
  const lang = () => (counter.getPref('lang') === 'ko' ? 'ko' : 'en')
  const t = (ko, en) => (lang() === 'ko' ? ko : en)
  const findCard = (id) => NEW_YEAR_CARDS.find((card) => card.id === id)

  // 미리보기에서 ?newyear-date=2027-01-01 로 날짜를 바꿔 뽑은 카드는 어디에도 저장하지 않는다.
  const simulated = previewOption('newyear-date') || ''
  const trial = /^\d{4}-\d{2}-\d{2}$/.test(simulated)
  const season = () => newYearSeason(trial ? simulated : todayKey())

  let state = trial ? { owner: null, cards: {}, replaces: {} } : loadCards()
  let stored = {} // 계정에 보관된 것이 확인된 카드
  let drawing = false
  let redrawing = false // 다시 뽑으려고 카드를 펼쳐 둔 상태. 고르기 전에는 지금 카드가 그대로 남는다.
  let saving = false
  let viewYear = null
  let deck = []
  let notice = ''

  const persist = () => { if (!trial) storeCards(state) }
  const ready = () => trial || sync.isXpReady()
  const yearsWithCard = () => Object.keys(state.cards).map(Number).filter((year) => findCard(state.cards[year]))
  const isStored = (year) => !!stored[year] && stored[year] === state.cards[year]

  // ---------- 진입: 말씀 화면 아래 안내 줄(뽑기 전에만) + 나의 말씀 여정 ----------
  const banner = document.createElement('button')
  banner.id = 'newyear-banner'
  banner.type = 'button'
  banner.className = 'newyear-banner'
  document.querySelector('.dock').before(banner)

  const entry = document.createElement('button')
  entry.id = 'btn-newyear'
  entry.type = 'button'
  entry.className = 'leaderboard-open'
  $('btn-leaderboard').after(entry)
  for (const button of [banner, entry]) {
    const arrow = document.createElement('span')
    arrow.setAttribute('aria-hidden', 'true')
    arrow.textContent = '›'
    button.append(document.createElement('span'), arrow)
    button.setAttribute('aria-haspopup', 'dialog')
    button.addEventListener('click', () => open(button))
  }

  function renderEntries() {
    const { active, year } = season()
    const canDraw = active && !state.cards[year]
    banner.hidden = !canDraw
    document.body.classList.remove('newyear-reserved')
    entry.hidden = !canDraw && !yearsWithCard().length
    banner.firstChild.textContent = t(`🎴 ${year}년 말씀카드를 뽑아 보세요`, `🎴 Draw your verse for ${year}`)
    entry.firstChild.textContent = canDraw
      ? t(`🎴 ${year}년 말씀카드 뽑기`, `🎴 Draw your verse for ${year}`)
      : t('🎴 나의 말씀카드 보기', '🎴 My verse cards')
  }

  // ---------- 카드 창 ----------
  const dialog = document.createElement('dialog')
  dialog.id = 'newyear-dialog'
  dialog.className = 'calendar-dialog newyear-dialog'
  dialog.setAttribute('aria-labelledby', 'newyear-title')
  dialog.innerHTML = `
    <div class="calendar-topline"><span id="newyear-eyebrow" class="calendar-eyebrow"></span><button id="newyear-close" class="calendar-icon" type="button"></button></div>
    <h2 id="newyear-title"></h2>
    <div id="newyear-years" class="newyear-years" role="group" hidden></div>
    <div id="newyear-deck" class="newyear-deck" role="group"></div>
    <article id="newyear-card" class="newyear-card" tabindex="-1" hidden>
      <span class="holo-foil" aria-hidden="true"></span>
      <span class="holo-sparkle" aria-hidden="true"></span>
      <span class="holo-glare" aria-hidden="true"></span>
      <span id="newyear-card-year" class="newyear-card-year"></span>
      <p id="newyear-card-text"></p>
      <strong id="newyear-card-ref"></strong>
    </article>
    <p id="newyear-status" class="newyear-status" role="status"></p>
    <button id="btn-newyear-login" class="btn done-sync-btn" type="button" hidden></button>
    <button id="btn-newyear-retry" class="btn done-btn" type="button" hidden></button>
    <button id="btn-newyear-redraw" class="btn newyear-redraw" type="button" hidden></button>`
  document.body.append(dialog)
  $('newyear-close').append(createElement(X, { width: 18, height: 18, 'aria-hidden': 'true' }))

  const hologram = initHologram($('newyear-card'))

  function shuffleDeck() {
    // 다시 뽑을 때 같은 카드가 또 나오지 않게 지금 카드는 뺀다.
    const pool = NEW_YEAR_CARDS.map((card) => card.id).filter((id) => id !== state.cards[season().year])
    for (let i = 0; i < DECK_SIZE; i++) {
      const j = i + Math.floor(Math.random() * (pool.length - i))
      ;[pool[i], pool[j]] = [pool[j], pool[i]]
    }
    deck = pool.slice(0, DECK_SIZE)
    $('newyear-deck').replaceChildren(...deck.map((id, i) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'newyear-back'
      button.style.setProperty('--slot', i - (DECK_SIZE - 1) / 2)
      const mark = document.createElement('span')
      mark.setAttribute('aria-hidden', 'true')
      mark.textContent = '✦'
      button.append(mark)
      button.addEventListener('click', () => draw(id, button))
      return button
    }))
  }

  function statusText(drawn) {
    if (notice) return notice
    if (!drawn) {
      if (!ready()) return t('보관된 카드가 있는지 확인하고 있어요.', 'Checking for a saved card.')
      return drawing
        ? t('카드를 펼치고 있어요.', 'Turning your card over.')
        : redrawing
          ? t('새 카드를 고르면 지금 카드 대신 간직하게 돼요.', 'The card you choose will replace your current one.')
          : t('기도하는 마음으로 한 장을 골라 주세요.', 'Pause to pray, then choose one card.')
    }
    if (trial) return t('미리보기에서 뽑은 카드는 저장되지 않아요.', 'Cards drawn in preview are not saved.')
    if (!sync.isLoggedIn()) {
      return t('지금은 이 기기에서만 볼 수 있어요. 카카오로 연결하면 카드가 보관되고 다른 기기에서도 볼 수 있어요.',
        'This card is only on this device. Connect Kakao to keep it and see it on your other devices.')
    }
    if (isStored(viewYear)) return t('☁️ 카카오 계정에 보관했어요.', '☁️ Saved to your Kakao account.')
    if (saving) return t('카드를 보관하고 있어요.', 'Saving your card.')
    return t('아직 계정에 보관하지 못했어요. 카드는 이 기기에 남아 있어요.', 'Not saved to your account yet. The card is still on this device.')
  }

  function render() {
    renderEntries()
    if (!dialog.open) return
    const { active, year } = season()
    const years = [...new Set([...yearsWithCard(), ...(active ? [year] : [])])].sort((a, b) => b - a)
    if (!years.includes(viewYear)) viewYear = years[0] ?? year
    const current = active && viewYear === year
    if (!current) redrawing = false
    const card = drawing || redrawing ? null : findCard(state.cards[viewYear])
    const guest = !trial && !sync.isLoggedIn()

    $('newyear-eyebrow').textContent = t('신년 말씀카드', 'New Year verse card')
    $('newyear-close').setAttribute('aria-label', t('말씀카드 닫기', 'Close verse card'))
    $('newyear-title').textContent = card
      ? t(`${viewYear}년, 나에게 주신 말씀`, `My verse for ${viewYear}`)
      : redrawing
        ? t(`${viewYear}년 말씀카드 다시 뽑기`, `Draw again for ${viewYear}`)
        : t(`${viewYear}년 말씀카드 뽑기`, `Draw your verse for ${viewYear}`)

    $('newyear-years').hidden = years.length < 2
    $('newyear-years').setAttribute('aria-label', t('연도 선택', 'Choose a year'))
    $('newyear-years').replaceChildren(...years.map((value) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.dataset.year = value
      button.textContent = value
      button.disabled = drawing
      button.setAttribute('aria-pressed', String(value === viewYear))
      return button
    }))

    $('newyear-deck').hidden = !!card
    $('newyear-deck').setAttribute('aria-label', t('카드 고르기', 'Choose a card'))
    ;[...$('newyear-deck').children].forEach((button, i) => {
      button.disabled = drawing || saving || !ready()
      button.setAttribute('aria-label', t(`${i + 1}번째 카드 뽑기`, `Draw card ${i + 1}`))
    })
    $('newyear-card').hidden = !card
    if (card) {
      $('newyear-card-year').textContent = viewYear
      $('newyear-card-text').textContent = card[lang()]
      $('newyear-card-ref').textContent = card.ref[lang()]
    }
    $('newyear-status').textContent = statusText(!!card)
    $('btn-newyear-login').hidden = !card || !guest
    $('btn-newyear-login').textContent = t('💬 카카오로 카드 보관하기', '💬 Keep it with Kakao')
    $('btn-newyear-retry').hidden = !card || trial || guest || saving || isStored(viewYear)
    $('btn-newyear-retry').textContent = t('다시 보관하기', 'Try saving again')
    $('btn-newyear-redraw').hidden = !redrawing && !(card && current)
    $('btn-newyear-redraw').disabled = saving || !ready()
    $('btn-newyear-redraw').textContent = redrawing ? t('지금 카드 그대로 두기', 'Keep my current card') : t('🎴 다시 뽑기', '🎴 Draw again')
  }

  /** 아직 계정에 없는 카드를 보관한다. 다시 뽑은 카드는 알고 있던 카드만 바꾸고, 그 밖에는 계정의 카드로 맞춘다. */
  async function upload() {
    if (trial || saving || !sync.isLoggedIn()) return false
    const account = sync.getAccountId()
    saving = true
    let uploaded = false
    try {
      for (const year of yearsWithCard().filter((value) => !isStored(value))) {
        const cards = await sync.saveNewYearCard(year, state.cards[year], state.replaces[year])
        if (sync.getAccountId() !== account) return false // 보관하는 사이 연결이 바뀌었다.
        if (cards[year] !== state.cards[year]) {
          notice = t('이미 보관해 둔 카드가 있어 그 카드를 보여 드려요.', 'You already have a saved card, so here it is.')
        }
        stored = cards
        state.cards = { ...cards, ...state.cards, [year]: cards[year] }
        delete state.replaces[year]
        persist()
        uploaded = true
      }
    } catch (err) {
      console.error('말씀카드 보관 실패:', err)
      uploaded = false
    } finally {
      saving = false
    }
    return uploaded
  }

  async function draw(id, button) {
    const { active, year } = season()
    if (drawing || saving || !ready() || !active || viewYear !== year || (state.cards[year] && !redrawing)) return
    drawing = true
    redrawing = false
    notice = ''
    button.classList.add('is-picked')
    // 보관에 실패하거나 연결이 끊겨 있어도 나중에 이 카드를 바꿔 달라고 요청할 수 있게 적어 둔다.
    const previous = stored[year] || state.replaces[year] || state.cards[year]
    if (previous) state.replaces[year] = previous
    state.cards = { ...state.cards, [year]: id }
    persist()
    navigator.vibrate?.(10)
    render()
    await Promise.all([upload(), new Promise((resolve) => setTimeout(resolve, FLIP_DELAY_MS))])
    drawing = false
    render()
    if (dialog.open) $('newyear-card').focus()
  }

  // 접속 후 로그인 상태가 정해지거나 바뀔 때: 계정의 카드를 받고, 기기에만 있던 카드는 계정에 보관한다.
  async function syncAccount() {
    if (trial) return
    notice = ''
    stored = { ...sync.getNewYearCards() }
    if (sync.isLoggedIn()) {
      const account = sync.getAccountId()
      // 다른 계정으로 뽑아 둔 카드는 이 계정에 섞지 않는다.
      if (state.owner && state.owner !== account) state = { owner: null, cards: {}, replaces: {} }
      // 다시 뽑았지만 아직 보관하지 못한 카드는 계정의 카드로 덮지 않는다.
      const settled = Object.fromEntries(Object.entries(stored).filter(([year, id]) => state.replaces[year] !== id || !state.cards[year]))
      const replaced = Object.keys(settled).some((year) => state.cards[year] && state.cards[year] !== settled[year])
      for (const year of Object.keys(settled)) delete state.replaces[year]
      if (replaced) showToast(t('🎴 먼저 보관해 둔 말씀카드로 보여 드려요', '🎴 Showing the verse card you saved earlier'), 3000)
      state = { ...state, owner: account, cards: { ...state.cards, ...settled } }
      persist()
      const saved = upload()
      render()
      if (await saved) showToast(t('🎴 말씀카드를 카카오 계정에 보관했어요', '🎴 Verse card saved to your Kakao account'), 3000)
    }
    render()
  }

  let opener = entry
  function open(from) {
    opener = from
    viewYear = null
    notice = ''
    redrawing = false
    if (!drawing) shuffleDeck()
    dialog.showModal()
    hologram.start()
    render()
    dialog.scrollTop = 0
  }

  $('newyear-years').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-year]')
    if (!button) return
    viewYear = Number(button.dataset.year)
    redrawing = false
    notice = ''
    render()
    $('newyear-years').querySelector('[aria-pressed="true"]')?.focus()
  })
  $('btn-newyear-login').addEventListener('click', () => {
    dialog.close() // 로그인 진행 표시가 창에 가려지지 않게 닫는다.
    sync.login()
  })
  $('btn-newyear-retry').addEventListener('click', async () => {
    const saved = upload()
    render()
    await saved
    render()
    if (dialog.open) $('newyear-card').focus()
  })
  $('btn-newyear-redraw').addEventListener('click', () => {
    redrawing = !redrawing
    notice = ''
    if (redrawing) shuffleDeck()
    render()
    dialog.scrollTop = 0
    ;(redrawing ? $('newyear-deck').firstChild : $('newyear-card')).focus()
  })
  $('newyear-close').addEventListener('click', () => dialog.close())
  dialog.addEventListener('close', hologram.stop)
  dialog.addEventListener('close', () => (opener.hidden ? $('btn-stats') : opener).focus())
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return
    const rect = dialog.getBoundingClientRect()
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close()
  })
  $('btn-lang').addEventListener('click', render)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') render()
  })
  document.addEventListener('haggadah:account', syncAccount)

  render()
  if (sync.isXpReady()) syncAccount()
}
