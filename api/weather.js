// 교회 지역(경기도 군포시 산본)의 현재 날씨가 눈인지 알려 준다.
// 사용자 위치는 받지 않으며, 모든 사용자에게 같은 응답을 CDN에서 30분간 공유한다.
const LATITUDE = 37.358
const LONGITUDE = 126.933
// WMO 날씨 코드: 눈(71·73·75), 싸락눈(77), 소낙눈(85·86)
const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86])
const SOURCE = `https://api.open-meteo.com/v1/forecast?latitude=${LATITUDE}&longitude=${LONGITUDE}&current=weather_code&timezone=Asia%2FSeoul`

async function readCurrentCode() {
  const res = await fetch(SOURCE, { signal: AbortSignal.timeout(5000) })
  if (!res.ok) throw new Error(`weather source ${res.status}`)
  const code = (await res.json())?.current?.weather_code
  if (typeof code !== 'number') throw new Error('weather source returned no code')
  return code
}

export function createWeatherHandler({ read = readCurrentCode } = {}) {
  return async function handler(req, res) {
    if (req.method !== 'GET') {
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('Allow', 'GET')
      return res.status(405).json({ error: 'method not allowed' })
    }
    try {
      const code = await read()
      res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=600')
      return res.status(200).json({ snowing: SNOW_CODES.has(code) })
    } catch (err) {
      console.error('날씨 조회 오류:', err)
      res.setHeader('Cache-Control', 'no-store')
      return res.status(503).json({ error: 'weather unavailable' })
    }
  }
}

export default createWeatherHandler()
