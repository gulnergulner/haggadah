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
const COLUMN = 4 // 쌓인 눈 높이를 기록하는 칸의 폭(px)
const MAX_DEPTH = 18 // 쌓이는 눈의 최대 높이(px)

// 조작 영역 위의 눈사람과, 움직임 줄이기에서 쓰는 쌓인 눈 그림(장식용, 조작을 가로막지 않는다).
const DOCK_SNOW = `
  <svg class="dock-drift" viewBox="0 0 400 14" preserveAspectRatio="none">
    <path d="M0 14V9c18-5 34-6 52-3s30 4 48 1 34-7 56-4 30 6 50 3 36-6 58-3 34 5 54 2 38-6 56-3 18 3 26 5v7Z"/>
  </svg>
  <svg class="dock-snowman" viewBox="0 0 48 56">
    <path class="arm" d="M13 33 4 26m3 2-1-5M35 33l9-7m-3 2 1-5"/>
    <circle class="body" cx="24" cy="39" r="14"/>
    <circle class="body" cx="24" cy="19" r="10"/>
    <path class="scarf" d="M15 26c6 3 12 3 18 0l1 4c-6 3-14 3-20 0Zm13 3 4 9-4 1-3-9Z"/>
    <path class="hat" d="M14 11h20v3H14Zm4-10h12v10H18Z"/>
    <circle class="coal" cx="20" cy="18" r="1.5"/><circle class="coal" cx="28" cy="18" r="1.5"/>
    <path class="nose" d="m24 20 7 2-7 1.6Z"/>
    <path class="smile" d="M20 23.5c2.5 2 5.5 2 8 0"/>
    <circle class="coal" cx="24" cy="36" r="1.3"/><circle class="coal" cx="24" cy="42" r="1.3"/>
  </svg>`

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
  let dockSnow = null

  function shell(still) {
    const el = document.createElement('div')
    el.className = 'snow-layer'
    el.setAttribute('aria-hidden', 'true')
    if (still) {
      // 움직임 줄이기: 애니메이션 대신 작은 눈꽃 하나만 둔다.
      el.classList.add('is-still')
      el.textContent = '❄'
    }
    return el
  }

  // 어드벤트 캘린더 안: 가볍게 CSS로만 내린다.
  function buildFlakes() {
    const el = shell(false)
    for (let n = 0; n < DIALOG_FLAKES; n++) {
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

  // 말씀 화면: 떨어진 눈송이가 바닥(조작 영역 윗선)에 닿은 자리에 실제로 쌓인다.
  function buildFalling() {
    const el = shell(false)
    const canvas = document.createElement('canvas')
    el.append(canvas)
    const ctx = canvas.getContext('2d')
    let width = 0
    let height = 0
    let depth = [] // 칸(COLUMN px)마다 쌓인 눈 높이
    let flakes = []
    let colors = null
    let last = 0
    let frame = 0

    const spawn = (anywhere) => ({
      x: Math.random() * width,
      y: anywhere ? Math.random() * height : -6,
      r: 1.5 + Math.random() * 2,
      speed: 22 + Math.random() * 26,
      drift: (Math.random() - 0.5) * 14,
      phase: Math.random() * 6.28,
      alpha: 0.55 + Math.random() * 0.4,
    })

    function resize() {
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      width = el.clientWidth
      height = el.clientHeight
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(height * ratio)
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      // 화면 폭이 바뀌어도 쌓인 높이는 비율에 맞춰 이어 간다.
      const columns = Math.ceil(width / COLUMN) + 1
      const previous = depth
      depth = Array.from({ length: columns }, (_, i) =>
        previous.length ? previous[Math.min(previous.length - 1, Math.round(i * previous.length / columns))] : 0)
      const count = Math.max(FLAKES, Math.min(70, Math.round(width / 13)))
      flakes = Array.from({ length: count }, (_, i) => flakes[i] || spawn(true))
    }

    function land(flake) {
      const centre = Math.round(flake.x / COLUMN)
      for (let d = -4; d <= 4; d++) {
        const i = centre + d
        if (i < 0 || i >= depth.length) continue
        depth[i] = Math.min(MAX_DEPTH, depth[i] + flake.r * 0.55 * (1 - Math.abs(d) / 5))
      }
    }

    function step(now) {
      if (!canvas.isConnected) return
      requestAnimationFrame(step)
      const dt = Math.min(0.05, (now - last) / 1000 || 0)
      last = now
      if (!width || el.clientWidth !== width || el.clientHeight !== height) resize()
      if (!width || !height) return
      if (frame++ % 90 === 0) {
        const style = getComputedStyle(el)
        colors = ['--snow', '--drift', '--drift-line'].map((name) => style.getPropertyValue(name).trim())
        // 뾰족하게 솟은 곳은 옆으로 흘러내려 완만한 눈 더미가 된다.
        depth = depth.map((value, i) => value * 0.8 + ((depth[i - 1] ?? value) + (depth[i + 1] ?? value)) * 0.1)
        canvas.dataset.depth = Math.max(...depth).toFixed(1)
      }
      ctx.clearRect(0, 0, width, height)
      ctx.fillStyle = colors[0]
      for (let i = 0; i < flakes.length; i++) {
        const flake = flakes[i]
        flake.y += flake.speed * dt
        flake.x += (flake.drift + Math.sin(now / 900 + flake.phase) * 10) * dt
        const ground = height - (depth[Math.max(0, Math.min(depth.length - 1, Math.round(flake.x / COLUMN)))] || 0)
        if (flake.y >= ground) {
          land(flake)
          flakes[i] = spawn(false)
          continue
        }
        if (flake.x < -8 || flake.x > width + 8) flake.x = (flake.x + width + 16) % (width + 16) - 8
        ctx.globalAlpha = flake.alpha
        ctx.beginPath()
        ctx.arc(flake.x, flake.y, flake.r, 0, 6.2832)
        ctx.fill()
      }
      // 쌓인 눈
      ctx.globalAlpha = 1
      ctx.beginPath()
      ctx.moveTo(0, height + 2)
      for (let i = 0; i < depth.length; i++) ctx.lineTo(i * COLUMN, height - depth[i])
      ctx.lineTo(width, height + 2)
      ctx.closePath()
      ctx.fillStyle = colors[1]
      ctx.fill()
      ctx.strokeStyle = colors[2]
      ctx.lineWidth = 1
      ctx.stroke()
    }
    requestAnimationFrame(step)
    return el
  }

  // 이미 내리는 눈은 그대로 둔다(확인할 때마다 눈송이가 새로 시작하지 않게).
  function place(current, host, still, build) {
    if (current && host && current.parentNode === host && current.classList.contains('is-still') === still) return current
    current?.remove()
    if (!host) return null
    const next = still ? shell(true) : build()
    host.prepend(next)
    return next
  }

  function render() {
    const show = enabled && snowing
    const still = reducedMotion.matches
    layer = place(layer, show ? main : null, still, buildFalling)
    // 눈이 내리는 동안 말씀 글자 위에도 눈이 서서히 쌓인다.
    main.classList.toggle('is-snowy', show)
    // 아래 조작 영역 위에 눈사람이 선다(움직임 줄이기에서는 쌓인 눈을 그림으로 대신한다).
    if (show && !dockSnow) {
      dockSnow = document.createElement('div')
      dockSnow.className = 'dock-snow'
      dockSnow.setAttribute('aria-hidden', 'true')
      dockSnow.innerHTML = DOCK_SNOW
      document.querySelector('.dock').prepend(dockSnow)
    } else if (!show && dockSnow) {
      dockSnow.remove()
      dockSnow = null
    }
    // 어드벤트 캘린더가 열려 있으면 그 안에도 내린다(움직임 줄이기에서는 생략).
    const dialog = document.getElementById('advent-dialog')
    dialogLayer = place(dialogLayer, show && !still && dialog?.open ? dialog : null, false, buildFlakes)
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
