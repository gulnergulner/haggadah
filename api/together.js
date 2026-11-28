// 함께 읊조리기: 날짜별 참여 인원과 100회 완주 인원(개인을 식별할 수 없는 합계만 제공).
import { getTogether } from './_lib/db.js'

const DAY = /^\d{4}-\d{2}-\d{2}$/
const MAX_SPAN_DAYS = 31

function validRange(from, to) {
  if (!DAY.test(from || '') || !DAY.test(to || '')) return false
  const start = Date.parse(`${from}T00:00:00Z`)
  const end = Date.parse(`${to}T00:00:00Z`)
  if (Number.isNaN(start) || Number.isNaN(end)) return false
  const span = (end - start) / 86400000
  return span >= 0 && span < MAX_SPAN_DAYS
}

export function createTogetherHandler({ read = getTogether } = {}) {
  return async function handler(req, res) {
    if (req.method !== 'GET') {
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('Allow', 'GET')
      return res.status(405).json({ error: 'method not allowed' })
    }
    const params = new URL(req.url, 'http://localhost').searchParams
    const from = params.get('from')
    const to = params.get('to')
    if (!validRange(from, to)) {
      res.setHeader('Cache-Control', 'no-store')
      return res.status(400).json({ error: 'from, to는 YYYY-MM-DD 형식의 31일 이내 기간이어야 합니다.' })
    }
    try {
      const data = await read(from, to)
      // 모든 사용자에게 같은 응답이므로 CDN에서 1분간 공유해 DB 조회를 줄인다.
      res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300')
      return res.status(200).json({ from, to, ...data })
    } catch (err) {
      console.error('함께 읊조리기 조회 오류:', err)
      res.setHeader('Cache-Control', 'no-store')
      return res.status(503).json({ error: '함께한 기록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.' })
    }
  }
}

export default createTogetherHandler()
