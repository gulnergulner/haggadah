// 홀로그램 카드: 손가락·마우스 위치나 휴대폰 기울기에 따라 카드가 기울고 빛이 움직인다.
// 조작하지 않을 때는 CSS 애니메이션으로 빛이 천천히 흐른다(newyear.css).
const MAX_TILT = 11 // 도
const SENSOR_RANGE = 22 // 이만큼 기울이면 빛이 카드 끝에 닿는다(도)

export function initHologram(card) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let origin = null
  let touching = false

  // x, y: 카드 안의 빛 위치(0~1)
  function shine(x, y) {
    card.classList.add('is-lit')
    card.style.setProperty('--holo-x', `${(x * 100).toFixed(1)}%`)
    card.style.setProperty('--holo-y', `${(y * 100).toFixed(1)}%`)
    card.style.setProperty('--tilt-x', `${((0.5 - y) * 2 * MAX_TILT).toFixed(2)}deg`)
    card.style.setProperty('--tilt-y', `${((x - 0.5) * 2 * MAX_TILT).toFixed(2)}deg`)
  }
  function rest() {
    touching = false
    origin = null
    card.classList.remove('is-lit')
    for (const name of ['--holo-x', '--holo-y', '--tilt-x', '--tilt-y']) card.style.removeProperty(name)
  }
  const clamp = (value) => Math.max(0, Math.min(1, value))

  function onPointer(event) {
    if (reduced.matches) return
    touching = true
    const rect = card.getBoundingClientRect()
    shine(clamp((event.clientX - rect.left) / rect.width), clamp((event.clientY - rect.top) / rect.height))
  }
  card.addEventListener('pointerdown', onPointer)
  card.addEventListener('pointermove', onPointer)
  for (const type of ['pointerleave', 'pointercancel']) card.addEventListener(type, rest)
  card.addEventListener('pointerup', (event) => { if (event.pointerType !== 'mouse') rest() })

  // 기울기 센서: 권한 창 없이 값을 주는 기기에서만 쓴다(iPhone은 권한이 필요해 터치와 자동 반짝임으로 동작).
  function onTilt({ beta, gamma }) {
    if (reduced.matches || touching || card.hidden || beta === null || gamma === null) return
    origin ||= { beta, gamma }
    // 들고 있는 자세가 바뀌면 기준도 천천히 따라간다.
    origin.beta += (beta - origin.beta) * 0.01
    origin.gamma += (gamma - origin.gamma) * 0.01
    const x = (gamma - origin.gamma) / SENSOR_RANGE
    const y = (beta - origin.beta) / SENSOR_RANGE
    if (!card.classList.contains('is-lit') && Math.hypot(x, y) < 0.12) return // 손떨림에는 자동 반짝임 유지
    shine(clamp(0.5 + x / 2), clamp(0.5 + y / 2))
  }

  return {
    start() { window.addEventListener('deviceorientation', onTilt) },
    stop() { window.removeEventListener('deviceorientation', onTilt); rest() },
  }
}
