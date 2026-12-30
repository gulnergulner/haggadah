// 신년 말씀카드의 기간과 기기 저장. 첫 화면 자리 계산에도 쓰이므로 화면 코드와 분리해 가볍게 둔다.
const KEY = 'haggadah.newyear' // { owner: 연결했던 계정의 익명 id 또는 null, cards: { 연도: [카드 id, …뽑은 순서] } }

/** 다시 뽑을 때 쓰는 XP. 사용할 수 있는 XP = 쌓은 XP(하가다 + 하루핑) + 첫 뽑기 선물 − 지금까지 쓴 XP */
export const REDRAW_COST = 100
/**
 * 첫 뽑기 선물: 한 번 다시 뽑을 수 있는 XP. 계정에 보관한 카드가 있으면 받은 것으로 계산하므로
 * 따로 저장하지 않고, 계정마다 한 번뿐이다. 레벨과 랭킹에는 들어가지 않는다.
 */
export const GIFT_XP = REDRAW_COST

/** 12월 31일(송구영신)부터 1월 31일까지 새해의 카드를 뽑는다. */
export function newYearSeason(today) {
  const [year, month, date] = today.split('-').map(Number)
  if (month === 12 && date === 31) return { active: true, year: year + 1 }
  return { active: month === 1, year }
}

/** 연도별 카드 목록으로 맞춘다. 한 해에 한 장만 두던 형식({ 2027: 'psa-23-1' })도 읽는다. */
export function cardLists(cards) {
  return Object.fromEntries(Object.entries(cards || {})
    .map(([year, ids]) => [year, [].concat(ids).filter((id) => typeof id === 'string')])
    .filter(([, ids]) => ids.length))
}

export function loadCards() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY))
    if (saved?.cards && typeof saved.cards === 'object') return { owner: saved.owner || null, cards: cardLists(saved.cards) }
  } catch { /* 빈 상태로 시작 */ }
  return { owner: null, cards: {} }
}

export function storeCards(state) {
  try { localStorage.setItem(KEY, JSON.stringify(state)) } catch { /* 이번 접속에만 적용 */ }
}

// 카드를 뽑으려고 카카오 연계를 시작했다는 표시. 돌아왔을 때 뽑기 창을 이어서 연다.
const INTENT_KEY = 'haggadah.newyear.draw'
const INTENT_MS = 10 * 60 * 1000 // 연계를 그만두고 한참 뒤에 접속했을 때 창이 갑자기 열리지 않게 한다.
export const drawAfterLogin = {
  start() { try { localStorage.setItem(INTENT_KEY, String(Date.now())) } catch { /* 돌아와서 직접 연다 */ } },
  pending() {
    try {
      const age = Date.now() - Number(localStorage.getItem(INTENT_KEY) ?? NaN)
      return localStorage.getItem(INTENT_KEY) !== null && age >= 0 && age < INTENT_MS
    } catch { return false }
  },
  /** 표시가 있었는지 돌려주고 지운다. */
  take() {
    const pending = drawAfterLogin.pending()
    try { localStorage.removeItem(INTENT_KEY) } catch { /* 무시 */ }
    return pending
  },
}

/** 카드를 뽑기 위한 카카오톡 연계의 진행 문구 */
export function linkProgress(step, lang) {
  const ko = lang === 'ko'
  return {
    message: step === 'returning'
      ? (ko ? '카카오톡 연계 확인 중…' : 'Confirming your KakaoTalk connection…')
      : (ko ? '카카오톡 연계 진행 중…' : 'Connecting KakaoTalk…'),
    hint: ko ? '몇 초 걸릴 수 있어요. 끝나면 말씀카드 뽑기가 바로 열려요.' : 'This can take a few seconds. Your verse cards open right after.',
  }
}
