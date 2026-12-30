// 로그인 사용자의 신년 말씀카드 보관. 첫 카드는 무료이고, 다시 뽑으면(redraw) XP를 쓰고 카드를 더한다.
import { getSessionUid } from './_lib/auth.js'
import { saveNewYearCard } from './_lib/db.js'
import { NEW_YEAR_CARDS } from '../src/newyear-content.js'

const FIRST_YEAR = 2027

// 기기에만 있던 지난 카드를 나중에 연결해 보관할 수 있도록 지난해들도 받는다.
function validYear(year, now) {
  const korea = new Date(now + 9 * 60 * 60 * 1000)
  const last = korea.getUTCFullYear() + (korea.getUTCMonth() === 11 ? 1 : 0)
  return Number.isInteger(year) && year >= FIRST_YEAR && year <= last
}

export function createNewYearCardHandler({ save = saveNewYearCard, session = getSessionUid, now = Date.now } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store')
    if (req.method !== 'PUT') {
      res.setHeader('Allow', 'PUT')
      return res.status(405).json({ error: 'method not allowed' })
    }
    const uid = session(req)
    if (!uid) return res.status(401).json({ error: '로그인이 필요합니다.' })
    const { year, card, redraw = false } = req.body || {}
    const known = (value) => NEW_YEAR_CARDS.some(({ id }) => id === value)
    if (!validYear(year, now()) || !known(card) || typeof redraw !== 'boolean') {
      return res.status(400).json({ error: '카드 정보가 올바르지 않습니다.' })
    }
    try {
      const saved = await save(uid, year, card, redraw)
      if (!saved) return res.status(404).json({ error: '사용자를 찾을 수 없습니다.' })
      return res.status(200).json(saved) // { cards, pointsSpent }
    } catch (err) {
      console.error('신년 말씀카드 저장 오류:', err)
      return res.status(500).json({ error: '저장에 실패했습니다.' })
    }
  }
}

export default createNewYearCardHandler()
