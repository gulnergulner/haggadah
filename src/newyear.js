// 신년 말씀카드: 첫 카드는 무료로 뽑고, 뽑기 기간에는 XP를 써서 다시 뽑아 카드를 모은다.
// 로그인하지 않으면 이 기기에만 두고, 카카오로 연결하면 계정에 보관해 다른 기기에서도 본다.
import './styles/newyear.css'
import { createElement, X } from 'lucide'
import { todayKey } from './storage.js'
import { previewOption } from './preview.js'
import { newYearSeason, loadCards, storeCards, drawAfterLogin, linkProgress, REDRAW_COST, GIFT_XP, cardLists } from './newyear-state.js'
import { NEW_YEAR_CARDS } from './newyear-content.js'
import { haggadahXp } from './journey.js'
import * as sync from './sync.js'
import { initHologram } from './hologram.js'

const DECK_SIZE = 5
const LIFT_MS = 600 // 고른 카드가 가운데로 떠오르는 시간
const TURN_MS = 280 // 뒷면이 옆으로 서는 시간. 이어서 앞면이 나머지 반 바퀴를 돈다(newyear.css)

export function initNewYear({ counter, showToast }) {
  const $ = (id) => document.getElementById(id)
  const lang = () => (counter.getPref('lang') === 'ko' ? 'ko' : 'en')
  const t = (ko, en) => (lang() === 'ko' ? ko : en)
  const findCard = (id) => NEW_YEAR_CARDS.find((card) => card.id === id)

  // 미리보기에서 ?newyear-date=2027-01-01 로 날짜를 바꿔 뽑은 카드는 어디에도 저장하지 않는다.
  const simulated = previewOption('newyear-date') || ''
  const trial = /^\d{4}-\d{2}-\d{2}$/.test(simulated)
  const season = () => newYearSeason(trial ? simulated : todayKey())

  let state = trial ? { owner: null, cards: {} } : loadCards()
  let stored = {} // 계정에 보관된 것이 확인된 카드
  let drawing = false
  let redrawing = false // 다시 뽑으려고 카드를 펼쳐 둔 상태.
  let listing = false // 보유한 카드를 모아 보는 화면
  let saving = false
  let shown = null // 크게 보고 있는 카드 { year, id }
  let deck = []
  let notice = ''
  let waiting = null // 로그인 상태를 확인하는 동안 누른 버튼. 확인되면 이어서 연다.

  const persist = () => { if (!trial) storeCards(state) }
  const ready = () => trial || sync.isXpReady()
  const owned = (year) => (state.cards[year] || []).filter(findCard)
  const yearsWithCard = () => Object.keys(state.cards).map(Number).filter((year) => owned(year).length).sort((a, b) => b - a)
  /** 보유한 카드 전체. 최근에 뽑은 카드부터 */
  const collection = () => yearsWithCard().flatMap((year) => [...owned(year)].reverse().map((id) => ({ year, id })))
  const points = () => Math.max(0, haggadahXp(counter.stats()) + sync.getHarupingXp()
    + (Object.keys(stored).length ? GIFT_XP : 0) - sync.getPointsSpent())
  const isStored = (year) => !!stored[year]

  // ---------- 진입: 말씀 화면 아래 안내 줄(뽑기 전, 또는 카카오를 연계하지 않은 동안) + 나의 말씀 여정 ----------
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
    button.addEventListener('click', () => enter(button))
  }

  function renderEntries() {
    const { active, year } = season()
    const canDraw = active && !owned(year).length
    for (const button of [banner, entry]) button.toggleAttribute('aria-busy', false)
    if (waiting) waiting.setAttribute('aria-busy', 'true')
    // 연계하지 않은 사람에게는 이미 뽑았어도 계속 보여 준다. 로그인 확인 전에는 지난 접속의 계정으로 짐작한다.
    const unlinked = !trial && (ready() ? !sync.isLoggedIn() : !state.owner)
    banner.hidden = !canDraw && !(active && unlinked)
    document.body.classList.remove('newyear-reserved')
    entry.hidden = !canDraw && !yearsWithCard().length
    banner.firstChild.textContent = waiting ? t('카카오톡 연계를 확인하고 있어요…', 'Checking your KakaoTalk connection…') : t(`✦ ${year}년 말씀카드를 뽑아 보세요`, `✦ Draw your verse for ${year}`)
    entry.firstChild.textContent = canDraw
      ? t(`✦ ${year}년 말씀카드 뽑기`, `✦ Draw your verse for ${year}`)
      : t(`✦ 나의 말씀카드 보기 · ${collection().length}장`, `✦ My verse cards · ${collection().length}`)
  }

  // ---------- 카드 창 ----------
  const dialog = document.createElement('dialog')
  dialog.id = 'newyear-dialog'
  dialog.className = 'calendar-dialog newyear-dialog'
  dialog.setAttribute('aria-labelledby', 'newyear-title')
  dialog.innerHTML = `
    <div class="calendar-topline"><span id="newyear-eyebrow" class="calendar-eyebrow"></span><button id="newyear-close" class="calendar-icon" type="button"></button></div>
    <h2 id="newyear-title"></h2>
    <div id="newyear-deck" class="newyear-deck" role="group"></div>
    <article id="newyear-card" class="newyear-card" tabindex="-1" hidden>
      <span class="holo-foil" aria-hidden="true"></span>
      <span class="holo-sparkle" aria-hidden="true"></span>
      <span class="holo-glare" aria-hidden="true"></span>
      <span id="newyear-card-year" class="newyear-card-year"></span>
      <p id="newyear-card-text"></p>
      <strong id="newyear-card-ref"></strong>
    </article>
    <div id="newyear-list" class="newyear-list" tabindex="-1" role="group" hidden></div>
    <p id="newyear-status" class="newyear-status" role="status"></p>
    <button id="btn-newyear-login" class="btn done-sync-btn" type="button" hidden></button>
    <button id="btn-newyear-retry" class="btn done-btn" type="button" hidden></button>
    <button id="btn-newyear-redraw" class="btn newyear-redraw" type="button" hidden></button>
    <button id="btn-newyear-list" class="btn newyear-redraw" type="button" hidden></button>
    <a id="newyear-haruping" class="newyear-haruping" href="https://haruping.godagent.net/" hidden></a>
    <p id="newyear-copyright" class="newyear-copyright" lang="en" hidden>Scripture: Holy Bible, New International Version®, NIV®. Copyright © 1973, 1978, 1984 by Biblica, Inc.® All rights reserved.</p>`
  document.body.append(dialog)
  $('newyear-close').append(createElement(X, { width: 18, height: 18, 'aria-hidden': 'true' }))

  const hologram = initHologram($('newyear-card'))

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')

  /** 앞면이 뒷면이 있던 자리에서 이어서 돌아 나오도록 시작 위치와 크기를 맞춘다. */
  function flipFrom(rect) {
    const card = $('newyear-card')
    if (!rect || card.hidden || !dialog.open) return
    // 도는 중에는 카드의 화면 좌표가 달라지므로 창 안의 배치 값으로 계산한다.
    const center = dialog.getBoundingClientRect().top + dialog.clientTop + card.offsetTop - dialog.scrollTop + card.offsetHeight / 2
    card.style.setProperty('--flip-y', `${(rect.top + rect.height / 2 - center).toFixed(1)}px`)
    card.style.setProperty('--flip-scale', (rect.height / card.offsetHeight).toFixed(3))
  }
  function clearFlip() {
    for (const name of ['--flip-y', '--flip-scale']) $('newyear-card').style.removeProperty(name)
  }

  function shuffleDeck() {
    $('newyear-deck').classList.remove('is-drawing')
    // 다시 뽑을 때 이미 가진 카드가 또 나오지 않게 뺀다.
    const pool = NEW_YEAR_CARDS.map((card) => card.id).filter((id) => !owned(season().year).includes(id))
    const size = Math.min(DECK_SIZE, pool.length)
    for (let i = 0; i < size; i++) {
      const j = i + Math.floor(Math.random() * (pool.length - i))
      ;[pool[i], pool[j]] = [pool[j], pool[i]]
    }
    deck = pool.slice(0, size)
    $('newyear-deck').replaceChildren(...deck.map((id, i) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'newyear-back'
      button.style.setProperty('--slot', i - (size - 1) / 2)
      const mark = document.createElement('span')
      mark.setAttribute('aria-hidden', 'true')
      mark.textContent = '✦'
      button.append(mark)
      button.addEventListener('click', () => draw(id, button))
      return button
    }))
  }

  function xpText() {
    const short = REDRAW_COST - points()
    return short > 0
      ? t(`다시 뽑으려면 ${short.toLocaleString()} XP가 더 필요해요.`, `You need ${short.toLocaleString()} more XP to draw again.`)
      : t(`사용할 수 있는 XP ${points().toLocaleString()}`, `XP available: ${points().toLocaleString()}`)
  }

  function statusText(card) {
    if (notice) return notice
    if (listing) {
      const { active, year } = season()
      const more = active && isStored(year) && owned(year).length < NEW_YEAR_CARDS.length
      return t('카드를 누르면 크게 볼 수 있어요.', 'Tap a card to see it in full.') + (more ? `\n${xpText()}` : '')
    }
    if (!card) {
      if (!ready()) return t('보관된 카드가 있는지 확인하고 있어요.', 'Checking for a saved card.')
      return drawing
        ? t('카드를 펼치고 있어요.', 'Turning your card over.')
        : redrawing
          ? t(`새 카드를 고르면 ${REDRAW_COST} XP를 사용해요. 지금 카드도 그대로 간직돼요.${trial ? '' : `\n사용할 수 있는 XP ${points().toLocaleString()}`}`,
            `Choosing a card uses ${REDRAW_COST} XP. You keep the cards you have.${trial ? '' : `\nXP available: ${points().toLocaleString()}`}`)
          : t('기도하는 마음으로 한 장을 골라 주세요.', 'Pause to pray, then choose one card.')
    }
    if (trial) return t('미리보기에서 뽑은 카드는 저장되지 않아요.', 'Cards drawn in preview are not saved.')
    if (!sync.isLoggedIn()) {
      return t(`지금은 이 기기에서만 볼 수 있어요. 카카오로 연결하면 카드가 보관되고, 한 번 다시 뽑을 수 있는 ${GIFT_XP} XP를 선물로 드려요.`,
        `This card is only on this device. Connect Kakao to keep it and get a gift of ${GIFT_XP} XP, enough to draw once more.`)
    }
    if (isStored(shown.year)) {
      const kept = t('☁️ 카카오 계정에 보관했어요.', '☁️ Saved to your Kakao account.')
      const { active, year } = season()
      if (!active || shown.year !== year) return kept
      if (owned(year).length >= NEW_YEAR_CARDS.length) return `${kept}\n${t('올해의 말씀카드를 모두 모았어요.', 'You have collected every card this year.')}`
      // 선물은 첫 카드에서, 아직 쓰지 않았을 때만 알린다.
      const gift = Object.values(stored).flat().length === 1 && !sync.getPointsSpent()
        ? t(`첫 뽑기 선물로 ${GIFT_XP} XP를 드렸어요. 한 번 다시 뽑을 수 있어요.\n`, `Here is a gift of ${GIFT_XP} XP for your first draw, enough to draw once more.\n`)
        : ''
      return `${kept}\n${gift}${xpText()}`
    }
    if (saving) return t('카드를 보관하고 있어요.', 'Saving your card.')
    return t('아직 계정에 보관하지 못했어요. 카드는 이 기기에 남아 있어요.', 'Not saved to your account yet. The card is still on this device.')
  }

  function render() {
    renderEntries()
    if (!dialog.open) return
    const { active, year } = season()
    const all = collection()
    if (!active) redrawing = false
    if (!all.length || drawing) listing = false
    // 보던 카드가 없으면: 뽑을 수 있으면 뽑기, 아니면 가장 최근 카드
    if (shown && !owned(shown.year).includes(shown.id)) shown = null
    if (!shown && !(active && !owned(year).length)) shown = all[0] ?? null
    const card = drawing || redrawing || listing || !shown ? null : findCard(shown.id)
    const deckOpen = !card && !listing
    const guest = !trial && !sync.isLoggedIn()

    $('newyear-eyebrow').textContent = t('신년 말씀카드', 'New Year verse card')
    $('newyear-close').setAttribute('aria-label', t('말씀카드 닫기', 'Close verse card'))
    $('newyear-title').textContent = listing
      ? t(`나의 말씀카드 ${all.length}장`, `My verse cards (${all.length})`)
      : card
        ? t(`${shown.year}년, 나에게 주신 말씀`, `My verse for ${shown.year}`)
        : redrawing
          ? t(`${year}년 말씀카드 다시 뽑기`, `Draw again for ${year}`)
          : t(`${year}년 말씀카드 뽑기`, `Draw your verse for ${year}`)

    renderList(all)
    $('newyear-deck').hidden = !deckOpen
    $('newyear-deck').setAttribute('aria-label', t('카드 고르기', 'Choose a card'))
    ;[...$('newyear-deck').children].forEach((button, i) => {
      button.disabled = drawing || saving || !ready()
      button.setAttribute('aria-label', t(`${i + 1}번째 카드 뽑기`, `Draw card ${i + 1}`))
    })
    $('newyear-card').hidden = !card
    if (card) {
      $('newyear-card-year').textContent = shown.year
      $('newyear-card-text').textContent = card[lang()]
      $('newyear-card-ref').textContent = card.ref[lang()]
    }
    $('newyear-status').textContent = statusText(card)
    $('btn-newyear-login').hidden = !guest || drawing || redrawing || !ready()
    $('btn-newyear-login').textContent = card || listing
      ? t('💬 카카오로 카드 보관하기', '💬 Keep it with Kakao')
      : t('💬 카카오톡 연계하고 뽑기', '💬 Connect KakaoTalk and draw')
    $('btn-newyear-retry').hidden = !card || trial || guest || saving || isStored(shown.year)
    $('btn-newyear-retry').textContent = t('다시 보관하기', 'Try saving again')
    // XP는 계정에 쌓이므로 카카오를 연계하고 카드가 보관된 뒤에 다시 뽑을 수 있다.
    $('btn-newyear-redraw').hidden = !redrawing && !((listing || (card && shown.year === year)) && active && owned(year).length
      && owned(year).length < NEW_YEAR_CARDS.length && (trial || (!guest && isStored(year))))
    $('btn-newyear-redraw').disabled = saving || !ready() || (!redrawing && !trial && points() < REDRAW_COST)
    $('btn-newyear-redraw').textContent = redrawing ? t('뽑지 않고 돌아가기', 'Go back without drawing') : t(`다시 뽑기 · ${REDRAW_COST} XP`, `Draw again · ${REDRAW_COST} XP`)
    $('btn-newyear-list').hidden = listing || drawing || redrawing || !all.length || (card && all.length < 2)
    $('btn-newyear-list').textContent = t(`보유한 카드 ${all.length}장 보기`, `See my ${all.length} cards`)
    $('newyear-copyright').hidden = lang() !== 'en' || (!card && !listing)
    $('newyear-haruping').hidden = redrawing || $('btn-newyear-redraw').hidden
    $('newyear-haruping').textContent = t('하루핑에서 말씀을 필사하면 XP를 더 쌓을 수 있어요 ›', 'Earn more XP by typing Bible verses in Haruping ›')
  }

  function renderList(all) {
    const list = $('newyear-list')
    list.hidden = !listing
    list.setAttribute('aria-label', t('보유한 카드', 'My cards'))
    if (!listing) return list.replaceChildren()
    list.replaceChildren(...yearsWithCard().flatMap((year) => {
      const heading = document.createElement('h3')
      heading.textContent = t(`${year}년 · ${owned(year).length}장`, `${year} · ${owned(year).length}`)
      const grid = document.createElement('div')
      grid.className = 'newyear-grid'
      grid.append(...all.filter((item) => item.year === year).map(({ id }) => {
        const card = findCard(id)
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'newyear-mini'
        const text = document.createElement('span')
        text.textContent = card[lang()]
        const ref = document.createElement('b')
        ref.textContent = card.ref[lang()]
        button.append(text, ref)
        button.addEventListener('click', () => showCard(year, id))
        return button
      }))
      return [heading, grid]
    }))
  }

  /** 아직 계정에 없는 카드를 보관한다. 계정에 먼저 보관된 카드가 있으면 그 카드로 맞춘다. */
  async function upload() {
    if (trial || saving || !sync.isLoggedIn()) return false
    const account = sync.getAccountId()
    saving = true
    let uploaded = false
    try {
      for (const year of yearsWithCard().filter((value) => !isStored(value))) {
        const mine = state.cards[year][0]
        const cards = cardLists(await sync.saveNewYearCard(year, mine))
        if (sync.getAccountId() !== account) return false // 보관하는 사이 연결이 바뀌었다.
        if (!cards[year]?.includes(mine)) {
          notice = t('이미 보관해 둔 카드가 있어 그 카드를 보여 드려요.', 'You already have a saved card, so here it is.')
        }
        stored = cards
        state.cards = { ...cards, ...state.cards, [year]: cards[year] }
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

  /** XP를 쓰고 카드를 더한다. 서버가 확인해 준 뒤에만 더해지며, 더해졌으면 true. */
  async function buy(year, id) {
    const account = sync.getAccountId()
    saving = true
    try {
      await sync.flushPush() // 방금 읊조린 횟수까지 XP로 쓸 수 있게 먼저 저장한다.
      const cards = cardLists(await sync.saveNewYearCard(year, id, true))
      if (sync.getAccountId() !== account) return false
      stored = cards
      state.cards = { ...state.cards, ...cards }
      persist()
      if (owned(year).includes(id)) return true
      notice = t('XP가 부족해 다시 뽑지 못했어요.', 'You don’t have enough XP to draw again.')
    } catch (err) {
      console.error('다시 뽑기 실패:', err)
      notice = t('연결이 원활하지 않아 다시 뽑지 못했어요. 잠시 후 다시 시도해 주세요.', 'Couldn’t draw again because of a connection problem. Please try again shortly.')
    } finally {
      saving = false
    }
    return false
  }

  // 하루핑에서 XP를 쌓고 돌아왔을 때 모자라던 XP를 다시 확인한다.
  async function refreshXp() {
    const { active, year } = season()
    if (trial || !active || !owned(year).length || !sync.isLoggedIn() || points() >= REDRAW_COST) return
    if (await sync.refreshXp()) render()
  }

  async function draw(id, button) {
    const { active, year } = season()
    if (drawing || saving || !ready() || !active || (owned(year).length && !redrawing)) return
    const paid = redrawing && !trial
    drawing = true
    redrawing = false
    notice = ''
    button.classList.add('is-picked')
    $('newyear-deck').classList.add('is-drawing')
    if (!paid) {
      state.cards = { ...state.cards, [year]: [...owned(year), id] }
      persist()
    }
    navigator.vibrate?.(10)
    render()
    const animate = !reducedMotion.matches
    const [changed] = await Promise.all([paid ? buy(year, id) : upload().then(() => true), wait(animate ? LIFT_MS : 0)])
    let from = null
    if (changed && animate && dialog.open) {
      button.classList.add('is-turning')
      await wait(TURN_MS)
      from = button.getBoundingClientRect()
    }
    drawing = false
    if (changed) shown = owned(year).includes(id) ? { year, id } : null
    render()
    flipFrom(from)
    if (dialog.open) $('newyear-card').focus()
  }

  // 접속 후 로그인 상태가 정해지거나 바뀔 때: 계정의 카드를 받고, 기기에만 있던 카드는 계정에 보관한다.
  async function syncAccount() {
    if (trial) return
    notice = ''
    stored = cardLists(sync.getNewYearCards())
    if (sync.isLoggedIn()) {
      const account = sync.getAccountId()
      // 다른 계정으로 뽑아 둔 카드는 이 계정에 섞지 않는다.
      if (state.owner && state.owner !== account) state = { owner: null, cards: {} }
      const replaced = Object.keys(stored).some((year) => owned(year).some((id) => !stored[year].includes(id)))
      if (replaced) showToast(t('✦ 먼저 보관해 둔 말씀카드로 보여 드려요', '✦ Showing the verse card you saved earlier'), 3000)
      state = { ...state, owner: account, cards: { ...state.cards, ...stored } }
      persist()
      const saved = upload()
      render()
      if (await saved) showToast(t('✦ 말씀카드를 카카오 계정에 보관했어요', '✦ Verse card saved to your Kakao account'), 3000)
    }
    render()
  }

  // 아직 뽑지 않은 사람은 카카오톡부터 연계하고, 돌아오면 뽑기 창을 이어서 연다.
  function connect(resumeAfter = !owned(season().year).length) {
    if (dialog.open) dialog.close() // 진행 표시가 창에 가려지지 않게 닫는다.
    if (resumeAfter) drawAfterLogin.start()
    sync.login(resumeAfter ? linkProgress('leaving', lang()) : undefined)
  }
  function enter(button) {
    const { active, year } = season()
    if (trial || !active || (owned(year).length && button !== banner)) return open(button)
    if (!ready()) {
      waiting = button
      return renderEntries()
    }
    if (sync.isLoggedIn() || !navigator.onLine) return open(button)
    connect(true)
  }
  /** 로그인 상태가 정해졌을 때: 누르고 기다리던 요청이나 연계하러 떠났던 뽑기를 이어 간다. */
  function resume() {
    const button = waiting
    waiting = null
    if (drawAfterLogin.take()) return resumeDraw()
    if (button) {
      renderEntries()
      enter(button)
    }
  }
  function resumeDraw() {
    if (trial || dialog.open || (!season().active && !yearsWithCard().length)) return
    open(banner)
    if (sync.isLoggedIn() || owned(season().year).length) return
    // 연계를 취소했거나 실패해도 뽑을 수는 있게 한다.
    notice = t('카카오톡 연계가 끝나지 않았어요. 연계 없이 뽑은 카드는 이 기기에만 남아요.',
      'KakaoTalk isn’t connected yet. A card drawn without it stays only on this device.')
    render()
  }

  let opener = entry
  function open(from) {
    opener = from
    shown = null
    notice = ''
    redrawing = false
    // 여정에서 열면 모은 카드부터 보여 준다(한 장뿐이면 바로 크게).
    listing = from === entry && collection().length > 1 && !(season().active && !owned(season().year).length)
    if (!drawing) shuffleDeck()
    dialog.showModal()
    hologram.start()
    render()
    dialog.scrollTop = 0
  }

  function showCard(year, id) {
    shown = { year, id }
    listing = false
    redrawing = false
    notice = ''
    clearFlip()
    render()
    dialog.scrollTop = 0
    $('newyear-card').focus()
  }
  $('btn-newyear-list').addEventListener('click', () => {
    listing = true
    redrawing = false
    notice = ''
    render()
    dialog.scrollTop = 0
    $('newyear-list').focus()
  })
  $('btn-newyear-login').addEventListener('click', () => {
    connect()
  })
  $('btn-newyear-retry').addEventListener('click', async () => {
    const saved = upload()
    render()
    await saved
    render()
    if (dialog.open && !$('newyear-card').hidden) $('newyear-card').focus()
  })
  $('btn-newyear-redraw').addEventListener('click', () => {
    redrawing = !redrawing
    notice = ''
    listing = false
    clearFlip()
    if (redrawing) shuffleDeck()
    render()
    dialog.scrollTop = 0
    ;(redrawing ? $('newyear-deck').firstChild : $('newyear-card')).focus()
  })
  $('newyear-close').addEventListener('click', () => dialog.close())
  dialog.addEventListener('close', hologram.stop)
  dialog.addEventListener('close', clearFlip)
  dialog.addEventListener('close', () => (opener.hidden ? $('btn-stats') : opener).focus())
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return
    const rect = dialog.getBoundingClientRect()
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close()
  })
  $('btn-lang').addEventListener('click', render)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    render()
    refreshXp()
  })
  const onAccount = () => {
    syncAccount() // 계정의 카드는 기다리지 않고 바로 반영된다.
    resume()
  }
  document.addEventListener('haggadah:account', onAccount)
  // 카카오 화면에서 '뒤로'로 돌아와 화면이 그대로 살아난 경우
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return
    if (drawAfterLogin.take()) resumeDraw()
    refreshXp()
  })

  render()
  if (sync.isXpReady()) onAccount()
}
