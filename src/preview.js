// 공개 전 기능 미리보기와 관리자 공개.
// 주소에 ?preview=on 을 붙인 접속에서만 켜지고(?preview=advent 처럼 기능별 지정 가능),
// 기기에 기억하지 않으므로 파라미터 없이 접속하면 일반 화면이다.
// 관리자 화면에서 공개한 기능은 모든 기기에서 켜진다(main.js).
// 켜지지 않은 기능의 코드는 내려받지 않는다.
const KEY = 'haggadah.preview'
const FEATURES = ['advent', 'together', 'snow', 'newyear']

// 카카오 로그인을 다녀오면 주소의 미리보기 값이 사라지므로, 돌아온 접속에서 한 번만 되살린다.
const RETURN_KEY = 'haggadah.previewReturn'
function readParams() {
  const current = new URLSearchParams(location.search)
  try {
    const saved = sessionStorage.getItem(RETURN_KEY)
    sessionStorage.removeItem(RETURN_KEY)
    if (saved && current.has('login')) return new URLSearchParams(saved)
  } catch { /* 저장소를 쓸 수 없으면 주소 그대로 */ }
  return current
}
const params = readParams()
const requested = params.get('preview') || ''
// 예전 버전이 기기에 저장해 둔 미리보기 설정을 지운다.
try {
  localStorage.removeItem(KEY)
  for (const name of ['advent-date', 'advent-demo', 'snow']) sessionStorage.removeItem(`${KEY}.${name}`)
} catch { /* 저장소를 쓸 수 없으면 지울 것도 없다 */ }
const enabled = requested === 'on' ? [...FEATURES] : requested.split(',').filter((name) => FEATURES.includes(name))
// 시험 값(?advent-date 등)은 미리보기를 켠 기기에서만 받는다. 정식 공개된 기능에는 적용하지 않는다.
const testing = enabled.length > 0

/** 로그인하러 떠나기 직전에 부른다. 미리보기로 접속했을 때만 기억한다. */
export function keepPreviewForLogin() {
  if (!requested) return
  try { sessionStorage.setItem(RETURN_KEY, params.toString()) } catch { /* 돌아오면 일반 화면 */ }
}

/** 관리자가 공개한 기능을 켠다. 새로 켜진 기능 이름을 돌려준다. */
export function release(names) {
  const added = FEATURES.filter((name) => names.includes(name) && !enabled.includes(name))
  enabled.push(...added)
  return added
}

/** 이 기기에서 켜진 기능인지(미리보기 또는 관리자 공개). */
export function previewing(feature) {
  return enabled.includes(feature)
}

/** 미리보기 전용 시험 값(?advent-date=2026-12-10 등). 주소에 적은 값만 적용된다. */
export function previewOption(name) {
  return testing ? params.get(name) : null
}
