import './styles/base.css'
import './styles/admin.css'
import { supabase, isConfigured } from './supabase.js'
import { todayKey } from './storage.js'

const $ = (id) => document.getElementById(id)
const views = { login: $('login-view'), editor: $('editor-view') }
const fields = {
  date: $('f-date'),
  reference: $('f-reference'),
  bodyKo: $('f-body-ko'),
  referenceEn: $('f-reference-en'),
  bodyEn: $('f-body-en'),
}

if (!isConfigured) {
  $('config-warning').hidden = false
} else {
  supabase.auth.onAuthStateChange((_event, session) => {
    const user = session?.user || null
    views.login.hidden = !!user
    views.editor.hidden = !user
    $('btn-logout').hidden = !user
    if (user) {
      refreshList()
      loadSnowMode()
      loadFeatures()
    }
  })
}

// ---------- 로그인 ----------
$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault()
  const errEl = $('login-error')
  errEl.hidden = true
  const { error } = await supabase.auth.signInWithPassword({
    email: $('login-email').value.trim(),
    password: $('login-password').value,
  })
  if (error) {
    errEl.textContent = '로그인에 실패했습니다. 이메일/비밀번호를 확인해 주세요.'
    errEl.hidden = false
    console.error(error)
  }
})

$('btn-logout').addEventListener('click', () => supabase.auth.signOut())

// ---------- 게시 폼 ----------
function nearestSunday() {
  const d = new Date()
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7)) // 오늘이 주일이면 오늘
  return todayKey(d)
}
fields.date.value = nearestSunday()

function readForm() {
  return {
    reference: fields.reference.value.trim(),
    body_ko: fields.bodyKo.value.trim(),
    reference_en: fields.referenceEn.value.trim(),
    body_en: fields.bodyEn.value.trim(),
  }
}

function showStatus(message, isError = false) {
  const el = $('save-status')
  el.textContent = message
  el.className = isError ? 'notice notice-error' : 'notice notice-ok'
  el.hidden = false
  setTimeout(() => { el.hidden = true }, 4000)
}

$('verse-form').addEventListener('submit', async (e) => {
  e.preventDefault()
  const dateStr = fields.date.value
  if (!dateStr) return
  // published_at은 게시일에서 결정적으로 생성 → 과거 말씀을 수정해도 최신 순서가 바뀌지 않음
  const { error } = await supabase.from('haggadot').upsert({
    id: dateStr,
    ...readForm(),
    published_at: new Date(`${dateStr}T00:00:00+09:00`).toISOString(),
    updated_at: new Date().toISOString(),
  })
  if (error) {
    console.error(error)
    showStatus('게시에 실패했습니다. 관리자 계정으로 로그인했는지 확인해 주세요.', true)
    return
  }
  showStatus(`${dateStr} 말씀을 게시했습니다.`)
  refreshList()
})

// ---------- 미리보기 ----------
let previewLang = 'ko'
function renderPreview() {
  const v = readForm()
  const en = previewLang === 'en'
  $('pv-reference').textContent = en ? v.reference_en : v.reference
  $('pv-body').textContent = en ? v.body_en : v.body_ko
  $('pv-ko').classList.toggle('active', !en)
  $('pv-en').classList.toggle('active', en)
}
$('btn-preview').addEventListener('click', () => {
  const pv = $('preview')
  pv.hidden = !pv.hidden
  if (!pv.hidden) renderPreview()
})
$('pv-ko').addEventListener('click', () => { previewLang = 'ko'; renderPreview() })
$('pv-en').addEventListener('click', () => { previewLang = 'en'; renderPreview() })

// ---------- 눈 내리기 (settings 테이블의 'snow') ----------
const snowOptions = [...document.querySelectorAll('input[name="snow-mode"]')]
let savedSnowMode = 'auto'

function showSnowStatus(message, isError = false) {
  const el = $('snow-status')
  el.textContent = message
  el.className = isError ? 'notice notice-error' : 'notice notice-ok'
  el.hidden = false
}

function selectSnowMode(mode) {
  for (const option of snowOptions) option.checked = option.value === mode
}

async function loadSnowMode() {
  const { data, error } = await supabase.from('settings').select('value').eq('key', 'snow').limit(1)
  if (error) {
    console.error(error)
    for (const option of snowOptions) option.disabled = true
    showSnowStatus('설정을 불러오지 못했습니다. Supabase에 settings 테이블이 있는지 확인해 주세요 (supabase/schema.sql).', true)
    return
  }
  for (const option of snowOptions) option.disabled = false
  const mode = data[0]?.value?.mode
  savedSnowMode = ['on', 'off'].includes(mode) ? mode : 'auto'
  selectSnowMode(savedSnowMode)
}

$('snow-mode').addEventListener('change', async (e) => {
  const mode = e.target.value
  for (const option of snowOptions) option.disabled = true
  const { error } = await supabase.from('settings').upsert({
    key: 'snow', value: { mode }, updated_at: new Date().toISOString(),
  })
  for (const option of snowOptions) option.disabled = false
  if (error) {
    console.error(error)
    selectSnowMode(savedSnowMode)
    showSnowStatus('저장에 실패했습니다. 관리자 계정으로 로그인했는지 확인해 주세요.', true)
    return
  }
  savedSnowMode = mode
  showSnowStatus({ auto: '날씨에 맞춰 내리도록 저장했습니다.', on: '지금부터 눈이 내립니다.', off: '눈 내리기를 껐습니다.' }[mode])
})

// ---------- 새 기능 공개 (settings 테이블의 'features') ----------
const featureOptions = [...document.querySelectorAll('input[name="feature"]')]
const FEATURE_NAMES = { advent: '어드벤트 캘린더', together: '함께 읊조리기', snow: '눈 내리는 배경', newyear: '신년 말씀카드' }
let savedFeatures = {}

function showFeatureStatus(message, isError = false) {
  const el = $('feature-status')
  el.textContent = message
  el.className = isError ? 'notice notice-error' : 'notice notice-ok'
  el.hidden = false
}

function selectFeatures() {
  for (const option of featureOptions) option.checked = savedFeatures[option.value] === true
}

async function loadFeatures() {
  const { data, error } = await supabase.from('settings').select('value').eq('key', 'features').limit(1)
  for (const option of featureOptions) option.disabled = !!error
  if (error) {
    console.error(error)
    showFeatureStatus('설정을 불러오지 못했습니다. Supabase에 settings 테이블이 있는지 확인해 주세요 (supabase/schema.sql).', true)
    return
  }
  savedFeatures = data[0]?.value || {}
  selectFeatures()
}

$('feature-release').addEventListener('change', async (e) => {
  const value = Object.fromEntries(featureOptions.map((option) => [option.value, option.checked]))
  for (const option of featureOptions) option.disabled = true
  const { error } = await supabase.from('settings').upsert({
    key: 'features', value, updated_at: new Date().toISOString(),
  })
  for (const option of featureOptions) option.disabled = false
  if (error) {
    console.error(error)
    selectFeatures()
    showFeatureStatus('저장에 실패했습니다. 관리자 계정으로 로그인했는지 확인해 주세요.', true)
    return
  }
  savedFeatures = value
  showFeatureStatus(`${FEATURE_NAMES[e.target.value]}을(를) ${e.target.checked ? '모든 성도에게 공개했습니다.' : '숨겼습니다.'}`)
})

// ---------- 이전 말씀 목록 ----------
async function refreshList() {
  const listEl = $('verse-list')
  listEl.innerHTML = ''
  const { data, error } = await supabase
    .from('haggadot')
    .select('id, reference, reference_en, body_ko, body_en')
    .order('published_at', { ascending: false })
    .limit(20)
  if (error) {
    console.error(error)
    listEl.innerHTML = '<li class="verse-list-empty">목록을 불러오지 못했습니다.</li>'
    return
  }
  if (!data.length) {
    listEl.innerHTML = '<li class="verse-list-empty">아직 게시된 말씀이 없습니다.</li>'
    return
  }
  for (const row of data) {
    const li = document.createElement('li')

    const loadBtn = document.createElement('button')
    loadBtn.type = 'button'
    loadBtn.className = 'verse-item'
    loadBtn.textContent = `${row.id} · ${row.reference}`
    loadBtn.addEventListener('click', () => {
      fields.date.value = row.id
      fields.reference.value = row.reference || ''
      fields.bodyKo.value = row.body_ko || ''
      fields.referenceEn.value = row.reference_en || ''
      fields.bodyEn.value = row.body_en || ''
      window.scrollTo({ top: 0, behavior: 'smooth' })
    })

    const delBtn = document.createElement('button')
    delBtn.type = 'button'
    delBtn.className = 'verse-delete'
    delBtn.textContent = '삭제'
    delBtn.addEventListener('click', async () => {
      if (!confirm(`${row.id} 말씀을 삭제할까요?`)) return
      const { error: delErr } = await supabase.from('haggadot').delete().eq('id', row.id)
      if (delErr) {
        console.error(delErr)
        showStatus('삭제에 실패했습니다.', true)
        return
      }
      refreshList()
    })

    li.append(loadBtn, delBtn)
    listEl.appendChild(li)
  }
}
