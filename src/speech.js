import { createElement, Volume2, Pause, Play } from 'lucide'

// 음성 합성은 기기에 맡기며, 화면에 표시된 영문 말씀이 바뀌면 재생을 멈춘다.
const ANDROID = /Android/i.test(navigator.userAgent)
const KAKAOTALK = /KAKAOTALK/i.test(navigator.userAgent)

// 안드로이드 앱 안 브라우저(카카오톡 등)는 음성 합성을 지원하지 않으므로 기기 브라우저로 연다.
// 기기 브라우저에서도 영문 화면이 바로 보이도록 lang=en을 붙인다(main.js가 읽고 지운다).
function externalBrowserUrl() {
  const url = new URL(location.href)
  url.searchParams.set('lang', 'en')
  if (KAKAOTALK) return `kakaotalk://web/openExternal?url=${encodeURIComponent(url.href)}`
  return `intent://${url.host}${url.pathname}${url.search}#Intent;scheme=${url.protocol.replace(':', '')};`
    + `S.browser_fallback_url=${encodeURIComponent(url.href)};end`
}

// 장·절 범위의 하이픈(21-22)을 음성 엔진이 '마이너스'로 읽지 않도록 'to'로 바꿔 읽는다.
// map[i]는 읽는 글의 i번째 글자가 화면 글의 몇 번째 글자인지(단어 강조에 쓴다).
const RANGE = /(\d)\s*[-‐‑–—]\s*(?=\d)/g
export function speakable(text) {
  let spoken = ''
  const map = []
  let last = 0
  for (const match of text.matchAll(RANGE)) {
    const dash = match.index + 1
    for (let i = last; i < dash; i++) { spoken += text[i]; map.push(i) }
    for (const char of ' to ') { spoken += char; map.push(dash) }
    last = match.index + match[0].length
  }
  for (let i = last; i < text.length; i++) { spoken += text[i]; map.push(i) }
  return { text: spoken, map }
}

export function initVerseSpeech({ container, button, referenceElement, bodyElement, repeatInput, speedSelect, savedSpeed, onSpeedChange, onError }) {
  const synth = window.speechSynthesis
  const supported = !!synth && typeof window.SpeechSynthesisUtterance === 'function'
    && typeof synth.pause === 'function' && typeof synth.resume === 'function'
  const canOpenBrowser = !supported && ANDROID
  let content = ''
  let state = 'idle'
  let request = 0
  // 화면에 보이는 장·절과 본문, 그리고 실제로 읽는 글(speakable).
  let spokenReference = ''
  let spokenBody = ''
  let readReference = { text: '', map: [] }
  let readBody = { text: '', map: [] }
  // 지금 읽는 부분이 말씀의 몇 번째 글자부터인지, 마지막으로 읽은 단어가 어디서 시작하는지.
  let speakingFrom = 0
  let lastWord = 0
  // 일부 브라우저는 참조가 없는 발화를 정리해 끝 알림을 보내지 않으므로 붙잡아 둔다.
  let current = null
  let activeRange = null
  let overlays = []
  speedSelect.value = [...speedSelect.options].some((option) => Number(option.value) === savedSpeed)
    ? String(savedSpeed) : '1'

  function render() {
    repeatInput.disabled = !supported || !content
    if (canOpenBrowser) {
      button.replaceChildren(
        createElement(Volume2, { width: 16, height: 16, 'stroke-width': 2, 'aria-hidden': 'true', focusable: 'false' }),
        document.createTextNode('Listen in browser'),
      )
      button.setAttribute('aria-label', 'Open in your browser to listen to the verse')
      button.title = 'This in-app browser cannot read aloud. Opens the page in your browser.'
      button.disabled = !content
      speedSelect.disabled = true
      return
    }
    const label = !supported ? 'No audio' : !content ? 'No verse'
      : state === 'playing' ? 'Pause' : state === 'paused' ? 'Resume' : 'Listen'
    button.replaceChildren(
      createElement(state === 'playing' ? Pause : state === 'paused' ? Play : Volume2, {
        width: 16, height: 16, 'stroke-width': 2, 'aria-hidden': 'true', focusable: 'false',
      }),
      document.createTextNode(label),
    )
    button.setAttribute('aria-label', !supported ? 'Speech is not supported on this device'
      : !content ? 'No English verse is available' : state === 'playing' ? 'Pause reading the verse'
        : state === 'paused' ? 'Resume reading the verse' : 'Listen to the verse')
    button.disabled = !supported || !content
    speedSelect.disabled = !supported || !content
    button.title = !supported ? 'Speech is not supported on this device.'
      : !content ? 'No English verse is available.' : ''
  }

  function clearOverlays() {
    for (const overlay of overlays) overlay.remove()
    overlays = []
  }

  function renderHighlight() {
    clearOverlays()
    if (!activeRange || !activeRange.startContainer.isConnected) return
    const clip = bodyElement.closest('.verse-main')?.getBoundingClientRect()
    for (const rect of activeRange.getClientRects()) {
      const left = Math.max(rect.left, clip?.left ?? 0, 0)
      const top = Math.max(rect.top, clip?.top ?? 0, 0)
      const right = Math.min(rect.right, clip?.right ?? innerWidth, innerWidth)
      const bottom = Math.min(rect.bottom, clip?.bottom ?? innerHeight, innerHeight)
      if (right <= left || bottom <= top) continue
      const overlay = document.createElement('span')
      overlay.className = 'verse-spoken-overlay'
      overlay.setAttribute('aria-hidden', 'true')
      Object.assign(overlay.style, {
        left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px`,
      })
      document.body.append(overlay)
      overlays.push(overlay)
    }
  }

  function clearHighlight() {
    clearOverlays()
    activeRange = null
  }

  // 텍스트 노드를 나누지 않고 범위만 지정해 글꼴의 자간과 줄바꿈을 유지한다.
  function textRange(element, start, end) {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    let node
    let position = 0
    let startNode = null
    let startOffset = 0
    while ((node = walker.nextNode())) {
      const next = position + node.length
      if (!startNode && start <= next) {
        startNode = node
        startOffset = start - position
      }
      if (startNode && end <= next) {
        const range = document.createRange()
        range.setStart(startNode, startOffset)
        range.setEnd(node, end - position)
        return range
      }
      position = next
    }
    return null
  }

  function highlightBoundary(event) {
    if (state !== 'playing' || (event.name && event.name !== 'word') || !Number.isInteger(event.charIndex)) return
    const charIndex = speakingFrom + event.charIndex
    lastWord = charIndex
    const bodyStart = spokenReference ? readReference.text.length + 2 : 0
    const isReference = !!spokenReference && charIndex < readReference.text.length
    const read = isReference ? readReference : readBody
    const offset = isReference ? charIndex : charIndex - bodyStart
    const phrase = isReference ? spokenReference : spokenBody
    const element = isReference ? referenceElement : bodyElement
    if (offset < 0 || offset >= read.text.length) return
    const fullText = element.textContent
    const phraseStart = fullText.indexOf(phrase)
    if (phraseStart < 0) return
    const length = event.charLength > 0 ? event.charLength : (read.text.slice(offset).match(/^\S+/u)?.[0].length || 0)
    if (!length) return
    // 읽는 글의 위치를 화면 글의 위치로 바꾼다(바꿔 읽은 'to'는 하이픈 자리를 강조한다).
    const start = phraseStart + read.map[offset]
    const lastChar = read.map[Math.min(read.text.length, offset + length) - 1]
    const end = Math.min(phraseStart + phrase.length, phraseStart + lastChar + 1)
    const range = textRange(element, start, end)
    if (!range) return
    activeRange = range
    renderHighlight()
  }

  function stop() {
    if (state === 'idle') return
    const wasPaused = state === 'paused' && !ANDROID
    state = 'idle'
    request++
    current = null
    synth.cancel()
    // 취소해도 합성 엔진의 일시정지 상태는 유지될 수 있다.
    if (wasPaused) synth.resume()
    clearHighlight()
    render()
  }

  // from: 이어 읽을 때 시작할 글자 위치(안드로이드의 일시정지 후 이어 듣기).
  function play(from = 0) {
    if (!supported || !content) return
    const id = ++request
    try {
      speakingFrom = from
      lastWord = from
      const utterance = new SpeechSynthesisUtterance(content.slice(from))
      current = utterance
      utterance.lang = 'en-US'
      utterance.rate = Number(speedSelect.value)
      // 안드로이드 일부 기기는 언어 코드를 en_US처럼 밑줄로 알려 준다.
      const isUS = (voice) => /^en[-_]us$/i.test(voice.lang)
      const voices = synth.getVoices().filter((voice) => /^en(?:[-_]|$)/i.test(voice.lang))
      const english = voices.find((voice) => voice.localService && isUS(voice))
        || voices.find((voice) => voice.localService)
        || voices.find(isUS) || voices[0]
      if (english) utterance.voice = english
      utterance.onboundary = (event) => {
        if (id === request) highlightBoundary(event)
      }
      utterance.onend = () => {
        if (id !== request) return
        clearHighlight()
        if (state === 'playing' && repeatInput.checked) return play()
        state = 'idle'
        render()
      }
      utterance.onerror = (event) => {
        if (id !== request) return
        state = 'idle'
        clearHighlight()
        render()
        if (event.error !== 'canceled' && event.error !== 'interrupted') onError()
      }
      state = 'playing'
      render()
      synth.speak(utterance)
    } catch {
      state = 'idle'
      clearHighlight()
      render()
      onError()
    }
  }

  button.addEventListener('click', () => {
    if (canOpenBrowser) {
      location.href = externalBrowserUrl()
      return
    }
    // 안드로이드 크롬의 pause()는 발화를 끝내 버리므로, 읽던 단어를 기억해 두었다가 그 자리부터 다시 읽는다.
    if (ANDROID && state !== 'idle') {
      if (state === 'playing') {
        request++
        state = 'paused'
        synth.cancel()
        render()
      } else {
        play(lastWord)
      }
      return
    }
    if (state === 'idle') return play()
    try {
      if (state === 'playing') {
        synth.pause()
        state = 'paused'
      } else {
        synth.resume()
        state = 'playing'
      }
      render()
    } catch {
      stop()
      onError()
    }
  })
  speedSelect.addEventListener('change', () => {
    onSpeedChange(Number(speedSelect.value))
    if (state !== 'idle') {
      stop()
      play()
    }
  })

  window.addEventListener('pagehide', stop)
  const scheduleHighlight = () => queueMicrotask(renderHighlight)
  window.addEventListener('resize', scheduleHighlight)
  window.addEventListener('scroll', scheduleHighlight, true)
  document.fonts?.ready.then(scheduleHighlight)
  render()
  return {
    stop,
    refreshHighlight: renderHighlight,
    update({ visible, body, reference }) {
      const nextBody = visible ? body?.trim() || '' : ''
      const nextReference = nextBody ? reference?.trim() || '' : ''
      readReference = speakable(nextReference)
      readBody = speakable(nextBody)
      const next = nextBody ? [readReference.text, readBody.text].filter(Boolean).join('. ') : ''
      if (next !== content) stop()
      content = next
      spokenBody = nextBody
      spokenReference = nextReference
      container.hidden = !visible
      render()
    },
  }
}
