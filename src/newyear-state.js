// 신년 말씀카드의 기간과 기기 저장. 첫 화면 자리 계산에도 쓰이므로 화면 코드와 분리해 가볍게 둔다.
const KEY = 'haggadah.newyear' // { owner: 연결했던 계정의 익명 id 또는 null, cards: { 연도: 카드 id },
// replaces: { 연도: 다시 뽑기 전 카드 id } — 계정에 아직 반영하지 못한 다시 뽑기 }

/** 12월 31일(송구영신)부터 1월 31일까지 새해의 카드를 뽑는다. */
export function newYearSeason(today) {
  const [year, month, date] = today.split('-').map(Number)
  if (month === 12 && date === 31) return { active: true, year: year + 1 }
  return { active: month === 1, year }
}

export function loadCards() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY))
    if (saved?.cards && typeof saved.cards === 'object') return { owner: saved.owner || null, cards: saved.cards, replaces: saved.replaces || {} }
  } catch { /* 빈 상태로 시작 */ }
  return { owner: null, cards: {}, replaces: {} }
}

export function storeCards(state) {
  try { localStorage.setItem(KEY, JSON.stringify(state)) } catch { /* 이번 접속에만 적용 */ }
}
