(()=>{
"use strict";
// Alle Minutenwerte beziehen sich auf die Uhrzeit am Court in Europe/Berlin.
const policy = {
  prices: { 60: 3200, 90: 4800 },
  fees: [10, 50, 75],
  open: 8 * 60,
  close: 22 * 60,
  step: 30,
  ahead: 60,
}
const berlin = new Intl.DateTimeFormat('de-DE', {
  calendar: 'gregory',
  numberingSystem: 'latn',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: 'Europe/Berlin',
})
// Die Reihenfolge und Trennzeichen des Datums können je nach Browser abweichen.
const today = () => {
  const date = Object.fromEntries(berlin.formatToParts(new Date()).map(({ type, value }) => [type, value]))
  return [date.year, date.month, date.day].join('-')
}
const shift = (day, offset) =>
  new Date(Date.parse(day + 'T12:00Z') + offset * 86400000).toISOString().slice(0, 10)
const clock = (m) =>
  String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0')
const pretty = (date, weekday = 'short') =>
  new Date(date + 'T12:00Z').toLocaleDateString('de-DE', {
    timeZone: 'UTC',
    weekday,
    day: 'numeric',
    month: 'long',
  })
const euro = (cents) =>
  (cents / 100).toLocaleString('de-DE', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: cents % 100 ? 2 : 0,
  })
const hoursBerlin = new Intl.DateTimeFormat('de-DE', {
  timeZone: 'Europe/Berlin',
  hour: '2-digit',
  hourCycle: 'h23',
})
function instant(day, min) {
  // At noon the DST change (02:00/03:00) is complete for all bookable hours.
  const utc = Date.parse(day + 'T12:00Z')
  return (
    utc + (min - Number(hoursBerlin.formatToParts(utc).find((p) => p.type === 'hour').value) * 60) * 60000
  )
}
function check(ok, text, status = 400) {
  if (!ok) throw Object.assign(new Error(text), { status })
}
function validDay(day) {
  check(
    typeof day === 'string' &&
      /^\d{4}-\d\d-\d\d$/.test(day) &&
      Number.isFinite(Date.parse(day)) &&
      shift(day, 0) === day &&
      day >= today() &&
      day <= shift(today(), policy.ahead),
    'Bitte wähle ein verfügbares Datum.',
  )
}
function validate(data, block = false) {
  const { day, start, duration } = data
  validDay(day)
  check(
    Number.isInteger(start) &&
      Number.isInteger(duration) &&
      start >= policy.open &&
      start % policy.step === 0 &&
      duration >= policy.step &&
      duration % policy.step === 0 &&
      start + duration <= policy.close,
    'Ungültige Spielzeit.',
  )
  if (block) return
  check(
    [60, 90].includes(duration) && instant(day, start) > Date.now(),
    'Dieser Termin ist nicht mehr verfügbar.',
  )
  check(
    typeof data.name === 'string' &&
      data.name.trim().length >= 2 &&
      data.name.length <= 100 &&
      !/[\x00-\x1F]/.test(data.name),
    'Bitte gib deinen Namen an.',
  )
  check(
    typeof data.email === 'string' &&
      data.email.length <= 254 &&
      /^[^\s,;<>@"()]+@[^\s,;<>@"()]+\.[^\s,;<>@"()]+$/.test(data.email),
    'Bitte prüfe deine E-Mail-Adresse.',
  )
}
function overlaps(a, b) {
  return a.day === b.day && a.start < b.start + b.duration && b.start < a.start + a.duration
}
function quote(row, admin = false, now = Date.now()) {
  const hours = (instant(row.day, row.start) - now) / 3600000
  const fees = row.fees || policy.fees
  const percent = admin ? 0 : hours >= 24 ? fees[0] : hours >= 12 ? fees[1] : fees[2]
  const fee = Math.round((row.amount * percent) / 100)
  return { fee, percent, refund: row.amount - fee, canCancel: admin || hours > 0 }
}
const summary = (r) =>
  pretty(r.day) + ' · ' + clock(r.start) + '–' + clock(r.start + r.duration) + ' Uhr'
const unavailable = 'Diese Zeit ist inzwischen belegt. Bitte wähle eine andere Startzeit.'



// Nur in der lokalen HTML-Vorschau aktiv. Es verlassen keine Daten den Browser.
const memory = new Map()
let temporary = false
const store = {
  get(key) {
    if (temporary) return memory.get(key)
    try {
      const value = localStorage.getItem('w1:' + key)
      if (value !== null) memory.set(key, value)
      return value
    } catch {
      temporary = true
      return memory.get(key)
    }
  },
  set(key, data) {
    memory.set(key, data)
    if (temporary) return
    try {
      localStorage.setItem('w1:' + key, data)
    } catch {
      temporary = true
    }
  },
}
function offlineCall(action, data) {
  let rows
  try {
    rows = JSON.parse(store.get('demo') || 'null')
  } catch {
    rows = null
  }
  if (!Array.isArray(rows)) {
    rows = [0, 1, 2, 3, 4, 5, 6].map((n) => ({
      day: shift(today(), n),
      start: [1020, 930, 720, 1080, 570, 960, 840][n],
      duration: 90,
      id: 'beispiel' + n,
      state: 'blocked',
      name: 'Beispielsperre',
      amount: 0,
    }))
    store.set('demo', JSON.stringify(rows))
  }
  const save = () => store.set('demo', JSON.stringify(rows))
  if (action === 'info')
    return { mode: 'offline', today: today(), policy, busy: rows.filter((r) => r.state !== 'cancelled') }
  if (action === 'adminList')
    return { rows: rows.slice().sort((a, b) => a.day.localeCompare(b.day) || a.start - b.start) }
  if (action === 'book' || action === 'block') {
    const block = action === 'block'
    validate(data, block)
    check(!rows.some((r) => r.state !== 'cancelled' && overlaps(r, data)), unavailable)
    const { day, start, duration } = data
    const id = Array.from(crypto.getRandomValues(new Uint32Array(4)), (x) => x.toString(16)).join('')
    rows.push({
      id,
      day,
      start,
      duration,
      state: block ? 'blocked' : 'paid',
      name: block ? 'Gesperrt' : data.name,
      amount: block ? 0 : policy.prices[duration],
      fees: policy.fees,
    })
    save()
    return { token: id }
  }
  const row = rows.find((r) => r.id === (data.token || data.id))
  check(row, 'Keine Buchung gefunden.')
  if (action === 'lookup') return { ...row, ...(row.state === 'paid' ? quote(row) : {}) }
  if (action === 'unblock' && row.state === 'blocked') rows = rows.filter((r) => r !== row)
  else if (['cancel', 'adminCancel'].includes(action) && row.state === 'paid') {
    const q = quote(row, action === 'adminCancel')
    check(
      q.canCancel && q.refund === data.refund,
      'Die Stornobedingungen haben sich geändert. Bitte öffne die Buchung erneut.',
    )
    Object.assign(row, q, { state: 'cancelled' })
  } else throw new Error('Diese Aktion ist nicht mehr möglich.')
  save()
  return {}
}
async function offline(action, data) {
  // Bei lokalen Dateien können Browser die Web Locks API sperren.
  let entered = false
  try {
    if (navigator.locks?.request)
      return await navigator.locks.request('w1-padel-demo', () => {
        entered = true
        return offlineCall(action, data)
      })
  } catch (error) {
    if (entered || !['SecurityError', 'NotAllowedError', 'NotSupportedError'].includes(error.name))
      throw error
  }
  return offlineCall(action, data)
}

// Kleine interaktive Elemente bleiben vom Buchungsablauf unabhängig.
function initFeatures({ $, all, icon, modal, dialog, go }) {
  const slides = [$('#matchImage'), $('#courtImage'), $('#smashImage')]
  const thumbs = all('[data-slide]')
  for (const original of slides.slice(1)) {
    const copy = document.createElement('img')
    copy.alt = ''
    copy.fetchPriority = 'low'
    copy.src = original.src
    $('.slides').append(copy)
  }

  let active = 0
  function select(index, focus = false) {
    active = (index + slides.length) % slides.length
    all('.slides img').forEach((el, i) => el.classList.toggle('active', i === active))
    thumbs.forEach((thumb, i) => thumb.setAttribute('aria-pressed', i === active))
    $('#slideNum').textContent = String(active + 1).padStart(2, '0')
    $('#slideText').textContent = thumbs[active].getAttribute('aria-label')
    if (focus) thumbs[active].focus({ preventScroll: true })
  }
  $('#prev').onclick = () => select(active - 1)
  $('#next').onclick = () => select(active + 1)
  thumbs.forEach((thumb, index) => (thumb.onclick = () => select(index)))
  function gestures(element, move) {
    let x, y
    element.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.preventDefault()
      move(event.key === 'ArrowLeft' ? -1 : 1)
    })
    element.addEventListener(
      'touchstart',
      (event) => {
        x = event.touches.length === 1 ? event.touches[0].clientX : null
        y = event.touches[0].clientY
      },
      { passive: true },
    )
    element.addEventListener(
      'touchend',
      (event) => {
        if (x == null || !event.changedTouches.length) return
        const { clientX, clientY } = event.changedTouches[0]
        if (Math.abs(clientX - x) > Math.max(50, Math.abs(y - clientY) * 1.5)) move(clientX > x ? -1 : 1)
        x = null
      },
      { passive: true },
    )
  }
  gestures($('.gallery'), (offset) => select(active + offset, true))
  gestures($('.hero'), (offset) => select(active + offset))
  $('#enlarge').onclick = () => {
    let index = 1
    modal(
      'W1 Padel',
      `
      <div class="galleryView">
        <img alt="">
        <div class="row"><button class="circle" id="photoPrev" aria-label="Vorheriges Bild">${icon('prev')}</button>
        <p aria-live="polite"></p><button class="circle" id="photoNext" aria-label="Nächstes Bild">${icon('next')}</button></div>
        <small>KI-Visualisierungen · Die Halle ist noch im Bau.</small>
      </div>`,
      true,
    )
    function show(offset) {
      index = (index + offset + slides.length) % slides.length
      $('.galleryView img').src = slides[index].src
      $('.galleryView p').textContent = thumbs[index].getAttribute('aria-label')
    }
    show(0)
    $('#photoPrev').onclick = () => show(1)
    $('#photoNext').onclick = () => show(-1)
    gestures($('.galleryView'), (delta) => show(-delta))
    $('#photoNext').focus({ preventScroll: true })
  }

  const lessons = [
    {
      topic: 'Aufschlag',
      heading: 'Von unten ins diagonale Feld',
      text: 'Ihr spielt zwei gegen zwei. Starte rechts hinter der Aufschlaglinie. Lass den Ball einmal aufspringen und triff ihn höchstens auf Hüfthöhe. Spiele ihn diagonal ins markierte Feld. Du hast zwei Versuche.',
      players: [
        [89, 216],
        [250, 89],
        [525, 93],
        [463, 218],
      ],
      route: 'M104 207 L434 88 L510 88',
      bounce: [434, 88],
      target: '<rect x="311" y="25" width="181" height="130" fill="#d3ff39" opacity=".23"/>',
    },
    {
      topic: 'Glaswand',
      heading: 'Erst der Boden, dann das Glas',
      text: 'Der Ball kommt auf eurer Seite auf und springt von der Rückwand ab. Jetzt könnt ihr ihn noch zurückspielen, bevor er ein zweites Mal den Boden berührt. Trifft er direkt aus dem gegnerischen Feld zuerst euer Glas, geht der Punkt an euch.',
      players: [
        [235, 210],
        [210, 75],
        [478, 69],
        [465, 210],
      ],
      route: 'M250 199 L449 145 L568 113 L476 88 L249 132',
      bounce: [449, 145],
      target: '<path d="M571 43V267" stroke="#d3ff39" stroke-width="8" stroke-linecap="round"/>',
    },
    {
      topic: 'Punkte',
      heading: '15, 30, 40 und Spiel',
      text: 'Ihr zählt wie beim Tennis. Bei 40 zu 40 könnt ihr mit Vorteil spielen. Dann braucht ein Team zwei Punkte in Folge. Für einen Satz reichen sechs Spiele mit zwei Spielen Vorsprung. Bei 6 zu 6 spielt ihr einen Tie-Break.',
      players: [
        [204, 220],
        [216, 100],
        [463, 91],
        [515, 226],
      ],
      route: 'M218 208 L438 99 L229 94 L535 171',
      bounce: [535, 171],
      target: '',
    },
  ]
  function diagram(lesson) {
    const animated = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const [x, y] = lesson.bounce
    const dots = lesson.players
      .map(
        ([cx, cy], i) =>
          `<circle class="player" cx="${cx}" cy="${cy}" r="14" fill="${i < 2 ? '#f5faf1' : '#69dfbf'}"/>`,
      )
      .join('')
    const ball = animated
      ? `<circle fill="#d3ff39" stroke="#0c2b21" stroke-width="2" r="9"><animateMotion dur="2.6s" begin="0s" fill="freeze" path="${lesson.route}"/></circle>`
      : `<circle fill="#d3ff39" cx="${x}" cy="${y}" r="8"/>`
    return `<svg class="diagram" viewBox="0 0 620 310" aria-hidden="true">
      <rect x="50" y="25" width="520" height="260" rx="2" fill="#18563e" stroke="#e9f4e3" stroke-width="2.5"/>
      ${lesson.target}
      <path d="M128 25V285M492 25V285M126 155H494" stroke="#e9f4e3" stroke-width="2"/>
      <path d="M310 19V291" stroke="#0a251c" stroke-width="9"/>
      <path d="M310 19V291" stroke="#e9f4e3" stroke-width="2" stroke-dasharray="4 3"/>
      <circle cx="310" cy="24" r="6" fill="#fff"/><circle cx="310" cy="286" r="6" fill="#fff"/>
      ${dots}
      <path class="trajectory" d="${lesson.route}" stroke="#d3ff39" stroke-width="3.5" stroke-linecap="round" fill="none"/>
      <circle cx="${x}" cy="${y}" r="12" stroke="#d3ff39" stroke-width="2.5" fill="none"/>
      ${ball}
    </svg>`
  }

  function showGuide(event) {
    modal(
      'So geht Padel',
      `<div class="guide">
      <div class="periods" role="group" aria-label="Spielregel">
        ${lessons.map(({ topic }, i) => `<button data-lesson="${i}">${topic}</button>`).join('')}
      </div>
      <div id="playback"></div>
      <div class="split"><h3 id="lessonHeading"></h3>
        <button id="restart" ${window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'hidden' : ''}>${icon('replay')} Wiederholen</button>
      </div>
      <p id="lessonText" aria-live="polite"></p>
      <button class="primary" id="nextLesson"></button>
    </div>`,
      true,
    )
    let selected = 0
    function play() {
      $('#playback').innerHTML = diagram(lessons[selected])
    }
    function lesson(index) {
      selected = index
      all('[data-lesson]').forEach((b, i) => b.setAttribute('aria-pressed', i === index))
      $('#lessonHeading').textContent = lessons[index].heading
      $('#lessonText').textContent = lessons[index].text
      $('#nextLesson').textContent = ['Weiter zum Wandspiel', 'Wie zählt man?', 'Zum Buchungskalender'][index]
      play()
    }
    $('#nextLesson').onclick = () => {
      if (selected < lessons.length - 1) return lesson(selected + 1)
      dialog.close()
      go('buchen')
      $('#buchen [aria-pressed=true]')?.focus({ preventScroll: true })
    }
    $('#restart').onclick = play
    all('[data-lesson]').forEach((b, i) => (b.onclick = () => lesson(i)))
    lesson(Number(event.currentTarget.dataset.learn || 0))
  }
  all('[data-learn]').forEach((b) => (b.onclick = showGuide))
}

// Jede Ansicht hat eine eigene Adresse. Der Kalender behält die Auswahl beim Wechsel.
function initSite({ $, all, icon, embedded, menu, policy, euro, stopMedia }) {
  const page = $('#start').closest('#w1-preview') || document
  const preview = page !== document
  const header = $('#start')
  const labels = {
    start: 'Indoor-Padel in Wissing bei Geiselhöring',
    anlage: 'Der Court',
    geschichte: 'Über W1',
    padel: 'Padel lernen',
    preise: 'Preise',
    faq: 'Anfahrt & FAQ',
    buchen: 'Court buchen',
  }
  const compact = {
    runden: 'padel',
    fragen: 'faq',
    entdecken: 'start',
    film: 'start',
    baustelle: 'geschichte',
    spielvideos: 'padel',
  }
  const staticSite = header.hasAttribute('data-static')
  const desired = () => {
    if (preview) return 'start'
    if (location.hash) return location.hash.slice(1)
    if (!staticSite) return 'start'
    const slug = location.pathname
      .split('/')
      .pop()
      .replace(/\.html$/, '')
    return Object.hasOwn(labels, slug) ? slug : 'start'
  }
  const keyOf = (link) => link.dataset.route || link.getAttribute('href').slice(1)
  const links = all('#nav a, .book-link')
  const sections = all('[data-view]')
  for (const img of all('[data-copy]')) {
    img.loading = 'lazy'
    img.src = $('#' + img.dataset.copy).src
  }
  function visit(key, scroll = true) {
    const sub = Object.hasOwn(compact, key)
    const target = key.startsWith('buchung=') ? 'buchen' : sub ? compact[key] : key
    const name = embedded ? 'buchen' : Object.hasOwn(labels, target) ? target : 'start'
    stopMedia(key)
    header.classList.toggle('inside', name !== 'start')
    for (const block of sections) block.hidden = block.dataset.view !== name
    for (const heading of all('main [aria-level="1"]')) {
      heading.removeAttribute('role')
      heading.removeAttribute('aria-level')
    }
    const mainTitle = name === 'buchen' ? $('#bookTitle') : name === 'start' ? $('h1') : $('#' + name + ' h2')
    if (name !== 'start') {
      mainTitle.setAttribute('role', 'heading')
      mainTitle.setAttribute('aria-level', '1')
    }
    for (const link of links) {
      if (keyOf(link) === name) link.setAttribute('aria-current', 'page')
      else link.removeAttribute('aria-current')
    }
    menu(false)
    const tab = $('#nav a[aria-current]')
    if (tab && $('#nav').scrollWidth > $('#nav').clientWidth) {
      $('#nav').scrollLeft += tab.getBoundingClientRect().left - $('#nav').getBoundingClientRect().left - 16
    }
    if (!preview) document.title = labels[name] + ' · W1 Padel'
    const anchor = sub && !embedded ? $('#' + key) : header
    if (scroll) {
      anchor.scrollIntoView({ block: 'start', behavior: 'instant' })
      const first =
        name === 'buchen'
          ? $('#bookTitle')
          : sub
            ? anchor.querySelector('h2')
            : name === 'start'
              ? $('h1')
              : $('#' + name + ' h2')
      if (first && !preview) {
        first.tabIndex = -1
        first.focus({ preventScroll: true })
      }
    }
  }
  function go(key) {
    if (!preview && !embedded && desired() !== key) {
      try {
        const slug = compact[key] || key
        const file = (slug === 'start' ? 'index' : slug) + '.html'
        const url = staticSite ? file + (compact[key] ? '#' + key : '') : '#' + key
        history.pushState(null, '', url)
      } catch {
        location.hash = key
      }
    }
    visit(key)
  }
  page.addEventListener('click', (event) => {
    const link = event.target.closest('a[data-route], a[href^="#"]')
    if (
      !link ||
      event.defaultPrevented ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      event.metaKey ||
      event.button > 0
    )
      return
    const id = keyOf(link)
    if (!Object.hasOwn(labels, id) && !Object.hasOwn(compact, id)) return
    event.preventDefault()
    if (link.dataset.book) $('[data-duration="' + link.dataset.book + '"]').click()
    go(id)
  })
  if (!preview && !embedded) {
    const restore = () => {
      if ($('#modal').open) $('#modal').close()
      visit(desired())
    }
    window.addEventListener('popstate', restore)
    window.addEventListener('hashchange', restore)
    window.addEventListener(
      'load',
      () => {
        if (location.hash && !desired().startsWith('buchung=')) visit(desired())
      },
      { once: true },
    )
  }
  visit(desired(), false)
  $('#toTop').onclick = () => header.scrollIntoView({ block: 'start' })
  $('#myGames').onclick = () => $('#mine').click()
  $('#priceTerms').onclick = () => $('#terms').click()

  const features = [
    [
      'Das Aufschlagfeld',
      'Beim Aufschlag muss der Ball diagonal über das Netz ins gegenüberliegende Aufschlagfeld springen. Die Linie zählt mit.',
    ],
    [
      'Das Netz',
      'Den Aufschlag lasst ihr zuerst aufspringen. Im anschließenden Ballwechsel dürft ihr den Ball direkt aus der Luft spielen. Das geht besonders gut am Netz.',
    ],
    [
      'Die Glaswand',
      'Erst Boden, dann Glas? Der Ball bleibt im Spiel. Lasst ihn von der Scheibe zurückkommen und spielt ihn vor dem zweiten Bodenkontakt zurück.',
    ],
  ]
  function press(selector, chosen) {
    for (const item of all(selector)) item.setAttribute('aria-pressed', item === chosen)
  }
  for (const item of all('[data-field]'))
    item.onclick = () => {
      const n = item.dataset.field
      press('[data-field]', item)
      $('.pitch').dataset.part = n
      $('#fieldDetails h3').textContent = features[n][0]
      $('#fieldDetails p').textContent = features[n][1]
    }
  for (const item of all('[data-filter]'))
    item.onclick = () => {
      press('[data-filter]', item)
      for (const row of all('[data-topic]')) {
        row.hidden = item.dataset.filter !== 'alle' && item.dataset.filter !== row.dataset.topic
      }
    }

  const questions = [
    [
      'Dein Ball landet im gegnerischen Feld und springt ans Glas. Geht es weiter?',
      ['Ja, der Ball ist noch im Spiel.', 'Nein, das ist aus.'],
      0,
      'Der Ball hat zuerst den Boden berührt. Das andere Team hat bis zum zweiten Aufspringen Zeit.',
    ],
    [
      'Du stehst beim ersten Aufschlag rechts. Wohin spielst du?',
      ['Geradeaus ins Feld vor dir.', 'Diagonal ins gegenüberliegende Feld.'],
      1,
      'Der Aufschlag wird von unten und diagonal gespielt. Nach jedem Punkt wechselt die Seite.',
    ],
    [
      'Ihr führt 30 zu 15 und gewinnt den nächsten Punkt. Wie steht es?',
      ['Spiel gewonnen!', '40 zu 15.'],
      1,
      'Nach 15 und 30 kommt 40. Jetzt fehlt euch noch ein Punkt zum Spielgewinn.',
    ],
  ]
  let current = 0,
    correct = 0
  function ask() {
    const [question, answers, right, reason] = questions[current]
    $('#question').textContent = question
    $('#score').textContent = 'Frage ' + (current + 1) + ' von ' + questions.length
    $('#verdict').textContent = ''
    const holder = $('.quizAnswers')
    holder.replaceChildren()
    const next = $('#nextQuiz')
    next.hidden = true
    answers.forEach((text, index) => {
      const button = document.createElement('button')
      button.textContent = text
      button.onclick = () => {
        for (const candidate of holder.children) candidate.disabled = true
        holder.children[right].classList.add('right')
        if (index === right) correct++
        else button.classList.add('wrong')
        const end = current === questions.length - 1
        $('#verdict').textContent = (index === right ? 'Richtig! ' : 'Fast. ') + reason
        if (end) $('#score').textContent = correct + ' von ' + questions.length + ' richtig'
        next.hidden = false
        next.innerHTML = (end ? 'Noch einmal spielen' : 'Nächste Frage') + icon('arrow')
        next.focus({ preventScroll: true })
      }
      holder.append(button)
    })
  }
  $('#nextQuiz').onclick = () => {
    current = (current + 1) % questions.length
    if (current === 0) correct = 0
    ask()
    $('.quizAnswers button').focus({ preventScroll: true })
  }
  ask()

  let length = 60
  const fields = all('.players input')
  function rounds() {
    const names = fields.map((input) => input.value.trim() || input.placeholder)
    const list = $('#roundList')
    list.replaceChildren()
    const step = length / 3
    for (const [i, group] of [
      [0, 1, 2, 3],
      [0, 2, 1, 3],
      [0, 3, 1, 2],
    ].entries()) {
      const [a, b, c, d] = group.map((j) => names[j])
      const row = document.createElement('li')
      const when = document.createElement('small')
      when.textContent = 'Minute ' + i * step + '–' + (i + 1) * step
      row.append(when, a + ' & ' + b + '  gegen  ' + c + ' & ' + d)
      list.append(row)
    }
    $('#planBook').dataset.book = length
    $('#planBook span').textContent = length + ' Minuten wählen'
  }
  for (const input of fields) input.oninput = rounds
  for (const button of all('[data-length]'))
    button.onclick = () => {
      length = Number(button.dataset.length)
      press('[data-length]', button)
      rounds()
    }
  rounds()
  function updatePrices(demo) {
    $('#notice').hidden = !demo
    $('#fromPrice').textContent = 'Ab ' + euro(Math.round(policy.prices[60] / 4)) + ' pro Person'
    $('#fromCaption').textContent = demo ? 'Beispielpreis zu viert' : 'Zu viert für 60 Minuten'
    for (const row of all('[data-total]')) row.textContent = euro(policy.prices[row.dataset.total])
    $('#openingTimes').textContent =
      $('#hours').textContent + '. Ihr könnt zur vollen oder halben Stunde beginnen.'
  }
  return { go, updatePrices }
}

// Externe Medien werden erst nach dem jeweiligen Klick eingebunden.
function initMedia({ $, all, icon, modal, dialog }) {
  // Öffentliche Originalbeiträge des W1-Profils. Keine kurzlebigen CDN-Adressen speichern.
  const posts = {
    DX2Pb2SuKVw: [
      'reel',
      'Vor dem Umbau. In der alten Halle und auf dem Gelände soll der Indoor-Court entstehen.',
    ],
    DadJVLWoi6b: ['reel', 'Die alte Halle ist abgetragen. Der Bauplatz ist vorbereitet und der Kran steht.'],
    Dc3I9QlDtNX: [
      'p',
      'Schalung und Beton auf der Baustelle in Wissing. Das Fundament unserer Halle ist fertig.',
    ],
    DdtMjJoO6Ik: ['reel', 'Die ersten Schläger und Bälle für W1 kommen vom Tennisbesaitungsservice Lorenz.'],
  }
  const choices = all('[data-post]')
  const postStage = $('#postStage')
  const cover = $('.postCover')
  const closePost = $('#postClose')
  let selected = $('#postChoices [aria-pressed=true]')
  function frame(title, url) {
    const item = document.createElement('iframe')
    item.title = title
    item.referrerPolicy = 'strict-origin-when-cross-origin'
    item.allow = 'fullscreen; picture-in-picture; encrypted-media; autoplay'
    item.allowFullscreen = true
    item.src = url
    return item
  }
  function showPost() {
    const title = 'W1 Padel auf Instagram · ' + $('#postTitle').textContent
    const post = frame(title, $('#postLink').href + 'embed/')
    postStage.replaceChildren(cover, post)
    cover.hidden = true
    closePost.hidden = false
    postStage.classList.toggle('reel', posts[selected.dataset.post][0] === 'reel')
    if (innerWidth <= 875) postStage.scrollIntoView({ block: 'nearest' })
    post.focus({ preventScroll: true })
  }
  function hidePost() {
    postStage.querySelector('iframe')?.remove()
    postStage.classList.remove('reel')
    cover.hidden = false
    closePost.hidden = true
  }
  for (const button of choices) {
    button.onclick = () => {
      selected = button
      for (const item of choices) item.setAttribute('aria-pressed', item === button)
      const id = button.dataset.post
      const [type, description] = posts[id]
      const date = new Date(button.querySelector('time').dateTime + 'T12:00Z')
      $('.postDate').textContent = date.toLocaleDateString('de-DE', {
        day: '2-digit',
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      })
      $('#postTitle').textContent = button.querySelector('strong').textContent
      $('#postCaption').textContent = description
      $('#postLoad').firstChild.textContent = type === 'p' ? 'Foto anzeigen' : 'Reel anzeigen'
      $('#postLink').href = 'https://www.instagram.com/' + type + '/' + id + '/'
      if (!closePost.hidden) showPost()
    }
  }
  $('#postLoad').onclick = showPost
  closePost.onclick = () => {
    hidePost()
    selected.focus()
  }

  // Das Doppel braucht kein YouTube-Konto. Die Zeitlupe lässt sich laufend umschalten.
  $('#overhead').onclick = () => {
    modal(
      'Das Doppel von oben',
      `
      <div class="gamePlayer">
        <video playsinline muted controls loop aria-label="Padelmatch aus der Vogelperspektive, wiederholt sich"></video>
        <div class="speedControl" role="group" aria-label="Wiedergabegeschwindigkeit">
          <button data-speed="1" aria-pressed="true">Normal</button>
          <button data-speed="0.5" aria-pressed="false">Zeitlupe · 0,5×</button>
          <span class="rateLabel" role="status">Normaltempo</span>
        </div>
        <p class="clipError" role="status"></p>
        <p class="videoCredit">Die Szene wiederholt sich zum Üben. Aufnahme von Gianluca Guidi auf einem anderen Court · <a class="under" href="https://www.pexels.com/video/aerial-view-of-padel-court-match-in-play-32210388/" target="_blank" rel="noopener noreferrer">Original auf Pexels</a></p>
      </div>`,
      true,
    )
    const film = $('.gamePlayer video')
    const error = $('.clipError')
    const indicator = $('.rateLabel')
    const speeds = all('[data-speed]')
    function syncSpeed() {
      for (const speed of speeds)
        speed.setAttribute('aria-pressed', Number(speed.dataset.speed) === film.playbackRate)
      indicator.textContent =
        film.playbackRate === 0.5
          ? 'Zeitlupe aktiv'
          : film.playbackRate === 1
            ? 'Normaltempo'
            : film.playbackRate.toLocaleString('de-DE') + '×'
    }
    function playClip() {
      if (film.ended || film.currentTime >= film.duration - 0.05) film.currentTime = 0
      film.play().catch(() => {
        if (!film.error && film.isConnected) error.textContent = 'Tippe im Video auf Wiedergabe.'
      })
    }
    film.onratechange = syncSpeed
    for (const speed of speeds) {
      speed.onclick = () => {
        const rate = Number(speed.dataset.speed)
        film.defaultPlaybackRate = rate
        film.playbackRate = rate
        syncSpeed()
        if (film.ended || film.paused) playClip()
      }
    }
    film.onerror = () => {
      error.textContent = 'Das Video konnte nicht laden. Öffne das Original auf Pexels.'
    }
    film.onplaying = () => {
      error.textContent = ''
    }
    film.muted = true
    film.src = 'https://videos.pexels.com/video-files/32210388/13737627_2560_1440_24fps.mp4'
    playClip()
    dialog.addEventListener(
      'close',
      () => {
        film.loop = false
        film.pause()
        film.removeAttribute('src')
      },
      { once: true },
    )
  }

  // Lokale Dateien haben keinen HTTP-Referrer für den YouTube-Player.
  if (/^https?:$/.test(location.protocol)) {
    for (const link of all('a[data-match]')) {
      const title = link.querySelector('strong').textContent
      const button = document.createElement('button')
      button.type = 'button'
      button.dataset.match = link.dataset.match
      button.setAttribute('aria-haspopup', 'dialog')
      button.setAttribute('aria-label', title + ' · Video abspielen')
      button.append(...link.childNodes)
      const action = button.querySelector('i')
      action.textContent = 'Abspielen'
      action.removeAttribute('data-icon')
      link.replaceWith(button)
      button.onclick = () => {
        modal(
          title,
          '<div class="gamePlayer"></div><p class="videoCredit">Original von Premier Padel · </p>',
          true,
        )
        const player = frame(
          title + ' · Premier Padel',
          'https://www.youtube-nocookie.com/embed/' +
            button.dataset.match +
            '?playsinline=1&rel=0&autoplay=1',
        )
        if (link.hasAttribute('data-portrait')) player.classList.add('portrait')
        $('.gamePlayer').append(player)
        link.removeAttribute('data-match')
        link.textContent = 'Auf YouTube öffnen'
        link.className = 'under'
        $('.videoCredit').append(link)
      }
    }
  }

  // Stummer Hochformat-Schnitt. Die Medienzeit steuert die Typografie auch beim Spulen.
  const clips = [
    {
      el: $('#filmVideo'),
      src: 'https://videos.pexels.com/video-files/34445213/14595186_1440_2560_60fps.mp4',
      offset: 0,
    },
    {
      el: $('#filmSunset'),
      src: 'https://videos.pexels.com/video-files/34445207/14595301_1440_2560_60fps.mp4',
      offset: 6,
    },
  ]
  const stage = $('#filmStage')
  const toggle = $('#filmPlay')
  const seek = $('#filmSeek')
  const playButton = $('#filmStart')
  const controls = $('#filmControls')
  const status = $('.movieStatus')
  const full = $('#filmExpand')
  const length = Number(seek.max)
  const copy = $('#titles')
  let active = clips[0]
  let playing = false
  let initiated = false
  let finish = false
  let serial = 0
  let monitor = 0
  const stamp = (seconds) => '0:' + String(Math.floor(seconds)).padStart(2, '0')
  function display(at) {
    seek.value = at
    seek.setAttribute('aria-valuetext', Math.floor(at) + ' von 18 Sekunden')
    $('#filmTimer').textContent = stamp(at)
    const phase = at < 2.8 ? 'entry' : at < 6 ? 'rally' : at < 8.5 ? 'turn' : at < 15 ? 'rally' : 'end'
    if (copy.dataset.phase === phase) return
    copy.dataset.phase = phase
    copy.innerHTML = {
      entry: '<span>Feierabend.</span>',
      turn: '<span>Noch ein <em>Ball?</em></span>',
      rally: '',
      end: '<span>W1 Padel<br><em>Wissing</em></span><small>Bei Geiselhöring</small>',
    }[phase]
  }
  function state(on) {
    playing = on
    toggle.setAttribute('aria-label', on ? 'Film pausieren' : 'Film fortsetzen')
    toggle.innerHTML = icon(on ? 'pause' : 'play')
  }
  function pause() {
    serial++
    clearTimeout(monitor)
    state(false)
    for (const clip of clips) if (!clip.el.paused) clip.el.pause()
    status.textContent = ''
  }
  function broken() {
    pause()
    initiated = false
    finish = false
    stage.classList.remove('showVideo')
    playButton.hidden = false
    $('#filmButton').textContent = 'Erneut versuchen'
    controls.hidden = true
    status.textContent = 'Der Film konnte nicht laden. Die beiden Originale sind unten verlinkt.'
  }
  function buffering() {
    clearTimeout(monitor)
    status.textContent = 'Film lädt …'
    monitor = setTimeout(() => {
      if (playing && active.el.readyState < 3) broken()
    }, 18000)
  }
  async function play() {
    const id = ++serial
    const video = active.el
    if (video.error) return broken()
    playButton.hidden = true
    controls.hidden = false
    state(true)
    if (video.readyState < 3) buffering()
    try {
      await video.play()
    } catch (error) {
      if (id !== serial) return
      if (error.name === 'NotAllowedError') {
        pause()
        status.textContent = 'Tippe auf Wiedergabe, um den Film fortzusetzen.'
      } else broken()
    }
  }
  function setTime(position, resume) {
    const at = Math.min(length, Math.max(0, position))
    const next = at < clips[1].offset ? clips[0] : clips[1]
    if (next !== active) {
      pause()
      active.el.hidden = true
      active = next
      active.el.hidden = false
    }
    active.el.currentTime = at - active.offset
    display(at)
    if (resume) play()
  }
  function advance() {
    if (active === clips[0]) {
      setTime(6, playing)
    } else {
      pause()
      display(length)
      finish = true
      controls.hidden = true
      playButton.hidden = false
      $('#filmButton').textContent = 'Noch einmal'
      if (stage.contains(document.activeElement)) playButton.focus({ preventScroll: true })
    }
  }
  for (const clip of clips) {
    const video = clip.el
    video.onplaying = () => {
      if (clip !== active || !playing) {
        video.pause()
        return
      }
      status.textContent = ''
      clearTimeout(monitor)
      stage.classList.add('showVideo')
    }
    video.onwaiting = () => {
      if (clip === active && playing) buffering()
    }
    video.ontimeupdate = () => {
      if (clip !== active || finish || !initiated) return
      const time = video.currentTime + clip.offset
      if (time >= (clip === clips[0] ? clips[1].offset : length) && playing) advance()
      else display(time)
    }
    video.onended = () => {
      if (clip === active && playing) advance()
    }
    video.onerror = () => {
      if (initiated && clip === active) broken()
    }
  }
  playButton.onclick = () => {
    if (!initiated) {
      for (const clip of clips) {
        clip.el.muted = true
        clip.el.preload = clip === clips[0] ? 'auto' : 'metadata'
        clip.el.src = clip.src
      }
      initiated = true
    }
    finish = false
    setTime(0, true)
    toggle.focus({ preventScroll: true })
  }
  toggle.onclick = () => (playing ? pause() : play())
  seek.oninput = () => setTime(Math.min(length - 0.1, Number(seek.value)), playing)
  if (!stage.requestFullscreen) full.hidden = true
  full.onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await stage.requestFullscreen()
    } catch {
      full.hidden = true
    }
  }
  document.addEventListener('fullscreenchange', () => {
    full.setAttribute('aria-label', document.fullscreenElement ? 'Vollbild verlassen' : 'Vollbild')
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && playing) pause()
  })
  const stop = (key) => {
    if (key !== 'film' && playing) pause()
    if (key !== 'baustelle' && !closePost.hidden) hidePost()
    if (dialog.open && dialog.querySelector('.gamePlayer')) dialog.close()
  }
  window.addEventListener('pagehide', () => stop(''))
  return stop
}







const $ = (s) => document.querySelector(s)
const all = (s) => [...document.querySelectorAll(s)]
const escapeHTML = (s) =>
  String(s ?? '').replace(
    /[<>"'&]/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[c],
  )
const paths = {
  diagonal: 'M6 18 18 6M6 6h12v12',
  arrow: 'M3 12h18M14 5l7 7-7 7',
  down: 'M12 3v18m-7-7 7 7 7-7',
  back: 'M21 12H3m7-7-7 7 7 7',
  pair: 'M11 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0zm-9 13v-2a5.5 5.5 0 0 1 11 0v2m1-16a3.5 3.5 0 1 1 0 6.8M16 13a5 5 0 0 1 5 5v2',
  ball: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0zM2.4 9.5a8.6 8.6 0 0 0 7.1-7.1m12.1 12.1a8.6 8.6 0 0 0-7.1 7.1',
  prev: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  play: 'M7 4.5v15L19.5 12z',
  pause: 'M7 4v16M17 4v16',
  instagram:
    'M8 3h8a5 5 0 0 1 5 5v8a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5V8a5 5 0 0 1 5-5zM16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0zM17.5 6.5h.02',
  user: 'M16.2 7.3a4.2 4.2 0 1 1-8.4 0 4.2 4.2 0 1 1 8.4 0zM4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1',
  stopwatch: 'M20.5 14a8.5 8.5 0 1 1-17 0 8.5 8.5 0 1 1 17 0zM10 2h4M12 5V2m6 5 2-2m-8 9 2.5-3.5',
  expand: 'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0zM12 16v-5m0-3v-.2',
  build: 'M2 18h20v2H2zM4 18v-2a8 8 0 0 1 5-7.5m6 0a8 8 0 0 1 5 7.5v2M10 13l-1-8h6l-1 8',
  replay: 'M3 10a9 9 0 1 1 1 7M3 4v6h6',
  check: 'M5 12l5 5L20 6',
  chevron: 'M6 9l6 6 6-6',
  close: 'M6 6l12 12M6 18 18 6',
  menu: 'M3 7h18M3 16h18',
  calendar: 'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2zm2-3v6m10-6v6M3 11h18M7 15h.2M12 15h.2',
  court: 'M2 5h20v14H2zM12 4v16M6 5v14m12-14v14M6 12h12',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0zm-10-6v6l4 2',
  pin: 'M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 1 1 16 0zm-5 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0z',
}
const icon = (n) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[n]}"/></svg>`
all('[data-icon]').forEach((n) => (n.innerHTML = icon(n.dataset.icon)))
function menu(open) {
  $('#nav').classList.toggle('open', open)
  $('#menu').setAttribute('aria-expanded', open)
  $('#menu').setAttribute('aria-label', open ? 'Menü schließen' : 'Menü öffnen')
  $('#menu').innerHTML = icon(open ? 'close' : 'menu')
}
$('#menu').onclick = () => {
  const open = !$('#nav').classList.contains('open')
  menu(open)
  if (open) $('#nav a').focus({ preventScroll: true })
}
$('#nav').onclick = () => menu(false)
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('#nav').classList.contains('open')) {
    menu(false)
    $('#menu').focus()
  }
})

document.addEventListener(
  'click',
  (e) => {
    if ($('#nav').classList.contains('open') && !e.target.closest('#nav,#menu')) menu(false)
  },
  true,
)
document.addEventListener('focusin', (e) => {
  if ($('#nav').classList.contains('open') && !e.target.closest('#nav,#menu')) menu(false)
})
const embedded = new URLSearchParams(location.search).has('widget')
if (embedded) document.documentElement.classList.add('widget')
const local = location.protocol === 'file:' || document.documentElement.hasAttribute('data-demo')
let minLead = 0,
  mode = '',
  adminKey = '',
  first = '',
  day = '',
  last = '',
  pageStart = '',
  busy = [],
  period = 'all',
  autoPeriod = innerWidth <= 700,
  duration = 60,
  start = null,
  ready = false
const dialog = $('#modal')
const api = async (action, data = {}) => {
  if (local) return offline(action, data)
  const response = await fetch('api/' + action, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(adminKey && /^(admin|block|unblock)/.test(action) ? { Authorization: 'Bearer ' + adminKey } : {}),
    },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(18000),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Vorgang fehlgeschlagen.')
  return result
}
function error(e) {
  const box = dialog.open ? $('#modalError') : $('#calendarError')
  box.textContent =
    e.name === 'TypeError' || e.name === 'TimeoutError'
      ? 'Verbindung unterbrochen. Bitte versuche es erneut.'
      : e.message
}
function run(fn, el) {
  if (el) el.disabled = true
  $('#modalError').textContent = ''
  return Promise.resolve()
    .then(fn)
    .catch(error)
    .finally(() => {
      if (el) el.disabled = false
    })
}
function modal(title, html, wide = false) {
  menu(false)
  $('#modalTitle').textContent = title
  $('#content').innerHTML = html
  $('#modalError').textContent = ''
  dialog.classList.toggle('wide', wide)
  if (!dialog.open) {
    if (dialog.showModal) dialog.showModal()
    else dialog.setAttribute('open', '')
  }
  $('#close').focus({ preventScroll: true })
  dialog.scrollTop = 0
}
if (!dialog.close)
  dialog.close = () => {
    dialog.removeAttribute('open')
    dialog.onclose()
  }
$('#close').onclick = () => dialog.close()
dialog.onclick = (e) => {
  if (e.target === dialog) {
    const r = dialog.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close()
  }
}
dialog.onclose = () => {
  adminKey = ''
  $('#content').replaceChildren()
}
const stopMedia = initMedia({ $, all, icon, modal, dialog })
const site = initSite({ $, all, icon, embedded, menu, policy, euro, stopMedia })
initFeatures({ $, all, icon, dialog, modal, go: site.go })
const demo = () => mode !== 'live'
function feesTable(fees = policy.fees) {
  return `<div class="fees">
    <div>Ab 24 Std. vorher <b>${fees[0]} %</b></div>
    <div>12 bis unter 24 Std. <b>${fees[1]} %</b></div>
    <div>Unter 12 Std. <b>${fees[2]} %</b></div>
    <small>Gebühr in Prozent des Courtpreises. Stornieren ist bis zum Spielbeginn möglich. Du kannst nachweisen, dass kein oder ein wesentlich geringerer Schaden entstanden ist. Sagt W1 ab, erhältst du den vollen Preis zurück.</small>
    </div>`
}
$('#terms').onclick = () => modal('Stornobedingungen', feesTable())
$('#legal').onclick = () =>
  modal(
    'Impressum & Datenschutz',
    local
      ? '<p>Vorschau für W1 Padel in Wissing. Der Testkalender speichert Buchungen nur in diesem Browser. Bitte ausschließlich Beispieldaten verwenden. Es werden keine E-Mails verschickt und keine Zahlungen ausgelöst.</p><p>Erst wenn du einen Film oder Instagram-Beitrag öffnest, erhält der jeweilige Anbieter (Pexels, YouTube oder Instagram) Verbindungsdaten wie deine IP-Adresse. Das Hosting der Webvorschau erfolgt über GitHub Pages.</p><p>Die vollständigen Betreiberangaben und die Datenschutzerklärung für den Buchungsbetrieb stehen noch aus.</p><button class="under" id="reset">Lokale Testbuchungen zurücksetzen</button>'
      : '<p>Entwicklungsstand für W1 Padel in Wissing. Zur Buchung werden Name, E-Mail, Termin und Zahlungsstatus serverseitig verarbeitet. Testbetrieb nur mit Beispieldaten. Betreiberangaben und Datenschutzinformationen stehen noch aus.</p>',
  )
dialog.addEventListener('click', (e) => {
  if (e.target.id === 'reset' && local && confirm('Alle lokalen Testbuchungen und Sperren zurücksetzen?')) {
    store.set('demo', 'null')
    store.set('tokens-offline', '[]')
    dialog.close()
    refresh()
  }
})
const dayCount = () => (window.innerWidth <= 700 ? 4 : 7)
const fmtMonth = (d, month = 'long', year = 'numeric') =>
  new Date(d + 'T12:00Z').toLocaleDateString('de-DE', { timeZone: 'UTC', month, year })
function renderDays() {
  const n = dayCount()
  if (day < pageStart || day > shift(pageStart, n - 1)) pageStart = day
  if (pageStart > shift(last, 1 - n)) pageStart = shift(last, 1 - n)
  const end = shift(pageStart, n - 1)
  $('#month').textContent =
    pageStart.slice(0, 7) === end.slice(0, 7)
      ? fmtMonth(day)
      : fmtMonth(pageStart, 'short').split(' ')[0] + ' – ' + fmtMonth(end, 'short')
  $('#date').value = day
  $('#today').disabled = day === first
  $('#backDate').disabled = pageStart === first
  $('#forwardDate').disabled = end === last
  const focused = document.activeElement?.dataset.day
  $('#days').innerHTML = Array.from({ length: n }, (_, i) => {
    const date = shift(pageStart, i)
    const weekday =
      date === first
        ? 'Heute'
        : date === shift(first, 1)
          ? 'Morgen'
          : new Date(date + 'T12:00Z').toLocaleDateString('de-DE', {
              weekday: matchCompactDay() ? 'short' : 'long',
              timeZone: 'UTC',
            })
    return `<button data-day="${date}" aria-pressed="${day === date}" aria-label="${pretty(date, 'long')}">
      <span>${weekday}</span><strong>${date.slice(8)}.${date.slice(5, 7)}.</strong></button>`
  }).join('')
  if (focused) $('#days [aria-pressed=true]')?.focus({ preventScroll: true })
}
const matchCompactDay = () =>
  innerWidth < 480 || (innerWidth > 700 && innerWidth < 840) || (innerWidth >= 960 && innerWidth <= 1200)
const part = (m) => (m < 720 ? 'am' : m < 1020 ? 'pm' : 'eve')
const inPeriod = (m) => period === 'all' || period === part(m)
function allowed(min, date = day) {
  return (
    min + duration <= policy.close &&
    instant(date, min) > Date.now() + minLead &&
    !busy.some((r) => overlaps(r, { day: date, start: min, duration }))
  )
}
function nextAvailable() {
  for (let d = shift(day, 1); d <= last; d = shift(d, 1)) {
    for (let m = policy.open; m + duration <= policy.close; m += policy.step) {
      if (inPeriod(m) && allowed(m, d)) return { date: d, time: m }
    }
  }
}
function renderTimes() {
  if (start !== null && !allowed(start)) start = null
  all('[data-duration]').forEach((el) =>
    el.setAttribute('aria-pressed', Number(el.dataset.duration) === duration),
  )
  const counts = { all: 0, am: 0, pm: 0, eve: 0 }
  const slots = []
  for (let m = policy.open; m + duration <= policy.close; m += policy.step) {
    if (instant(day, m) <= Date.now() + minLead) continue
    const available = allowed(m)
    if (available) {
      counts[part(m)]++
      counts.all++
    }
    if (inPeriod(m)) slots.push({ m, available })
  }
  // Auf schmalen Displays zunächst nur den nächsten freien Tagesabschnitt zeigen.
  const current = start === null ? slots.find((slot) => slot.available)?.m : start
  const visiblePeriod = autoPeriod && innerWidth <= 700 && current != null ? part(current) : period
  all('[data-period]').forEach((el) => {
    const name = el.dataset.period
    el.setAttribute('aria-pressed', name === visiblePeriod)
    el.querySelector('small').textContent = counts[name] + ' frei'
  })
  const free = counts[visiblePeriod]
  $('#freeCount').textContent =
    pretty(day) + ' · ' + free + (free === 1 ? ' freie Startzeit' : ' freie Startzeiten')
  const showBusy = $('#showBusy').checked
  const html = slots
    .map(({ m, available }) => {
      const hidden = (visiblePeriod !== 'all' && part(m) !== visiblePeriod) || (!available && !showBusy)
      return `<button data-time="${m}" aria-label="${clock(m)} bis ${clock(m + duration)} Uhr${available ? '' : ', belegt'}" aria-pressed="${start === m}" ${hidden ? 'hidden' : ''} ${available ? '' : 'disabled'}>${clock(m)}</button>`
    })
    .join('')
  $('#times').hidden = !free && !showBusy
  $('#noTimes').hidden = free > 0
  if (!free) {
    const suggestion = nextAvailable()
    $('#noTimes span').textContent =
      period === 'all'
        ? 'An diesem Tag ist keine passende Startzeit mehr frei.'
        : 'In diesem Zeitraum ist keine Startzeit mehr frei.'
    $('#suggest').hidden = !suggestion && period === 'all'
    $('#suggest').textContent = suggestion
      ? 'Nächste freie Zeit am ' + pretty(suggestion.date) + ' um ' + clock(suggestion.time) + ' Uhr'
      : 'Alle Startzeiten anzeigen'
    $('#suggest').onclick = () => {
      if (suggestion) {
        selectDay(suggestion.date)
        $(`[data-time="${suggestion.time}"]:enabled`)?.click()
      } else $('[data-period=all]').click()
    }
  }
  const focused = document.activeElement?.dataset.time
  $('#times').innerHTML = html
  const visible = all('#times button:not([hidden])').length
  // Kurze Abschnitte gleichmäßig verteilen, damit kein einzelner Termin übrig bleibt.
  const rows = Math.max(1, Math.ceil(visible / 7))
  $('#times').dataset.columns = String(Math.max(4, Math.ceil(visible / rows)))
  $('#times').setAttribute('aria-busy', 'false')
  if (focused) $(`[data-time="${focused}"]:not([hidden])`)?.focus({ preventScroll: true })
  updateSummary()
}
function updateSummary() {
  const chosen = start !== null
  const price = policy.prices[duration]
  $('#dayLabel').textContent = pretty(day)
  $('#durationLabel').textContent = duration + ' Minuten'
  $('#timeLabel').textContent = chosen
    ? clock(start) + '–' + clock(start + duration) + ' Uhr'
    : 'Startzeit wählen'
  $('#cost').textContent = euro(price)
  $('#splitPrice').textContent = euro(Math.round(price / 4)) + ' pro Person zu viert'
  $('#proceed').disabled = !chosen || !ready
  $('#proceed').textContent = window.innerWidth <= 700 ? 'Weiter' : 'Weiter zur Buchung'
  $('.summary').classList.toggle('ready', chosen)
}
function selectDay(d, newPage = false) {
  if (!ready || d < first || d > last || !d) return
  day = d
  start = null
  if (newPage) pageStart = d
  $('#calendarError').textContent = ''
  renderDays()
  renderTimes()
}
$('#date').onchange = (e) => {
  const value = e.target.value
  if (!value || value < first || value > last) {
    e.target.value = day
    return
  }
  selectDay(value, true)
}
$('#date').onclick = (e) => {
  if (e.target.showPicker) {
    try {
      e.target.showPicker()
      e.preventDefault()
    } catch {}
  }
}
$('#days').onclick = (e) => {
  const btn = e.target.closest('button')
  if (btn) {
    selectDay(btn.dataset.day)
    $('#days [aria-pressed=true]')?.focus({ preventScroll: true })
  }
}
$('#today').onclick = () => selectDay(first, true)
$('#backDate').onclick = () =>
  selectDay(shift(pageStart, -dayCount()) < first ? first : shift(pageStart, -dayCount()), true)
$('#forwardDate').onclick = () => selectDay(shift(pageStart, dayCount()), true)
all('[data-duration]').forEach(
  (el) =>
    (el.onclick = () => {
      if (!ready) return
      const old = start
      duration = Number(el.dataset.duration)
      renderTimes()
      $('#calendarError').textContent =
        old !== null && start === null ? 'Für diese Spieldauer brauchst du eine andere Startzeit.' : ''
    }),
)
all('[data-period]').forEach(
  (el) =>
    (el.onclick = () => {
      if (!ready) return
      autoPeriod = false
      period = el.dataset.period
      $('#calendarError').textContent = ''
      renderTimes()
    }),
)
$('#showBusy').onchange = () => {
  if (ready) renderTimes()
}
$('#times').onclick = (e) => {
  const btn = e.target.closest('button')
  if (!btn || btn.disabled || btn.hidden || !ready) return
  start = Number(btn.dataset.time)
  $('#calendarError').textContent = ''
  all('#times button').forEach((b) => b.setAttribute('aria-pressed', b === btn))
  updateSummary()
  const summary = $('.summary').getBoundingClientRect()
  if (innerWidth <= 700 && btn.getBoundingClientRect().bottom > summary.top)
    btn.scrollIntoView({ block: 'center' })
  if (summary.bottom > innerHeight && innerWidth > 700) $('#proceed').scrollIntoView({ block: 'nearest' })
}
let layout = [dayCount(), matchCompactDay()].join('/')
window.addEventListener('resize', () => {
  if (!ready) return
  const next = [dayCount(), matchCompactDay()].join('/')
  if (layout !== next) {
    layout = next
    renderDays()
    renderTimes()
  }
  updateSummary()
})
let sequence = 0,
  previous = ''
async function refresh(force = false) {
  const revision = ++sequence
  try {
    const data = await api('info')
    if (revision !== sequence) return
    const fingerprint = JSON.stringify(data) + Math.floor(Date.now() / 60000)
    if (!force && ready && previous === fingerprint) return
    previous = fingerprint
    const wasReady = ready,
      oldStart = start,
      oldFirst = first
    ready = true
    mode = data.mode
    minLead = (data.minLead || 0) * 60000
    Object.assign(policy, data.policy)
    first = data.today
    last = shift(first, policy.ahead)
    busy = data.busy
    if (!day || day < first) {
      day = first
      start = null
      if (instant(first, policy.close - duration) <= Date.now() + minLead) day = shift(first, 1)
      pageStart = first
    }
    $('#date').min = first
    $('#date').max = last
    $('#notice').hidden = !demo()
    $('#mode').innerHTML =
      icon('info') +
      (demo()
        ? 'Beispielpreise für den ganzen Court'
        : 'Inkl. MwSt. · ' + data.minLead + ' Min. Buchungsvorlauf')
    $('#feeTable').innerHTML = feesTable()
    $('#hours').textContent =
      'Geplant täglich von ' + clock(policy.open) + ' bis ' + clock(policy.close) + ' Uhr'
    $('#prices').textContent = demo() ? 'Beispielpreise für die Vorschau' : 'Preise inkl. MwSt.'
    site.updatePrices(demo())
    for (const length of [60, 90]) {
      $('[data-price="' + length + '"]').textContent = euro(policy.prices[length])
      $('[data-share="' + length + '"]').textContent = euro(Math.round(policy.prices[length] / 4))
    }
    if (!wasReady || force || $('#date').value !== day || oldFirst !== first) {
      if (pageStart < first) pageStart = first
      renderDays()
    }
    renderTimes()
    $('#calendarError').textContent =
      oldStart !== null && start === null ? 'Die gewählte Zeit ist nicht mehr frei. Bitte wähle neu.' : ''
  } catch (e) {
    if (revision !== sequence) return
    ready = false
    $('#times').replaceChildren()
    $('#noTimes').hidden = true
    $('#times').setAttribute('aria-busy', 'false')
    $('#mode').textContent = 'Verbindung unterbrochen'
    $('#proceed').disabled = true
    $('#calendarError').textContent = local
      ? 'Öffne W1-Padel.html direkt im Browser, um die Testbuchung zu nutzen.'
      : 'Der Kalender ist gerade nicht erreichbar. Die Verbindung wird automatisch erneut aufgebaut.'
    if (local) $('#mode').textContent = 'Testkalender nicht verfügbar'
  }
}
function savedTokens() {
  try {
    const tokens = JSON.parse(store.get('tokens-' + mode) || '[]')
    return Array.isArray(tokens) ? tokens.filter((t) => typeof t === 'string').slice(0, 25) : []
  } catch {
    return []
  }
}
function remember(token) {
  const key = 'tokens-' + mode
  const tokens = savedTokens().filter((t) => t !== token)
  store.set(key, JSON.stringify([token, ...tokens].slice(0, 25)))
}
const entry = (r) =>
  `<div class="ticket"><strong>${summary(r)}</strong><small>Indoor-Court · ${r.duration} Min. · ${euro(r.amount)}</small></div>`
const stateName = {
  paid: 'Bestätigt',
  blocked: 'Gesperrt',
  pending: 'Zahlung offen',
  refunding: 'Erstattung läuft',
  cancelled: 'Storniert',
  expired: 'Abgelaufen',
  failed: 'Erstattung prüfen',
}
function checkout() {
  if (!ready || start === null || !allowed(start)) return refresh(true)
  const slot = { day, duration, start, amount: policy.prices[duration] }
  const simulated = local || mode === 'demo'
  modal(
    'Deine Buchung',
    `${entry(slot)}
    ${demo() ? '<p class="notice">Testbuchung ohne Abbuchung. Bitte nur Beispieldaten verwenden.</p>' : ''}
    <div class="formTitle"><h3>Deine Angaben</h3>${simulated ? '<button id="sample" class="under">Beispieldaten einsetzen</button>' : ''}</div>
    <form id="checkout">
      <label>Name<input name="name" autocomplete="name" placeholder="Max Muster" minlength="2" maxlength="100" required></label>
      <label>E-Mail-Adresse<input type="email" name="email" autocomplete="email" placeholder="max@example.com" maxlength="254" required></label>
      ${
        simulated
          ? `<h3>Zahlungsart testen</h3><div class="payment">${['Karte', 'Apple Pay', 'Google Pay'].map((m, i) => `<label class="choice"><input name="payment" type="radio" value="${m}" ${i ? '' : 'checked'}>${m}</label>`).join('')}</div>`
          : '<small>Sicher bezahlen mit Stripe · Karte, Apple Pay oder Google Pay je nach Gerät.</small>'
      }
      <details><summary>Stornobedingungen</summary>${feesTable()}</details>
      <small>Bei Stornierung jetzt fallen ${euro(quote(slot).fee)} an.</small>
      <button class="primary" type="submit">${simulated ? 'Testbuchung abschließen' : 'Weiter zu Stripe'} · ${euro(slot.amount)}</button>
    </form>`,
  )
  if (simulated)
    $('#sample').onclick = () => {
      const fields = $('#checkout').elements
      fields.name.value = 'Alex Muster'
      fields.email.value = 'alex@example.org'
    }
  $('#checkout').onsubmit = (e) => {
    e.preventDefault()
    const form = e.currentTarget,
      fields = Object.fromEntries(new FormData(form))
    run(async () => {
      const result = await api('book', {
        day: slot.day,
        start: slot.start,
        duration: slot.duration,
        name: fields.name.trim(),
        email: fields.email.trim(),
      })
      remember(result.token)
      if (result.url) {
        if (embedded) window.top.location.href = result.url
        else location.assign(result.url)
        return
      }
      start = null
      await refresh(true)
      await confirmation(result.token, fields.payment)
    }, form.querySelector('button'))
  }
}
$('#proceed').onclick = checkout
// Die Kalenderdatei enthält weder den Stornolink noch persönliche Daten.
function calendarFile(r) {
  const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z'
  const start = instant(r.day, r.start)
  const content = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//W1 Padel//Wissing//DE',
    'BEGIN:VEVENT',
    'UID:w1-' + start + '-' + r.duration + '@w1.invalid',
    'DTSTAMP:' + stamp(Date.now()),
    'DTSTART:' + stamp(start),
    'DTEND:' + stamp(start + 60000 * r.duration),
    'SUMMARY:' + (demo() ? 'Testbuchung – ' : '') + 'W1 Padel',
    'LOCATION:Wissing bei Geiselhöring',
    ...(demo() ? ['DESCRIPTION:Nur eine Vorschau. Kein gebuchter Court.', 'TRANSP:TRANSPARENT'] : []),
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')
  return `<a class="saveMatch" download="W1-Padel-${r.day}.ics" href="data:text/calendar;charset=utf-8,${encodeURIComponent(content)}">${icon('calendar')} Im Kalender speichern</a>`
}
async function confirmation(token, payment) {
  const booking = await api('lookup', { token })
  if (booking.state !== 'paid') return myBookings()
  modal(
    demo() ? 'Testbuchung bestätigt' : 'Court gebucht!',
    `<p class="success">${icon('check')}${demo() ? 'Der Termin ist im Testkalender reserviert.' : 'Wir sehen uns in Wissing!'}</p>
    ${entry(booking)}<p>${local || mode === 'demo' ? escapeHTML(payment || 'Zahlung') + ' simuliert. Kein Geld abgebucht, keine E-Mail verschickt.' : 'Deine Bestätigung wird per E-Mail verschickt.'}</p>
    ${calendarFile(booking)}<small>Unter „Meine Buchungen“ kannst du deine Spielzeit verwalten.</small><button class="primary" id="manage">Meine Buchungen</button>`,
  )
  $('#manage').onclick = () => run(myBookings)
}
async function myBookings() {
  const tokens = savedTokens()
  const rows = (
    await Promise.all(
      tokens.map(async (token) => {
        try {
          return { ...(await api('lookup', { token })), token }
        } catch (e) {
          if (e.message === 'Keine Buchung gefunden.') return null
          throw e
        }
      }),
    )
  ).filter(Boolean)
  modal(
    'Meine Buchungen',
    `<small>Buchungen auf diesem Gerät${demo() ? ' · Testbetrieb' : ''}</small>
    ${
      rows
        .map(
          (
            r,
            i,
          ) => `<div class="ticket"><strong>${summary(r)}</strong><small>${stateName[r.state]} · ${euro(r.amount)} ${r.refund != null && ['cancelled', 'refunding'].includes(r.state) ? '· Erstattung ' + euro(r.refund) : ''}</small>
    <div class="ticketActions">${r.state === 'paid' && r.canCancel ? calendarFile(r) : ''}${r.state === 'paid' && r.canCancel ? `<button data-cancel="${i}" class="danger">Stornieren</button>` : ''}
    ${r.state === 'pending' ? `<button class="under" data-abort="${i}">Zahlung abbrechen</button>` : ''}</div></div>`,
        )
        .join('') || '<p>Du hast auf diesem Gerät noch keine Buchungen.</p>'
    }
    ${rows.some((r) => r.state === 'pending') ? '<p>Die Zahlung ist noch nicht bestätigt. Bitte aktualisiere nach der Zahlung die Übersicht.</p><button class="under" id="again">Aktualisieren</button>' : ''}
    <a class="primary" id="new" href="#buchen">Court buchen</a>`,
  )
  $('#new').onclick = () => dialog.close()
  if ($('#again')) $('#again').onclick = () => run(myBookings)
  all('[data-cancel]').forEach((btn) => (btn.onclick = () => cancelPrompt(rows[btn.dataset.cancel], false)))
  all('[data-abort]').forEach(
    (btn) =>
      (btn.onclick = () =>
        run(async () => {
          await api('abort', { token: rows[btn.dataset.abort].token })
          await refresh(true)
          await myBookings()
        }, btn)),
  )
}
$('#mine').onclick = () => run(myBookings)
function cancelPrompt(r, admin) {
  const calc = admin ? quote(r, true) : r
  modal(
    'Buchung stornieren?',
    `${entry(r)}
    ${admin ? '<p>Bei einer Absage durch W1 wird der gesamte Betrag erstattet.</p>' : feesTable(r.fees)}
    <div class="split">Stornogebühr (${calc.percent} %) <span>${euro(calc.fee)}</span></div>
    <div class="split"><strong>Erstattung</strong><strong>${euro(calc.refund)}</strong></div>
    ${demo() ? '<small>Simulation ohne Geldbewegung</small>' : ''}
    <button class="primary danger" id="cancelYes">Jetzt stornieren</button><button class="primary" id="cancelNo">Buchung behalten</button>`,
  )
  const back = admin ? adminView : myBookings
  $('#cancelNo').onclick = () => run(back)
  $('#cancelYes').onclick = (e) =>
    run(async () => {
      const result = await api(admin ? 'adminCancel' : 'cancel', {
        id: r.id,
        token: r.token,
        refund: calc.refund,
      })
      await refresh(true)
      modal(
        result.pending ? 'Erstattung läuft' : 'Buchung storniert',
        `<p>${summary(r)}</p><p>${demo() ? 'Simulierte Erstattung' : 'Erstattung auf das ursprüngliche Zahlungsmittel'} · <strong>${euro(calc.refund)}</strong></p><button class="primary" id="done">Zur Übersicht</button>`,
      )
      $('#done').onclick = () => run(back)
    }, e.currentTarget)
}

let adminDay = '',
  adminFilter = ''
function adminLogin() {
  adminDay = day
  adminFilter = ''
  if (local) return run(adminView)
  modal(
    'Verwaltung',
    `<form id="login"><label>Admin-Schlüssel<input type="password" name="key" autocomplete="current-password" required></label><button class="primary">Anmelden</button></form>`,
  )
  $('#login').onsubmit = (e) => {
    e.preventDefault()
    adminKey = e.currentTarget.elements.key.value
    run(adminView)
  }
}
function timeOptions(begin, end, selected) {
  let html = ''
  for (let m = begin; m <= end; m += policy.step)
    html += `<option value="${m}" ${m === selected ? 'selected' : ''}>${clock(m)}</option>`
  return html
}
async function adminView() {
  const { rows } = await api('adminList')
  const filtered = rows.filter((r) => !adminFilter || r.day === adminFilter)
  const paid = filtered.filter((r) => ['paid', 'cancelled', 'refunding', 'failed'].includes(r.state))
  const gross = paid.reduce((sum, r) => sum + r.amount, 0)
  const refunded = paid.filter((r) => r.state === 'cancelled').reduce((sum, r) => sum + r.refund, 0)
  modal(
    'Verwaltung',
    `<small>${demo() ? 'Testbetrieb · ' : ''}W1 Padel · ${adminFilter ? pretty(adminFilter) : 'Alle Termine'}</small>
    <div class="row metrics">
      <div><small>Buchungen</small><strong>${paid.filter((r) => r.state === 'paid').length}</strong></div>
      <div><small>Erstattet</small><strong>${euro(refunded)}</strong></div>
      <div><small>Umsatz</small><strong>${euro(gross - refunded)}</strong></div>
    </div>
    <h3>Court sperren</h3>
    <form id="blocking">
      <div class="row">
        <label>Tag<input type="date" name="day" min="${first}" max="${last}" value="${adminDay}" required></label>
        <label>Von<select name="start">${timeOptions(policy.open, policy.close - 30, policy.open)}</select></label>
        <label>Bis<select name="end">${timeOptions(policy.open + 30, policy.close, policy.open + 60)}</select></label>
      </div>
      <button class="primary">Zeit sperren</button>
    </form>
    <div class="split"><h3>Buchungen & Sperren</h3>
      <label>Nach Tag filtern<input id="filter" type="date" value="${adminFilter}"></label>
      ${adminFilter ? '<button class="under" id="clear">Alle zeigen</button>' : ''}</div>
    ${
      filtered
        .map(
          (r, i) => `<div class="ticket"><strong>${summary(r)}</strong>
      <div>${escapeHTML(r.name)} ${r.email ? '· ' + escapeHTML(r.email) : ''}</div>
      <small>${stateName[r.state]} ${r.amount ? ' · ' + euro(r.amount) : ''}${r.refund != null ? ' · Erstattung ' + euro(r.refund) : ''}${r.mailError ? ' · Mailversand prüfen' : ''}</small>
      ${r.state === 'blocked' ? `<button class="under" data-unlock="${i}">Freigeben</button>` : r.state === 'paid' ? `<button class="danger" data-refund="${i}">Stornieren & voll erstatten</button>` : ''}</div>`,
        )
        .join('') || '<p>Keine Termine vorhanden.</p>'
    }`,
    true,
  )
  const form = $('#blocking')
  form.elements.start.onchange = () => {
    const begin = Number(form.elements.start.value)
    form.elements.end.innerHTML = timeOptions(begin + 30, policy.close, Math.min(begin + 60, policy.close))
  }
  form.onsubmit = (e) => {
    e.preventDefault()
    const { day, start, end } = Object.fromEntries(new FormData(form))
    run(async () => {
      await api('block', { day, start: Number(start), duration: Number(end) - Number(start) })
      adminFilter = adminDay = day
      await refresh(true)
      await adminView()
    }, form.querySelector('button'))
  }
  $('#filter').onchange = (e) => {
    adminFilter = e.target.value
    run(adminView)
  }
  if ($('#clear'))
    $('#clear').onclick = () => {
      adminFilter = ''
      run(adminView)
    }
  all('[data-unlock]').forEach(
    (btn) =>
      (btn.onclick = () =>
        run(async () => {
          await api('unblock', { id: filtered[btn.dataset.unlock].id })
          await refresh(true)
          await adminView()
        }, btn)),
  )
  all('[data-refund]').forEach(
    (btn) => (btn.onclick = () => cancelPrompt(filtered[btn.dataset.refund], true)),
  )
}
$('#admin').onclick = adminLogin
async function init() {
  const token = location.hash.match(/^#buchung=([A-Za-z0-9._-]+)$/)?.[1]
  if (token) history.replaceState(null, '', location.pathname + location.search)
  await refresh(true)
  if (embedded && window.parent !== window && 'ResizeObserver' in window) {
    new ResizeObserver(() =>
      window.parent.postMessage({ type: 'w1-height', height: document.body.offsetHeight }, location.origin),
    ).observe(document.body)
  }
  if (ready && token) {
    remember(token)
    await myBookings()
  }
  if (ready && location.hash === '#verwaltung') adminLogin()
  setInterval(() => {
    if (!document.hidden) refresh()
  }, 12000)
  window.addEventListener('focus', () => refresh())
  window.addEventListener('storage', () => refresh())
  if (!local && 'EventSource' in window) {
    const events = new EventSource('api/live')
    events.onmessage = () => refresh()
  }
}
document.documentElement.classList.add('interactive')
run(init)

})();
