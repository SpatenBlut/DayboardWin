'use strict'

const $ = (id) => document.getElementById(id)

const el = (tag, className, text) => {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  return node
}

const fmtTime = (d) => d.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' })
const fmtShortDate = (d) => d.toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit' })

const startOfDay = (d) => {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}

function dayLabel (date) {
  const diff = Math.round((startOfDay(date) - startOfDay(new Date())) / 864e5)
  const name = date.toLocaleDateString('de-CH', { weekday: 'long', day: '2-digit', month: 'short' })
  if (diff === 0) return `Heute · ${name}`
  if (diff === 1) return `Morgen · ${name}`
  return name
}

// „vor 3 Std.“, „vor 5 Tagen“ – für die letzte Aktivität eines Tickets.
const relativeFmt = new Intl.RelativeTimeFormat('de-CH', { numeric: 'always', style: 'short' })
const RELATIVE_UNITS = [
  ['year', 31_536_000], ['month', 2_592_000], ['week', 604_800],
  ['day', 86_400], ['hour', 3600], ['minute', 60]
]

function relativeTime (date) {
  const seconds = (date.getTime() - Date.now()) / 1000
  const abs = Math.abs(seconds)
  if (abs < 60) return 'gerade eben'
  for (const [unit, size] of RELATIVE_UNITS) {
    if (abs >= size) return relativeFmt.format(Math.round(seconds / size), unit)
  }
  return ''
}

let config = null
let todos = []
let ticketStatus = {}
let refreshTimer = null
let clockTimer = null

// Eigene Dringlichkeit für Todos
const TODO_PRIOS = ['low', 'mid', 'high']
const PRIO_LABEL = { low: 'Nicht dringend', mid: 'Dringend', high: 'Sehr dringend' }

const ICON_PLUS = '<svg width="9" height="9" viewBox="0 0 9 9" aria-hidden="true"><path d="M4.5 .8v7.4M.8 4.5h7.4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" fill="none"/></svg>'
const ICON_X = '<svg width="9" height="9" viewBox="0 0 9 9" aria-hidden="true"><path d="M1.2 1.2l6.6 6.6M7.8 1.2L1.2 7.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" fill="none"/></svg>'
const ICON_CHECK = '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M1.8 5.2l2.2 2.2 4.2-4.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>'

const ICON_USER = '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="3.2" r="2" stroke="currentColor" stroke-width="1.2" fill="none"/><path d="M1.2 9.2c.5-1.9 2-2.9 3.8-2.9s3.3 1 3.8 2.9" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" fill="none"/></svg>'

// Eigener Bearbeitungsstatus für Tickets – in den Einstellungen pflegbar.
// Ein Ticket speichert nur die ID; ist der Status inzwischen gelöscht, bleibt
// der Eintrag unangetastet und die Karte zeigt „?“.
const ownStatuses = () => (Array.isArray(config.ownStatuses) ? config.ownStatuses : [])
const statusDef = (id) => ownStatuses().find((s) => s.id === id) || null
const noteTemplates = () => (Array.isArray(config.noteTemplates) ? config.noteTemplates : [])

const HEX_COLOR = /^#[0-9a-f]{6}$/i
const validColor = (value, fallback = '#8b909b') => (HEX_COLOR.test(value || '') ? value : fallback)

/** Farbpunkt; die Farbe kommt als CSS-Variable, damit das CSS sie verwenden kann. */
function swatch (color) {
  const dot = el('span', `swatch${color ? '' : ' none'}`)
  if (color) dot.style.setProperty('--st-color', color)
  return dot
}

// Jira-Prioritäten auf drei Farbstufen abbilden
function prioClass (priority) {
  if (/^(highest|blocker|critical|high)$/i.test(priority)) return 'p-high'
  if (/^(medium|normal)$/i.test(priority)) return 'p-mid'
  if (/^(low|lowest|minor|trivial)$/i.test(priority)) return 'p-low'
  return ''
}

// Feinere Abstufung als die Farbe – nur zum Sortieren.
const PRIO_ORDER = [
  [/^(highest|blocker)$/i, 0],
  [/^(high|critical)$/i, 1],
  [/^(medium|normal|major)$/i, 2],
  [/^(low|minor)$/i, 3],
  [/^(lowest|trivial)$/i, 4]
]

function prioRank (priority) {
  for (const [pattern, rank] of PRIO_ORDER) {
    if (pattern.test(priority || '')) return rank
  }
  return 5 // unbekannt oder leer ganz nach hinten
}

// Innerhalb einer Dringlichkeit: erst die Stati vor den Unmarkierten (in der
// Reihenfolge der Einstellungen), dann noch nicht Eingeordnetes, zuletzt die
// Stati mit „hinten einsortieren“ (z. B. Warten). Unbekannte wie unmarkiert.
function statusRank (key) {
  const list = ownStatuses()
  const index = list.findIndex((s) => s.id === entryOf(key).status)
  if (index < 0) return 1000
  return (list[index].sortLast ? 2000 : 0) + index
}

// Jüngere Aktivität zuerst; Tickets ohne Datum ganz nach hinten.
const recencyRank = (updated) => {
  const t = updated ? Date.parse(updated) : NaN
  return Number.isFinite(t) ? -t : Number.POSITIVE_INFINITY
}

/**
 * Erst nach Jira-Dringlichkeit, innerhalb davon nach eigenem Status, zuletzt
 * nach der letzten Aktualisierung in Jira – das Jüngste zuoberst. Bei
 * Gleichstand bleibt die Reihenfolge der Queue (stabil).
 */
function sortIssues (issues) {
  return issues
    .map((issue, index) => ({ issue, index }))
    .sort((a, b) =>
      prioRank(a.issue.priority) - prioRank(b.issue.priority) ||
      statusRank(a.issue.key) - statusRank(b.issue.key) ||
      recencyRank(a.issue.updated) - recencyRank(b.issue.updated) ||
      a.index - b.index)
    .map((x) => x.issue)
}

/* ------------------------------------------------------------- rendering */

function renderState (container, state, message, onRetry) {
  container.replaceChildren()

  if (state === 'loading') {
    container.appendChild(el('div', 'empty', 'Lade …'))
    return
  }

  if (state === 'error') {
    const box = el('div', 'error', message)
    if (onRetry) {
      const btn = el('button', null, 'Erneut versuchen')
      btn.addEventListener('click', onRetry)
      box.appendChild(btn)
    }
    container.appendChild(box)
    return
  }

  container.appendChild(el('div', 'empty', message))
}

let lastEvents = []
let lastRange = null

/**
 * Zeigt alle Tage des eingestellten Zeitfensters mit Tagesüberschrift –
 * auch leere Tage, damit die Woche auf einen Blick lesbar bleibt.
 */
function renderMeetings (events, range) {
  lastEvents = events
  if (range) lastRange = range
  const box = $('meetings')
  $('count-meetings').textContent = events.length || ''

  const missingIcs = config.calendar.source === 'ics' && !config.calendar.icsUrl
  if (missingIcs) {
    renderState(box, 'empty', 'Kalender noch nicht verbunden – ICS-URL in den Einstellungen hinterlegen.')
    return
  }

  const days = []
  if (lastRange) {
    const cursor = startOfDay(new Date(lastRange.from))
    const end = new Date(lastRange.to)
    while (cursor <= end && days.length < 14) {
      days.push(new Date(cursor))
      cursor.setDate(cursor.getDate() + 1)
    }
  }

  box.replaceChildren()
  const now = new Date()
  const today = startOfDay(now).getTime()

  for (const day of days) {
    const key = day.getTime()
    const label = el('div', `day-label${key < today ? ' past' : ''}`, dayLabel(day))
    box.appendChild(label)

    const todays = events.filter((ev) => startOfDay(new Date(ev.start)).getTime() === key)
    if (!todays.length) {
      box.appendChild(el('div', 'day-empty', 'keine Termine'))
      continue
    }

    for (const ev of todays) {
      const start = new Date(ev.start)
      const end = new Date(ev.end)
      const running = now >= start && now < end
      const row = el('div', `meeting${running ? ' now' : ''}${end < now ? ' past' : ''}`)

      row.appendChild(el('div', 'meeting-time', ev.allDay ? 'ganztägig' : fmtTime(start)))

      const main = el('div', 'meeting-main')
      main.appendChild(el('div', 'meeting-title', ev.summary))

      const sub = [
        ev.allDay ? null : `${fmtTime(start)}–${fmtTime(end)}`,
        ev.location || null
      ].filter(Boolean).join('  ·  ')
      if (sub) main.appendChild(el('div', 'meeting-sub', sub))

      row.appendChild(main)
      if (running) row.appendChild(el('span', 'now-badge', 'jetzt'))
      box.appendChild(row)
    }
  }

  if (!days.length) renderState(box, 'empty', 'Keine Termine.')
}

let lastIssues = []

/**
 * Bis zur Kommentarfunktion stand pro Ticket nur der Status als Zeichenkette
 * in der Datei. Beim Laden auf { status, note } heben, damit bestehende
 * Einträge nicht verloren gehen.
 */
function normalizeTicketStatus (raw) {
  const out = {}
  for (const [key, value] of Object.entries(raw || {})) {
    if (typeof value === 'string') out[key] = { status: value, note: '' }
    else if (value && typeof value === 'object') {
      // Weitere Felder (z. B. noteColor) unverändert mitnehmen.
      out[key] = { ...value, status: value.status || null, note: value.note || '' }
    }
  }
  return out
}

/** Eintrag eines Tickets holen, ohne ihn versehentlich anzulegen. */
const entryOf = (key) => ticketStatus[key] || { status: null, note: '' }

/** Meldet einen fehlgeschlagenen Schreibvorgang sichtbar in der Titelzeile. */
function reportSaveResult (result, what) {
  const info = $('synced')
  if (result && result.ok === false) {
    info.textContent = `${what} NICHT gespeichert`
    info.classList.add('problem')
  } else if (info.classList.contains('problem')) {
    info.classList.remove('problem')
    info.textContent = ''
  }
}

/** Leere Einträge nicht mitschleppen, dann speichern. */
async function saveTicketStatus () {
  for (const [key, value] of Object.entries(ticketStatus)) {
    if (!value.noteColor) delete value.noteColor
    if (!value.status && !value.note) delete ticketStatus[key]
  }
  reportSaveResult(await window.api.setTicketStatus(ticketStatus), 'Ticket-Status')
}

function setEntry (key, changes) {
  ticketStatus[key] = { ...entryOf(key), ...changes }
  saveTicketStatus()
}

// Noch nicht geschriebener Kommentar. Wird beim Schliessen, beim Verlassen des
// Feldes und vor dem Beenden des Fensters sofort gespeichert.
let noteSaveTimer = null
let pendingNoteSave = null

function flushPendingNote () {
  clearTimeout(noteSaveTimer)
  if (!pendingNoteSave) return
  const save = pendingNoteSave
  pendingNoteSave = null
  save()
}

/** Kleines Kontextmenü am Plus-/Status-Button: Status + Kommentar. */
function openStatusMenu (anchor, key) {
  closeMenu()

  const menu = el('div', 'menu')
  menu.id = 'status-menu'

  const entries = ownStatuses().map((s) => [s.id, s.menu || s.label, validColor(s.color)])
  if (entryOf(key).status) entries.push([null, 'Status entfernen', null])

  for (const [value, label, color] of entries) {
    const item = el('button')
    item.appendChild(swatch(color))
    item.appendChild(el('span', null, label))
    item.addEventListener('click', () => {
      setEntry(key, { status: value })
      closeMenu()
    })
    menu.appendChild(item)
  }

  menu.appendChild(el('div', 'menu-sep'))

  const note = el('textarea', 'menu-note')
  note.rows = 2
  note.placeholder = 'Kommentar …'
  note.value = entryOf(key).note || ''
  note.setAttribute('aria-label', `Kommentar zu ${key}`)

  // Während des Tippens gebündelt sichern, beim Schliessen sofort – siehe
  // flushPendingNote(). So geht auch bei schnellem Zuklicken nichts verloren.
  // Die Farbe bleibt beim Weitertippen erhalten, nur ein geleertes Feld
  // verliert sie.
  note.addEventListener('input', () => {
    clearTimeout(noteSaveTimer)
    pendingNoteSave = () => {
      const text = note.value.trim()
      setEntry(key, text ? { note: text } : { note: '', noteColor: null })
    }
    noteSaveTimer = setTimeout(flushPendingNote, 250)
  })
  note.addEventListener('blur', flushPendingNote)
  // Enter speichert und schliesst, Shift+Enter macht einen Zeilenumbruch.
  note.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      closeMenu()
    }
  })

  menu.appendChild(note)

  // Vordefinierte Antworten: Klick ersetzt den Kommentar, übernimmt die Farbe
  // der Vorlage und schliesst das Menü.
  const templates = noteTemplates().filter((t) => t && t.text)
  if (templates.length) {
    const list = el('div', 'menu-templates')
    for (const t of templates) {
      const chip = el('button', 'menu-template')
      chip.type = 'button'
      chip.title = t.text
      chip.appendChild(swatch(validColor(t.color)))
      chip.appendChild(el('span', 'menu-template-text', t.text))
      chip.addEventListener('click', () => {
        clearTimeout(noteSaveTimer)
        pendingNoteSave = null
        setEntry(key, { note: t.text, noteColor: validColor(t.color) })
        closeMenu()
      })
      list.appendChild(chip)
    }
    menu.appendChild(list)
  }

  document.body.appendChild(menu)
  setTimeout(() => note.focus(), 0)

  // Am Button ausrichten und am Fensterrand einklappen.
  const rect = anchor.getBoundingClientRect()
  const height = menu.offsetHeight
  menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - menu.offsetWidth - 8))}px`
  menu.style.top = rect.bottom + height + 8 > window.innerHeight
    ? `${Math.max(8, rect.top - height - 4)}px`
    : `${rect.bottom + 4}px`

  // Nur Klicks ausserhalb schliessen – sonst würde schon das Anklicken des
  // Kommentarfelds das Menü zuklappen.
  document.addEventListener('mousedown', onOutsideMouseDown, true)
}

function onOutsideMouseDown (e) {
  const menu = document.getElementById('status-menu')
  if (menu && !menu.contains(e.target)) closeMenu()
}

function closeMenu () {
  const menu = document.getElementById('status-menu')
  if (!menu) return

  flushPendingNote() // erst sichern, dann wegräumen
  document.removeEventListener('mousedown', onOutsideMouseDown, true)
  menu.remove()
  renderTickets(lastIssues) // Status/Kommentar sofort auf der Karte zeigen
}

// Ein Doppelklick darf ein Ticket nicht zweimal öffnen: nach dem ersten Klick
// ist dieselbe Karte kurz gesperrt.
let lastOpen = { key: null, at: 0 }

function openTicket (issue) {
  const now = Date.now()
  if (lastOpen.key === issue.key && now - lastOpen.at < 800) return
  lastOpen = { key: issue.key, at: now }
  window.api.openTicket(issue.url, issue.key)
}

function renderTickets (issues) {
  lastIssues = issues
  const box = $('tickets')
  $('count-tickets').textContent = issues.length || ''

  if (!issues.length) {
    renderState(box, 'empty', config.jira.token
      ? 'Keine offenen Tickets.'
      : 'Jira noch nicht verbunden – Token in den Einstellungen hinterlegen.')
    return
  }

  box.replaceChildren()
  const today = startOfDay(new Date())

  for (const issue of sortIssues(issues)) {
    const card = el('div', 'card')
    card.title = issue.status ? `Jira-Status: ${issue.status}` : ''
    card.addEventListener('click', () => openTicket(issue))
    card.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      window.api.showTicketMenu(issue.url, issue.key)
    })

    const left = el('div', 'card-main')
    const head = el('div', 'card-top')
    head.appendChild(el('span', 'key', issue.key))

    // Eigener Status statt des Jira-Status; ohne Auswahl steht dort ein Plus.
    // Präfix st-, damit die Klasse nicht mit den .todo-Zeilenstilen kollidiert.
    const entry = entryOf(issue.key)
    const own = entry.status
    const def = own ? statusDef(own) : null
    const statusBtn = el('button', `own-status ${own ? 'has-status' : 'add'}`)
    if (own) {
      statusBtn.textContent = def ? def.label : '?'
      if (def) statusBtn.style.setProperty('--st-color', validColor(def.color))
    } else statusBtn.innerHTML = ICON_PLUS
    statusBtn.title = !own
      ? 'Eigenen Status oder Kommentar setzen'
      : def ? (def.menu || def.label) : 'Status wurde in den Einstellungen entfernt – neu wählen'
    statusBtn.addEventListener('click', (e) => {
      e.stopPropagation() // sonst öffnet sich zusätzlich das Ticket
      openStatusMenu(statusBtn, issue.key)
    })
    statusBtn.addEventListener('contextmenu', (e) => e.stopPropagation())
    head.appendChild(statusBtn)

    // Melder des Tickets – rechtsbündig in der Kopfzeile, dort ist noch Platz.
    if (issue.reporter) {
      const user = el('span', 'card-user')
      user.innerHTML = ICON_USER
      user.appendChild(el('span', 'card-user-name', issue.reporter))
      user.title = `Melder: ${issue.reporter}` +
        (issue.assignee ? `
Bearbeiter: ${issue.assignee}` : '')
      head.appendChild(user)
    }
    left.appendChild(head)

    left.appendChild(el('div', 'card-title', issue.summary))

    if (entry.note) {
      const note = el('div', 'card-note', entry.note)
      note.title = entry.note
      if (HEX_COLOR.test(entry.noteColor || '')) note.style.color = entry.noteColor
      left.appendChild(note)
    }

    if (issue.due) {
      const due = new Date(issue.due)
      const meta = el('div', 'card-meta')
      meta.appendChild(el('span', `due${due < today ? ' overdue' : ''}`, `fällig ${fmtShortDate(due)}`))
      left.appendChild(meta)
    }
    card.appendChild(left)

    const right = el('div', 'card-side')
    if (issue.priority) {
      right.appendChild(el('span', `prio ${prioClass(issue.priority)}`, issue.priority))
    }
    if (issue.updated) {
      const updated = new Date(issue.updated)
      if (!Number.isNaN(updated.getTime())) {
        const when = el('span', 'updated', relativeTime(updated))
        when.title = `Letzte Aktivität in Jira: ${fmtShortDate(updated)} ${fmtTime(updated)}`
        right.appendChild(when)
      }
    }
    if (right.childElementCount) card.appendChild(right)

    box.appendChild(card)
  }
}

function renderTodos () {
  const box = $('todos')
  const open = todos.filter((t) => !t.done).length
  $('count-todos').textContent = open || ''
  $('clear-done').hidden = !todos.some((t) => t.done)

  if (!todos.length) {
    renderState(box, 'empty', 'Nichts offen.')
    return
  }

  box.replaceChildren()

  // Erledigtes nach unten, sonst nach Dringlichkeit; innerhalb einer Stufe
  // bleibt die Eingabereihenfolge erhalten (stabile Sortierung).
  const rank = (t) => TODO_PRIOS.indexOf(t.priority || 'low')
  const sorted = [...todos].sort((a, b) =>
    (a.done ? 1 : 0) - (b.done ? 1 : 0) || rank(b) - rank(a))

  for (const todo of sorted) {
    const prio = TODO_PRIOS.includes(todo.priority) ? todo.priority : 'low'
    const row = el('div', `todo${todo.done ? ' done' : ''}`)

    // Farbbalken = Dringlichkeit; Klick schaltet weiter.
    const bar = el('button', 'todo-prio')
    bar.appendChild(el('span', `bar p-${prio}`))
    bar.title = `${PRIO_LABEL[prio]} – klicken zum Ändern`
    bar.addEventListener('click', () => {
      todo.priority = TODO_PRIOS[(TODO_PRIOS.indexOf(prio) + 1) % TODO_PRIOS.length]
      saveTodos()
      renderTodos()
    })
    row.appendChild(bar)

    const check = el('button', 'check')
    check.innerHTML = ICON_CHECK
    check.setAttribute('role', 'checkbox')
    check.setAttribute('aria-checked', String(!!todo.done))
    check.title = todo.done ? 'Als offen markieren' : 'Als erledigt markieren'
    check.addEventListener('click', () => {
      todo.done = !todo.done
      saveTodos()
      renderTodos()
    })

    const text = el('div', 'todo-text', todo.text)
    text.title = 'Klicken zum Bearbeiten'
    text.addEventListener('click', () => startEdit(text, todo))

    const del = el('button', 'todo-del')
    del.innerHTML = ICON_X
    del.title = 'Löschen'
    del.addEventListener('click', () => {
      todos = todos.filter((t) => t.id !== todo.id)
      saveTodos()
      renderTodos()
    })

    row.append(check, text, del)
    box.appendChild(row)
  }
}

function startEdit (node, todo) {
  const input = el('input', 'todo-text todo-edit')
  input.value = todo.text

  let finished = false
  const commit = () => {
    if (finished) return
    finished = true
    const value = input.value.trim()
    if (value) todo.text = value
    saveTodos()
    renderTodos()
  }

  input.addEventListener('blur', commit)
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') commit()
    if (e.key === 'Escape') { finished = true; renderTodos() }
  })

  node.replaceWith(input)
  input.focus()
  input.select()
}

const saveTodos = async () => reportSaveResult(await window.api.setTodos(todos), 'Todos')

/* ---------------------------------------------------------------- layout */

// Die Panels verhalten sich wie kleine Fenster: schliessen, verschieben,
// aufteilen, einzeln zoomen. Der Zustand liegt in layout.json und übersteht
// den Neustart.
const PANELS = ['meetings', 'tickets', 'todos']
const PANEL_NAME = { meetings: 'Meetings', tickets: 'Tickets', todos: 'Todos' }

// Aufteilung bei zwei sichtbaren Panels: [Spaltenanteile, Beschriftung].
// Drei Panels sind immer gleich breit, eines füllt das Fenster.
const SPLITS_2 = {
  '50-50': [[1, 1], '50 / 50'],
  '33-66': [[1, 2], '33 / 66'],
  '66-33': [[2, 1], '66 / 33']
}

const ZOOM_MIN = 0.5
const ZOOM_MAX = 2
const ZOOM_STEP = 0.1

const defaultLayout = () => ({ order: [...PANELS], hidden: [], split2: '50-50', zoom: {}, expanded: '' })
const clampZoom = (z) => Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)) * 10) / 10

let layout = defaultLayout()

/** Gespeichertes Layout prüfen; Unbekanntes oder Kaputtes fällt auf den Standard zurück. */
function normalizeLayout (raw) {
  const base = defaultLayout()
  if (!raw || typeof raw !== 'object') return base

  const order = [...new Set(Array.isArray(raw.order) ? raw.order.filter((p) => PANELS.includes(p)) : [])]
  for (const p of PANELS) if (!order.includes(p)) order.push(p)

  let hidden = [...new Set(Array.isArray(raw.hidden) ? raw.hidden.filter((p) => PANELS.includes(p)) : [])]
  if (hidden.length >= PANELS.length) hidden = [] // nie alles zu

  const zoom = {}
  for (const p of PANELS) {
    const z = Number(raw.zoom?.[p])
    if (Number.isFinite(z) && clampZoom(z) !== 1) zoom[p] = clampZoom(z)
  }

  return {
    order,
    hidden,
    split2: SPLITS_2[raw.split2] ? raw.split2 : base.split2,
    zoom,
    expanded: PANELS.includes(raw.expanded) && !hidden.includes(raw.expanded) ? raw.expanded : ''
  }
}

const visiblePanels = () => layout.order.filter((p) => !layout.hidden.includes(p))
const panelEl = (name) => document.querySelector(`.panel[data-panel="${name}"]`)

let layoutSaveTimer = null

function saveLayout () {
  clearTimeout(layoutSaveTimer)
  layoutSaveTimer = setTimeout(async () => {
    reportSaveResult(await window.api.setLayout(layout), 'Layout')
  }, 300)
}

/** Reihenfolge, Sichtbarkeit, Spalten und Zoom aus `layout` auf das Board übertragen. */
function applyLayout () {
  const board = $('board')
  const visible = visiblePanels()

  for (const name of layout.order) {
    const panel = panelEl(name)
    board.appendChild(panel) // umhängen = neue Reihenfolge
    panel.hidden = layout.hidden.includes(name)
    panel.classList.toggle('expanded', layout.expanded === name)
    panel.querySelector('.panel-close').disabled = visible.length <= 1

    // Gezoomt wird der Inhalt, die Kopfzeile bleibt gleich gross.
    const zoom = layout.zoom[name] || 1
    for (const child of panel.children) {
      if (!child.classList.contains('panel-head')) child.style.zoom = zoom === 1 ? '' : String(zoom)
    }
  }

  board.classList.toggle('has-expanded', !!layout.expanded)
  board.style.gridTemplateColumns = layout.expanded || visible.length === 1
    ? '1fr'
    : visible.length === 2
      ? SPLITS_2[layout.split2][0].map((n) => `${n}fr`).join(' ')
      : 'repeat(3, 1fr)'

  if (!$('view-menu').hidden) renderViewMenu()
}

function updateLayout (change) {
  change()
  applyLayout()
  saveLayout()
}

// Doppelklick auf einen Panel-Kopf zeigt das Panel allein im ganzen Fenster;
// erneuter Doppelklick holt die vorherige Aufteilung zurück.
function toggleExpanded (name) {
  updateLayout(() => { layout.expanded = layout.expanded === name ? '' : name })
}

function closePanel (name) {
  if (visiblePanels().length <= 1) return // das letzte Panel bleibt offen
  updateLayout(() => {
    layout.hidden.push(name)
    if (layout.expanded === name) layout.expanded = ''
  })
}

function togglePanel (name) {
  if (!layout.hidden.includes(name)) return closePanel(name)
  updateLayout(() => {
    layout.hidden = layout.hidden.filter((p) => p !== name)
    layout.expanded = '' // ein neu geöffnetes Panel soll man auch sehen
  })
}

/** `name` an die Stelle von `target` setzen – von links kommend dahinter, von rechts davor. */
function movePanel (name, target) {
  const from = layout.order.indexOf(name)
  const to = layout.order.indexOf(target)
  if (from < 0 || to < 0 || from === to) return
  updateLayout(() => {
    const order = layout.order.filter((p) => p !== name)
    order.splice(order.indexOf(target) + (from < to ? 1 : 0), 0, name)
    layout.order = order
  })
}

/* ---- zoom pro panel */

let zoomToastTimer = null

function showZoomToast (name, zoom) {
  const toast = $('zoom-toast')
  toast.textContent = `${PANEL_NAME[name]}  ${Math.round(zoom * 100)} %`
  toast.classList.add('show')
  clearTimeout(zoomToastTimer)
  zoomToastTimer = setTimeout(() => toast.classList.remove('show'), 1200)
}

function setPanelZoom (name, zoom) {
  const next = clampZoom(zoom)
  updateLayout(() => {
    if (next === 1) delete layout.zoom[name]
    else layout.zoom[name] = next
  })
  showZoomToast(name, next)
}

const zoomStep = (name, direction) => setPanelZoom(name, (layout.zoom[name] || 1) + direction * ZOOM_STEP)
const hoveredPanel = () => document.querySelector('.panel:hover')?.dataset.panel || null

// Ein Touchpad liefert pro Geste Dutzende Rad-Ereignisse – sonst springt der
// Zoom gleich ans Ende.
let lastZoomWheel = 0

function onZoomWheel (e) {
  if (!e.ctrlKey) return
  e.preventDefault() // nie die ganze Seite zoomen
  const name = e.target.closest?.('.panel')?.dataset.panel
  if (!name || !e.deltaY) return
  const now = Date.now()
  if (now - lastZoomWheel < 80) return
  lastZoomWheel = now
  zoomStep(name, e.deltaY < 0 ? 1 : -1)
}

/* ---- ziehen + schliessen */

let dragName = null

function clearDropTargets () {
  for (const p of document.querySelectorAll('.panel.drop-target')) p.classList.remove('drop-target')
}

function initPanels () {
  for (const panel of document.querySelectorAll('.panel')) {
    const name = panel.dataset.panel
    const head = panel.querySelector('.panel-head')
    const close = panel.querySelector('.panel-close')

    head.addEventListener('dblclick', (e) => {
      if (!e.target.closest('.panel-close')) toggleExpanded(name)
    })
    close.addEventListener('click', (e) => {
      e.stopPropagation()
      closePanel(name)
    })
    close.addEventListener('mousedown', (e) => e.stopPropagation())

    head.addEventListener('dragstart', (e) => {
      dragName = name
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData('text/plain', PANEL_NAME[name])
      panel.classList.add('dragging')
    })
    head.addEventListener('dragend', () => {
      dragName = null
      panel.classList.remove('dragging')
      clearDropTargets()
    })

    panel.addEventListener('dragover', (e) => {
      if (!dragName || dragName === name) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      panel.classList.add('drop-target')
    })
    panel.addEventListener('dragleave', (e) => {
      if (!panel.contains(e.relatedTarget)) panel.classList.remove('drop-target')
    })
    panel.addEventListener('drop', (e) => {
      if (!dragName) return
      e.preventDefault() // sonst landet der Name als Text im Todo-Feld
      movePanel(dragName, name)
      clearDropTargets()
    })
  }

  document.addEventListener('wheel', onZoomWheel, { passive: false })
}

/* ---- ansicht-menü */

function viewItem (mark, label, onClick, disabled = false) {
  const item = el('button', 'view-item')
  item.type = 'button'
  item.appendChild(el('span', 'view-mark', mark))
  if (label instanceof Node) item.appendChild(label)
  else item.appendChild(el('span', null, label))
  item.disabled = disabled
  item.addEventListener('click', onClick)
  return item
}

/** Kleine Vorschau der Aufteilung, z. B. ein schmales und ein breites Kästchen. */
function splitPreview (parts, label) {
  const box = el('span', 'view-split-label')
  const bars = el('span', 'view-split')
  for (const n of parts) {
    const bar = el('i')
    bar.style.flex = String(n)
    bars.appendChild(bar)
  }
  box.append(bars, el('span', null, label))
  return box
}

function renderViewMenu () {
  const menu = $('view-menu')
  menu.replaceChildren()
  const visible = visiblePanels()

  menu.appendChild(el('div', 'view-head', 'Panels'))
  for (const name of layout.order) {
    const shown = visible.includes(name)
    menu.appendChild(viewItem(shown ? '✓' : '', PANEL_NAME[name], () => togglePanel(name),
      shown && visible.length <= 1))
  }

  menu.appendChild(el('div', 'view-head', 'Aufteilung'))
  if (visible.length === 2) {
    for (const [key, [parts, label]] of Object.entries(SPLITS_2)) {
      menu.appendChild(viewItem(layout.split2 === key ? '●' : '', splitPreview(parts, label),
        () => updateLayout(() => { layout.split2 = key; layout.expanded = '' })))
    }
  } else {
    const parts = visible.length === 3 ? [1, 1, 1] : [1]
    menu.appendChild(viewItem('●', splitPreview(parts, visible.length === 3 ? '3 × 33 %' : 'Volle Breite'), () => {}))
    menu.appendChild(el('div', 'view-note', visible.length === 3
      ? 'Für 50 / 50 oder 33 / 66 ein Panel schliessen.'
      : 'Weitere Panels oben einblenden.'))
  }

  menu.appendChild(el('div', 'menu-sep'))
  menu.appendChild(viewItem('', 'Zoom zurücksetzen', () => updateLayout(() => { layout.zoom = {} }),
    !Object.keys(layout.zoom).length))
  menu.appendChild(viewItem('', 'Layout zurücksetzen', () => updateLayout(() => { layout = defaultLayout() })))
}

function initViewMenu () {
  const menu = $('view-menu')
  $('view').addEventListener('click', (e) => {
    e.stopPropagation()
    $('bell-menu').hidden = true
    menu.hidden = !menu.hidden
    if (!menu.hidden) renderViewMenu()
  })
  menu.addEventListener('click', (e) => e.stopPropagation())
  document.addEventListener('click', () => { menu.hidden = true })
}

/* --------------------------------------------------------------- loading */

async function loadTickets () {
  renderState($('tickets'), 'loading')
  const res = await window.api.fetchJira()
  loadNotifications()
  if (res.ok) renderTickets(res.items)
  else renderState($('tickets'), 'error', res.error, loadTickets)
}

async function loadMeetings () {
  if (config.calendar.source === 'ics' && !config.calendar.icsUrl) return renderMeetings([], null)
  renderState($('meetings'), 'loading')
  const res = await window.api.fetchCalendar()
  if (res.ok) renderMeetings(res.items, res.range)
  else renderState($('meetings'), 'error', res.error, loadMeetings)
}

async function refreshAll () {
  const btn = $('refresh')
  btn.classList.add('spinning')
  await Promise.all([loadTickets(), loadMeetings()])
  btn.classList.remove('spinning')
  const info = $('synced')
  if (!info.classList.contains('problem')) info.textContent = `aktualisiert ${fmtTime(new Date())}`
}

function scheduleRefresh () {
  clearInterval(refreshTimer)
  const minutes = Math.max(1, Number(config.refreshMinutes) || 10)
  refreshTimer = setInterval(refreshAll, minutes * 60_000)
}

/* -------------------------------------------------------------- settings */

// Arbeitskopien für die Listen-Editoren; erst „Speichern“ schreibt sie in die
// Config, „Abbrechen“ verwirft sie.
let statusDraft = []
let templateDraft = []

function iconButton (text, title, onClick, disabled = false) {
  const btn = el('button', 'edit-btn', text)
  btn.type = 'button'
  btn.title = title
  btn.disabled = disabled
  btn.addEventListener('click', onClick)
  return btn
}

function colorInput (value, onChange) {
  const input = el('input', 'edit-color')
  input.type = 'color'
  input.value = validColor(value)
  input.title = 'Farbe'
  input.addEventListener('input', () => onChange(input.value))
  return input
}

function textInput (value, placeholder, className, onChange) {
  const input = el('input', className)
  input.type = 'text'
  input.value = value || ''
  input.placeholder = placeholder
  input.addEventListener('input', () => onChange(input.value))
  return input
}

function moveItem (list, index, delta, rerender) {
  const target = index + delta
  if (target < 0 || target >= list.length) return
  ;[list[index], list[target]] = [list[target], list[index]]
  rerender()
}

function renderStatusEditor () {
  const box = $('status-editor')
  box.replaceChildren()
  if (!statusDraft.length) box.appendChild(el('div', 'edit-empty', 'Keine eigenen Stati.'))

  statusDraft.forEach((s, i) => {
    const row = el('div', 'edit-row')
    row.appendChild(colorInput(s.color, (v) => { s.color = v }))
    row.appendChild(textInput(s.label, 'Kürzel', 'edit-short', (v) => { s.label = v }))
    row.appendChild(textInput(s.menu, 'Beschreibung im Menü', 'edit-grow', (v) => { s.menu = v }))

    const last = el('label', 'edit-check')
    last.title = 'Nach den Tickets ohne Status einsortieren'
    const box2 = el('input')
    box2.type = 'checkbox'
    box2.checked = !!s.sortLast
    box2.addEventListener('change', () => { s.sortLast = box2.checked })
    last.append(box2, el('span', null, 'hinten'))
    row.appendChild(last)

    row.appendChild(iconButton('↑', 'Nach oben', () => moveItem(statusDraft, i, -1, renderStatusEditor), i === 0))
    row.appendChild(iconButton('↓', 'Nach unten', () => moveItem(statusDraft, i, 1, renderStatusEditor), i === statusDraft.length - 1))
    row.appendChild(iconButton('×', 'Status entfernen', () => {
      // Tickets mit diesem Status behalten ihn in ticket-status.json; die
      // Karte zeigt dann „?“, bis ein anderer Status gewählt wird.
      const used = Object.values(ticketStatus).filter((v) => v.status === s.id).length
      if (used && !confirm(`${used} Ticket(s) haben den Status „${s.label || s.menu}“.\n` +
        'Sie behalten ihren Kommentar und zeigen „?“, bis du einen anderen Status wählst.\n\nTrotzdem entfernen?')) return
      statusDraft.splice(i, 1)
      renderStatusEditor()
    }))
    box.appendChild(row)
  })
}

function renderTemplateEditor () {
  const box = $('template-editor')
  box.replaceChildren()
  if (!templateDraft.length) box.appendChild(el('div', 'edit-empty', 'Keine Vorlagen.'))

  templateDraft.forEach((t, i) => {
    const row = el('div', 'edit-row')
    row.appendChild(colorInput(t.color, (v) => { t.color = v }))
    row.appendChild(textInput(t.text, 'Antworttext', 'edit-grow', (v) => { t.text = v }))
    row.appendChild(iconButton('↑', 'Nach oben', () => moveItem(templateDraft, i, -1, renderTemplateEditor), i === 0))
    row.appendChild(iconButton('↓', 'Nach unten', () => moveItem(templateDraft, i, 1, renderTemplateEditor), i === templateDraft.length - 1))
    row.appendChild(iconButton('×', 'Vorlage entfernen', () => {
      templateDraft.splice(i, 1)
      renderTemplateEditor()
    }))
    box.appendChild(row)
  })
}

function fillSettings () {
  statusDraft = ownStatuses().map((s) => ({ ...s }))
  templateDraft = noteTemplates().map((t) => ({ ...t }))
  renderStatusEditor()
  renderTemplateEditor()

  $('cfg-jira-url').value = config.jira.baseUrl || ''
  $('cfg-jira-token').value = config.jira.token || ''
  $('cfg-jira-mode').value = config.jira.mode || 'queue'
  $('cfg-jira-project').value = config.jira.projectKey || ''
  $('cfg-jira-queue').value = config.jira.queueId || ''
  $('cfg-jira-jql').value = config.jira.jql || ''
  $('cfg-cal-source').value = config.calendar.source === 'ics' ? 'ics' : 'outlook'
  $('cfg-ics').value = config.calendar.icsUrl || ''
  $('cfg-range-mode').value = config.calendar.rangeMode === 'days' ? 'days' : 'week'
  $('cfg-week-from').value = String(clamp(config.calendar.weekFrom, 1, 7, 1))
  $('cfg-week-to').value = String(clamp(config.calendar.weekTo, 1, 7, 3))
  $('cfg-days-ahead').value = clamp(config.calendar.daysAhead, 1, 14, 7)
  $('cfg-refresh').value = config.refreshMinutes || 10
  $('cfg-open-browser').checked = config.openTicketsInBrowser !== false
  $('cfg-browser').value = config.browser === 'brave' ? 'brave' : ''
  toggleModeRows()
}

function toggleModeRows () {
  const queueMode = $('cfg-jira-mode').value === 'queue'
  $('row-queue').style.display = queueMode ? 'flex' : 'none'
  $('row-jql').style.display = queueMode ? 'none' : 'block'
  $('row-ics').style.display = $('cfg-cal-source').value === 'ics' ? 'block' : 'none'

  const weekMode = $('cfg-range-mode').value === 'week'
  $('row-range-week').style.display = weekMode ? 'flex' : 'none'
  $('row-range-days').style.display = weekMode ? 'none' : 'block'
  updateRangeHint()
}

const WEEKDAYS = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag']

function fillWeekdaySelects () {
  for (const id of ['cfg-week-from', 'cfg-week-to']) {
    const select = $(id)
    WEEKDAYS.forEach((name, i) => {
      const option = el('option', null, name)
      option.value = String(i + 1)
      select.appendChild(option)
    })
  }
}

function updateRangeHint () {
  const hint = $('range-hint')
  if ($('cfg-range-mode').value === 'days') {
    hint.textContent = 'Zeigt heute und die folgenden Tage.'
    return
  }
  const from = Number($('cfg-week-from').value)
  const to = Number($('cfg-week-to').value)
  const after = WEEKDAYS[to % 7] // Tag nach dem letzten Tag des Bereichs
  hint.textContent = from === to % 7 + 1
    ? `Zeigt immer eine ganze Woche ab ${WEEKDAYS[from - 1]}.`
    : `Bis ${WEEKDAYS[to - 1]} die laufende Woche, ab ${after} bereits die kommende.`
}

async function openSettings () {
  fillSettings()
  $('settings').hidden = false
  $('save-state').textContent = ''
  // Aus der Registry lesen, nicht aus der Config – die Registry ist die Wahrheit.
  $('cfg-autostart').checked = await window.api.getAutostart()
  $('data-dir').textContent = await window.api.getDataDir()
}

const closeSettings = () => { $('settings').hidden = true }

const clamp = (value, min, max, fallback) => {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.min(Math.max(Math.round(n), min), max) : fallback
}

async function saveSettings () {
  const autostart = $('cfg-autostart').checked
  await window.api.setAutostart(autostart)

  config = await window.api.setConfig({
    ...config,
    autostart, // muss nach dem Spread stehen, sonst gewinnt der alte Wert
    openTicketsInBrowser: $('cfg-open-browser').checked,
    browser: $('cfg-browser').value,
    jira: {
      ...config.jira,
      baseUrl: $('cfg-jira-url').value.trim(),
      token: $('cfg-jira-token').value.trim(),
      mode: $('cfg-jira-mode').value,
      projectKey: $('cfg-jira-project').value.trim(),
      queueId: $('cfg-jira-queue').value.trim(),
      jql: $('cfg-jira-jql').value.trim()
    },
    calendar: {
      ...config.calendar,
      source: $('cfg-cal-source').value,
      icsUrl: $('cfg-ics').value.trim(),
      rangeMode: $('cfg-range-mode').value,
      weekFrom: clamp($('cfg-week-from').value, 1, 7, 1),
      weekTo: clamp($('cfg-week-to').value, 1, 7, 3),
      daysAhead: clamp($('cfg-days-ahead').value, 1, 14, 7)
    },
    refreshMinutes: clamp($('cfg-refresh').value, 1, 120, 10),
    // IDs bleiben, wie sie sind – daran hängen die Einträge der Tickets.
    ownStatuses: statusDraft.map((s) => ({
      id: s.id,
      label: (s.label || '').trim() || (s.menu || '').trim() || 'Status',
      menu: (s.menu || '').trim(),
      color: validColor(s.color),
      sortLast: !!s.sortLast
    })),
    noteTemplates: templateDraft
      .map((t) => ({ text: (t.text || '').trim(), color: validColor(t.color) }))
      .filter((t) => t.text)
  })

  $('save-state').textContent = 'Gespeichert'
  scheduleRefresh()
  await refreshAll()
  setTimeout(closeSettings, 400)
}

/* ------------------------------------------------------------------ init */

function updateClock () {
  $('today').textContent = new Date().toLocaleDateString('de-CH', {
    weekday: 'long', day: '2-digit', month: 'long', year: 'numeric'
  })
  // „läuft jetzt“ und „vor x Min.“ wandern mit der Uhr weiter.
  if (lastRange) renderMeetings(lastEvents, lastRange)
  if (lastIssues.length && !document.getElementById('status-menu')) renderTickets(lastIssues)
}

/* --------------------------------------------------------- notifications */

let notifications = []

function renderBell () {
  const unread = notifications.filter((n) => !n.read).length
  const badge = $('bell-badge')
  badge.hidden = !unread
  badge.textContent = unread > 99 ? '99+' : String(unread)
  const list = $('bell-list')
  list.replaceChildren()
  if (!notifications.length) return list.append(el('div', 'bell-empty', 'Keine Benachrichtigungen'))
  for (const n of notifications) {
    const item = el('button', `bell-item${n.read ? '' : ' unread'}`)
    item.type = 'button'
    const top = el('div', 'b-top')
    top.append(el('span', 'b-key', n.key))
    top.append(el('span', '', n.type === 'comment' ? `Kommentar von ${n.author || '?'}` : 'Neues Ticket'))
    top.append(el('span', 'b-time', relativeTime(new Date(n.at))))
    item.append(top, el('div', 'b-text', n.text || n.summary || ''))
    item.addEventListener('click', async () => {
      notifications = await window.api.markNotificationsRead(n.id)
      renderBell()
      const issue = lastIssues.find((i) => i.key === n.key)
      if (issue) openTicket(issue)
    })
    list.append(item)
  }
}

async function loadNotifications () {
  notifications = await window.api.getNotifications()
  renderBell()
}

function initBell () {
  const menu = $('bell-menu')
  $('bell').addEventListener('click', (e) => { e.stopPropagation(); $('view-menu').hidden = true; menu.hidden = !menu.hidden })
  menu.addEventListener('click', (e) => e.stopPropagation())
  document.addEventListener('click', () => { menu.hidden = true })
  $('bell-clear').addEventListener('click', async () => {
    notifications = await window.api.clearNotifications()
    renderBell()
  })
  loadNotifications()
}

async function init () {
  config = await window.api.getConfig()
  todos = await window.api.getTodos()
  ticketStatus = normalizeTicketStatus(await window.api.getTicketStatus())
  layout = normalizeLayout(await window.api.getLayout())
  applyLayout()

  updateClock()
  clearInterval(clockTimer)
  clockTimer = setInterval(updateClock, 30_000)

  renderTodos()
  initBell()
  initPanels()
  initViewMenu()

  $('refresh').addEventListener('click', refreshAll)
  $('open-settings').addEventListener('click', openSettings)
  $('close-settings').addEventListener('click', closeSettings)
  $('cancel-settings').addEventListener('click', closeSettings)
  $('save-settings').addEventListener('click', saveSettings)
  $('open-data-dir').addEventListener('click', () => window.api.openDataFolder())
  $('cfg-jira-mode').addEventListener('change', toggleModeRows)
  $('cfg-cal-source').addEventListener('change', toggleModeRows)
  fillWeekdaySelects()
  $('cfg-range-mode').addEventListener('change', toggleModeRows)
  $('cfg-week-from').addEventListener('change', updateRangeHint)
  $('cfg-week-to').addEventListener('change', updateRangeHint)
  $('add-status').addEventListener('click', () => {
    statusDraft.push({ id: `s-${Date.now().toString(36)}`, label: '', menu: '', color: '#6b9bff', sortLast: false })
    renderStatusEditor()
    $('status-editor').querySelector('.edit-row:last-child .edit-short')?.focus()
  })
  $('add-template').addEventListener('click', () => {
    templateDraft.push({ text: '', color: '#8b909b' })
    renderTemplateEditor()
    $('template-editor').querySelector('.edit-row:last-child .edit-grow')?.focus()
  })

  $('settings').addEventListener('click', (e) => {
    if (e.target === $('settings')) closeSettings()
  })

  $('todo-form').addEventListener('submit', (e) => {
    e.preventDefault()
    const input = $('todo-input')
    const text = input.value.trim()
    if (!text) return
    todos.unshift({
      id: `${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      text,
      done: false,
      priority: 'low', // Stufe wird nachträglich über den Farbbalken geändert
      created: new Date().toISOString()
    })
    input.value = ''
    saveTodos()
    renderTodos()
  })

  $('clear-done').addEventListener('click', () => {
    todos = todos.filter((t) => !t.done)
    saveTodos()
    renderTodos()
  })

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeMenu(); $('bell-menu').hidden = true; $('view-menu').hidden = true }
    if (e.key === 'Escape' && !$('settings').hidden) closeSettings()
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r') { e.preventDefault(); refreshAll() }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') { e.preventDefault(); $('todo-input').focus() }
    if ((e.ctrlKey || e.metaKey) && e.key === ',') { e.preventDefault(); openSettings() }

    // Zoom des Panels unter der Maus, wie im Browser: Strg + / Strg - / Strg 0
    const zoomKey = (e.ctrlKey || e.metaKey) && ({ '+': 1, '=': 1, '-': -1, 0: 0 })[e.key]
    if (zoomKey !== undefined && zoomKey !== false && hoveredPanel()) {
      e.preventDefault()
      if (zoomKey === 0) setPanelZoom(hoveredPanel(), 1)
      else zoomStep(hoveredPanel(), zoomKey)
    }
  })

  // Letzte Rettung: beim Schliessen des Fensters noch Offenes wegschreiben.
  window.addEventListener('beforeunload', flushPendingNote)

  scheduleRefresh()

  if (!config.jira.token) {
    renderTickets([])
    await loadMeetings()
    openSettings()
  } else {
    await refreshAll()
  }
}

init()
