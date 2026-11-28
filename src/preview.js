// 공개 전 기능 미리보기와 관리자 공개.
// 주소에 ?preview=on 을 붙여 접속한 기기에서만 켜지고(?preview=advent 처럼 기능별 지정 가능),
// ?preview=off 로 끈다. 관리자 화면에서 공개한 기능은 모든 기기에서 켜진다(main.js).
// 켜지지 않은 기능의 코드는 내려받지 않는다.
const KEY = 'haggadah.preview'
const FEATURES = ['advent', 'together', 'snow']

const params = new URLSearchParams(location.search)
const requested = params.get('preview')
let saved = ''
try {
  if (requested === 'off') localStorage.removeItem(KEY)
  else if (requested) localStorage.setItem(KEY, requested)
  saved = localStorage.getItem(KEY) || ''
} catch {
  // 저장소를 쓸 수 없으면 이번 접속의 주소만 따른다.
  saved = requested && requested !== 'off' ? requested : ''
}
const enabled = saved === 'on' ? [...FEATURES] : saved.split(',').filter((name) => FEATURES.includes(name))
// 시험 값(?advent-date 등)은 미리보기를 켠 기기에서만 받는다. 정식 공개된 기능에는 적용하지 않는다.
const testing = enabled.length > 0

/** 관리자가 공개한 기능을 켠다. 새로 켜진 기능 이름을 돌려준다. */
export function release(names) {
  const added = FEATURES.filter((name) => names.includes(name) && !enabled.includes(name))
  enabled.push(...added)
  return added
}

export const allPreviewing = () => FEATURES.every((name) => enabled.includes(name))

/** 이 기기에서 켜진 기능인지(미리보기 또는 관리자 공개). */
export function previewing(feature) {
  return enabled.includes(feature)
}

/** 미리보기 전용 시험 값(?advent-date=2026-12-10 등). 탭을 닫을 때까지 유지된다. */
export function previewOption(name) {
  if (!testing) return null
  const key = `${KEY}.${name}`
  try {
    const value = params.get(name)
    if (value !== null) sessionStorage.setItem(key, value)
    return sessionStorage.getItem(key)
  } catch {
    return params.get(name)
  }
}
