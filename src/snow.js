// 교회 지역(군포 산본)에 지금 눈이 오면 말씀 뒤 여백에 눈송이를 내린다.
// 말씀을 먼저 표시한 뒤 날씨를 확인하고, 확인에 실패하면 아무것도 하지 않는다.
import './styles/snow.css'
import { previewOption } from './preview.js'
import { supabase } from './supabase.js'

const SETTING_KEY = 'haggadah.snow'
const WEATHER_RECHECK_MS = 30 * 60 * 1000
const ADMIN_RECHECK_MS = 2 * 60 * 1000
const FLAKES = 28
const DIALOG_FLAKES = 14

export function initSnow({ counter }) {
  const main = document.querySelector('.verse-main')
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  let enabled = true
  try { enabled = localStorage.getItem(SETTING_KEY) !== 'off' } catch { /* 기본값 사용 */ }
  let snowing = false
  let weatherSnowing = false
  let weatherCheckedAt = 0
  let layer = null
  let dialogLayer = null

  function build(still, count) {
    const el = document.createElement('div')
    el.className = 'snow-layer'
    el.setAttribute('aria-hidden', 'true')
    if (still) {
      // 움직임 줄이기: 애니메이션 대신 작은 눈꽃 하나만 둔다.
      el.classList.add('is-still')
      el.textContent = '❄'
      return el
    }
    for (let n = 0; n < count; n++) {
      const flake = document.createElement('i')
      const size = 3 + Math.random() * 4
      flake.style.cssText = `left:${Math.random() * 100}%;width:${size}px;height:${size}px;`
        + `opacity:${0.55 + Math.random() * 0.4};`
        + `animation-duration:${10 + Math.random() * 10}s;animation-delay:${-Math.random() * 20}s;`
        + `--sway:${(Math.random() - 0.5) * 60}px`
      el.append(flake)
    }
    return el
  }

  // 이미 내리는 눈은 그대로 둔다(확인할 때마다 눈송이가 새로 시작하지 않게).
  function place(current, host, still, count) {
    if (current && host && current.parentNode === host && current.classList.contains('is-still') === still) return current
    current?.remove()
    if (!host) return null
    const next = build(still, count)
    host.prepend(next)
    return next
  }

  function render() {
    const show = enabled && snowing
    const still = reducedMotion.matches
    layer = place(layer, show ? main : null, still, FLAKES)
    // 어드벤트 캘린더가 열려 있으면 그 안에도 내린다(움직임 줄이기에서는 생략).
    const dialog = document.getElementById('advent-dialog')
    dialogLayer = place(dialogLayer, show && !still && dialog?.open ? dialog : null, false, DIALOG_FLAKES)
  }

  // 관리자 화면의 '눈 내리기' 설정: 'on'(지금 내리기) · 'off'(끄기) · 'auto'(날씨에 맞추기).
  // 읽지 못하면 날씨에 맡긴다.
  async function adminMode() {
    try {
      const { data } = await supabase.from('settings').select('value').eq('key', 'snow').limit(1)
        .abortSignal(AbortSignal.timeout(5000))
      const mode = data?.[0]?.value?.mode
      return mode === 'on' || mode === 'off' ? mode : 'auto'
    } catch {
      return 'auto'
    }
  }

  async function weather() {
    if (Date.now() - weatherCheckedAt < WEATHER_RECHECK_MS) return weatherSnowing
    weatherCheckedAt = Date.now()
    try {
      const res = await fetch('/api/weather', { signal: AbortSignal.timeout(8000) })
      weatherSnowing = res.ok && (await res.json()).snowing === true
    } catch {
      weatherSnowing = false
    }
    return weatherSnowing
  }

  let checking = false
  async function check() {
    // 미리보기 전용: ?snow=on / ?snow=off 로 설정·날씨와 무관하게 확인할 수 있다.
    const forced = previewOption('snow')
    if (forced === 'on' || forced === 'off') {
      snowing = forced === 'on'
      render()
      return
    }
    if (!enabled || checking) return
    checking = true
    try {
      const mode = await adminMode()
      snowing = mode === 'auto' ? await weather() : mode === 'on'
    } finally {
      checking = false
    }
    render()
  }

  // ---------- 나의 말씀 여정의 설정 ----------
  const setting = document.createElement('label')
  setting.className = 'theme-setting snow-setting'
  const text = document.createElement('span')
  const toggle = document.createElement('input')
  toggle.type = 'checkbox'
  toggle.id = 'snow-toggle'
  toggle.checked = enabled
  setting.append(text, toggle)
  document.querySelector('.theme-setting').after(setting)
  const renderLabel = () => {
    text.textContent = counter.getPref('lang') === 'ko'
      ? '교회 지역에 눈이 오면 눈 내리기' : 'Show snow when it snows at church'
  }
  renderLabel()
  for (const id of ['btn-stats', 'title-badge']) document.getElementById(id).addEventListener('click', renderLabel)
  toggle.addEventListener('change', () => {
    enabled = toggle.checked
    try { localStorage.setItem(SETTING_KEY, enabled ? 'on' : 'off') } catch { /* 현재 화면에는 적용 */ }
    if (enabled) check()
    render()
  })

  reducedMotion.addEventListener('change', render)
  document.addEventListener('haggadah:advent-open', render)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check()
  })
  // 관리자가 설정을 바꾸면 열려 있는 화면에도 2분 안에 반영한다.
  setInterval(() => {
    if (document.visibilityState === 'visible') check()
  }, ADMIN_RECHECK_MS)
  const idle = window.requestIdleCallback || ((run) => setTimeout(run, 1200))
  idle(check)
}
