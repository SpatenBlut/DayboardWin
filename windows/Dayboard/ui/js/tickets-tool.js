// Werkzeug „Tickets“: der Service Desk für grosse Bildschirme – kompakt wie
// Jira, aber im Stil des HUB. Links eine dichte Liste (neueste oben, sortierbar,
// sofort filterbar), rechts das gewählte Ticket mit Beschreibung, Anhängen,
// Verlauf und einem Feld zum Kommentieren (intern oder an den Kunden).
// Grundlage für die Ticket-KI: Ihre Notizen (aiNote in ticket-status.json)
// erscheinen schon jetzt in der Spalte „Notiz“, die Zusammenfassung im Detail.

import { api } from './api.js'
import { state, entryOf, statusDef } from './state.js'
import { $, el, icon, ICONS, fmtShortDate, fmtTime, relativeTime, validColor } from './util.js'
import { onView, currentView } from './hub.js'
import { statusChip, prioClass, openTicket } from './tickets.js'
import { isPopoverOpen } from './popover.js'

const DAY = 86_400_000

const MODES = [
  { id: 'queue', label: 'Queue', hint: 'Deine Queue – dieselben Tickets wie im Dayboard' },
  { id: 'open', label: 'Alle offenen', hint: 'Alle offenen Tickets im Projekt' },
  { id: 'done', label: 'Erledigt', hint: 'In den letzten 14 Tagen erledigt' }
]

/** Spalten der Liste; sort: Wert zum Sortieren (fehlt = nicht sortierbar). */
const COLUMNS = [
  { id: 'key', label: 'Nr.', sort: (i) => Number(i.key.split('-')[1]) || 0 },
  { id: 'summary', label: 'Titel', sort: (i) => i.summary.toLocaleLowerCase('de-CH') },
  { id: 'reporter', label: 'Melder', sort: (i) => (i.reporter || '').toLocaleLowerCase('de-CH') },
  { id: 'status', label: 'Jira-Status', sort: (i) => i.status || '' },
  { id: 'own', label: 'Mein Status', sort: (i) => statusDef(entryOf(i.key).status)?.label || '~' },
  { id: 'note', label: 'Notiz' },
  { id: 'priority', label: 'Prio', sort: (i) => PRIO_RANK[(i.priority || '').toLowerCase()] ?? 9 },
  { id: 'created', label: 'Erstellt', sort: (i) => Date.parse(i.created || '') || 0 },
  { id: 'updated', label: 'Aktivität', sort: (i) => Date.parse(i.updated || '') || 0 }
]

const PRIO_RANK = { blocker: 0, highest: 0, critical: 1, high: 2, medium: 3, normal: 3, low: 4, lowest: 5, minor: 5, trivial: 6 }

const view = {
  mode: 'queue',
  query: '', // Suche im ganzen Projekt (Enter)
  filter: '', // sofortiger Filter in der geladenen Liste
  items: [],
  total: 0, // so viele gibt es in Jira – geladen werden höchstens 200
  loadedAt: 0,
  loading: false,
  error: '',
  sort: { col: 'created', dir: -1 },
  selected: null, // Schlüssel des offenen Tickets
  detail: null,
  detailError: ''
}

/* ------------------------------------------------------------- laden */

async function load ({ quiet = false } = {}) {
  if (!state.config?.jira?.token) {
    view.items = []
    view.error = 'Jira noch nicht verbunden – Token unter HUB → Einstellungen → Verbindungen.'
    render()
    return
  }
  view.loading = true
  if (!quiet) renderList()
  $('tt-refresh').classList.add('spinning')
  try {
    const res = await api.ticketsList(view.query ? 'search' : view.mode, view.query)
    if (res.ok) {
      view.items = res.items
      view.total = res.total || res.items.length
      view.error = ''
      view.loadedAt = Date.now()
    } else {
      view.error = res.error
    }
  } catch (err) {
    view.error = err.message
  }
  view.loading = false
  $('tt-refresh').classList.remove('spinning')
  render()
}

async function loadDetail (key) {
  view.selected = key
  view.detail = null
  view.detailError = ''
  renderList()
  renderDetail()
  try {
    const res = await api.ticketDetail(key)
    if (view.selected !== key) return // inzwischen ein anderes gewählt
    if (res.ok) view.detail = res.ticket
    else view.detailError = res.error
  } catch (err) {
    if (view.selected !== key) return
    view.detailError = err.message
  }
  renderDetail()
}

function closeDetail () {
  view.selected = null
  view.detail = null
  renderList()
  renderDetail()
}

/* -------------------------------------------------------------- liste */

const isNew = (issue) => Date.now() - Date.parse(issue.created || '') < DAY

function matchesFilter (issue) {
  const terms = view.filter.toLocaleLowerCase('de-CH').split(/\s+/).filter(Boolean)
  if (!terms.length) return true
  const entry = entryOf(issue.key)
  const text = [issue.key, issue.summary, issue.reporter, issue.assignee, issue.status, issue.type, entry.note, entry.aiNote,
    statusDef(entry.status)?.label].filter(Boolean).join(' ').toLocaleLowerCase('de-CH')
  return terms.every((t) => text.includes(t))
}

function sortedItems () {
  const col = COLUMNS.find((c) => c.id === view.sort.col) || COLUMNS.find((c) => c.id === 'created')
  return view.items
    .filter(matchesFilter)
    .map((issue, index) => ({ issue, index, value: col.sort(issue) }))
    .sort((a, b) => (a.value < b.value ? -1 : a.value > b.value ? 1 : a.index - b.index) * view.sort.dir)
    .map((x) => x.issue)
}

function shortDate (iso) {
  const d = new Date(iso || '')
  if (Number.isNaN(d.getTime())) return ''
  return d.toDateString() === new Date().toDateString() ? fmtTime(d) : fmtShortDate(d)
}

function noteCell (issue) {
  const entry = entryOf(issue.key)
  const cell = el('span', 'tt-note')
  if (entry.aiNote) {
    cell.classList.add('ai')
    cell.title = 'Notiz der Ticket-KI'
    cell.append(el('span', 'tt-ai-mark', '✦'), el('span', null, entry.aiNote))
  } else if (entry.note) {
    cell.style.setProperty('--note-color', validColor(entry.noteColor, 'var(--faint)'))
    cell.appendChild(el('span', null, entry.note))
    cell.title = entry.note
  }
  return cell
}

function row (issue) {
  const node = el('div', 'tt-row')
  node.setAttribute('role', 'row')
  node.dataset.key = issue.key
  node.tabIndex = -1
  if (isNew(issue)) node.classList.add('is-new')
  if (issue.key === view.selected) node.classList.add('selected')

  const key = el('span', 'tt-key')
  key.append(el('span', 'tt-new-dot'), el('span', null, issue.key))
  const title = el('span', 'tt-title')
  title.append(el('span', 'tt-summary', issue.summary))
  if (issue.type) title.appendChild(el('span', 'tt-type', issue.type))
  title.title = issue.summary

  const own = el('span', 'tt-own')
  own.appendChild(statusChip(issue, render))

  const prio = el('span', 'tt-prio')
  if (issue.priority) prio.appendChild(el('span', `prio ${prioClass(issue.priority)}`, issue.priority))

  const updated = el('span', 'tt-updated', issue.updated ? relativeTime(new Date(issue.updated)) : '')
  if (issue.updated) updated.title = `${fmtShortDate(new Date(issue.updated))} ${fmtTime(new Date(issue.updated))}`

  node.append(
    key,
    title,
    el('span', 'tt-reporter', issue.reporter || ''),
    el('span', 'tt-status', issue.status || ''),
    own,
    noteCell(issue),
    prio,
    el('span', 'tt-created', shortDate(issue.created)),
    updated)
  node.addEventListener('click', () => (view.selected === issue.key ? closeDetail() : loadDetail(issue.key)))
  node.addEventListener('dblclick', () => openTicket(issue))
  return node
}

function header () {
  const head = el('div', 'tt-row tt-head')
  head.setAttribute('role', 'row')
  for (const col of COLUMNS) {
    const cell = el(col.sort ? 'button' : 'span', `tt-th tt-col-${col.id}`)
    cell.append(el('span', null, col.label))
    if (col.sort) {
      cell.type = 'button'
      cell.title = 'Sortieren'
      if (view.sort.col === col.id) {
        cell.classList.add('sorted')
        cell.appendChild(icon(view.sort.dir < 0 ? ICONS.down : ICONS.up))
      }
      cell.addEventListener('click', () => {
        view.sort = view.sort.col === col.id
          ? { col: col.id, dir: -view.sort.dir }
          // Daten und Prio zuerst absteigend/wichtigste, Texte aufsteigend
          : { col: col.id, dir: ['created', 'updated', 'key'].includes(col.id) ? -1 : 1 }
        renderList()
      })
    }
    head.appendChild(cell)
  }
  return head
}

function renderList () {
  const list = $('tt-list')
  const items = sortedItems()
  const count = $('tt-count')
  const all = view.total > view.items.length
    ? `${view.items.length} von ${view.total.toLocaleString('de-CH')} (neueste)`
    : `${view.items.length} Tickets`
  count.textContent = view.items.length
    ? (items.length === view.items.length ? all : `${items.length} gefiltert · ${all}`)
    : ''
  count.title = view.total > view.items.length ? 'Es werden die 200 neuesten geladen – ältere über die Suche (Enter) finden.' : ''

  if (view.loading && !view.items.length) {
    list.replaceChildren(el('div', 'tt-empty', 'Lädt …'))
    return
  }
  if (view.error) {
    const box = el('div', 'error', view.error)
    const retry = el('button', null, 'Erneut versuchen')
    retry.addEventListener('click', () => load())
    box.appendChild(retry)
    list.replaceChildren(box)
    return
  }
  if (!items.length) {
    list.replaceChildren(header(), el('div', 'tt-empty', view.items.length ? 'Kein Ticket passt zum Filter.' : 'Keine Tickets.'))
    return
  }
  const scroll = list.scrollTop
  list.replaceChildren(header(), ...items.map(row))
  list.scrollTop = scroll
}

function renderModes () {
  for (const btn of document.querySelectorAll('.tt-modes button')) {
    const active = !view.query && btn.dataset.mode === view.mode
    btn.classList.toggle('active', active)
    btn.setAttribute('aria-selected', String(active))
  }
  const chip = $('tt-query')
  chip.hidden = !view.query
  chip.firstChild.textContent = view.query ? `Suche: ${view.query}` : ''
}

function render () {
  renderModes()
  renderList()
  if (view.detail) renderDetail()
}

/* ------------------------------------------------------------- detail */

function fmtDateTime (iso) {
  const d = new Date(iso || '')
  return Number.isNaN(d.getTime()) ? '' : `${d.toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit', year: 'numeric' })} ${fmtTime(d)}`
}

function fmtSize (bytes) {
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function metaRow (label, value) {
  const wrap = el('div', 'tt-meta-row')
  wrap.append(el('span', 'tt-meta-label', label), value instanceof Node ? value : el('span', null, value || '–'))
  return wrap
}

const HISTORY_LABEL = { status: 'Status', assignee: 'Bearbeiter', priority: 'Priorität', resolution: 'Lösung', queue: 'Queue' }

/** Kommentare und Änderungen in zeitlicher Reihenfolge – wie ein Gesprächsverlauf. */
function timeline (t) {
  const entries = [
    ...t.comments.map((c) => ({ at: Date.parse(c.created), kind: 'comment', c })),
    ...t.history.map((h) => ({ at: Date.parse(h.created), kind: 'change', h }))
  ].sort((a, b) => a.at - b.at)

  const box = el('div', 'tt-timeline')
  if (!entries.length) box.appendChild(el('p', 'tt-muted', 'Noch keine Kommentare.'))
  for (const e of entries) {
    if (e.kind === 'change') {
      const h = e.h
      const line = el('div', 'tt-change')
      const label = HISTORY_LABEL[h.field.toLowerCase()] || h.field
      line.append(
        el('span', null, `${label}: `),
        el('s', null, h.from || '–'),
        el('span', null, ' → '),
        el('b', null, h.to || '–'),
        el('span', 'tt-muted', ` · ${h.author} · ${fmtDateTime(h.created)}`))
      box.appendChild(line)
      continue
    }
    const c = e.c
    const node = el('div', `tt-comment${c.mine ? ' mine' : ''}${c.public === false ? ' internal' : ''}`)
    const head = el('div', 'tt-comment-head')
    head.append(el('b', null, c.author || 'Unbekannt'), el('span', 'tt-muted', fmtDateTime(c.created)))
    if (c.public === false) head.appendChild(el('span', 'tt-badge internal', 'Intern'))
    else if (c.public === true) head.appendChild(el('span', 'tt-badge public', 'Öffentlich'))
    node.append(head, el('div', 'tt-text', c.body || ''))
    box.appendChild(node)
  }
  return box
}

function composer (t) {
  const wrap = el('form', 'tt-composer')
  wrap.autocomplete = 'off'
  const text = el('textarea')
  text.placeholder = 'Kommentar schreiben …  (Strg+Enter sendet)'
  text.rows = 3
  text.setAttribute('aria-label', 'Kommentar')

  let isPublic = false
  const toggle = el('div', 'tt-visibility')
  toggle.setAttribute('role', 'radiogroup')
  const internal = el('button', 'active', 'Intern')
  const customer = el('button', null, 'An Kunde')
  const send = el('button', 'btn btn-primary', 'Intern senden')
  const setVisibility = (pub) => {
    isPublic = pub
    internal.classList.toggle('active', !pub)
    customer.classList.toggle('active', pub)
    send.textContent = pub ? 'An Kunde senden' : 'Intern senden'
    wrap.classList.toggle('public', pub)
  }
  for (const btn of [internal, customer]) btn.type = 'button'
  internal.title = 'Nur für das Team sichtbar'
  customer.title = 'Der Kunde sieht den Kommentar und bekommt eine Mail'
  internal.addEventListener('click', () => setVisibility(false))
  customer.addEventListener('click', () => setVisibility(true))
  toggle.append(internal, customer)

  const status = el('span', 'tt-send-state')
  send.type = 'submit'
  const foot = el('div', 'tt-composer-foot')
  foot.append(toggle, status, send)
  wrap.append(text, foot)

  text.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); wrap.requestSubmit() }
  })
  wrap.addEventListener('submit', async (e) => {
    e.preventDefault()
    const body = text.value.trim()
    if (!body) return
    send.disabled = true
    status.textContent = 'Wird gesendet …'
    status.classList.remove('problem')
    try {
      const res = await api.ticketComment(t.key, body, isPublic)
      if (!res.ok) throw new Error(res.error)
      text.value = ''
      status.textContent = isPublic ? 'An Kunde gesendet ✓' : 'Intern gespeichert ✓'
      await loadDetail(t.key)
    } catch (err) {
      status.textContent = `NICHT gesendet: ${err.message}`
      status.classList.add('problem')
      api.log(`kommentar ${t.key} FEHLER: ${err.message}`)
    }
    send.disabled = false
  })
  return wrap
}

function renderDetail () {
  const pane = $('tt-detail')
  const open = !!view.selected
  pane.hidden = !open
  $('tickets-tool').classList.toggle('has-detail', open)
  if (!open) {
    pane.replaceChildren()
    return
  }

  const issue = view.detail || view.items.find((i) => i.key === view.selected) || { key: view.selected, summary: '' }
  const head = el('header', 'tt-detail-head')
  const top = el('div', 'tt-detail-top')
  const keyBtn = el('button', 'tt-key-link', issue.key)
  keyBtn.type = 'button'
  keyBtn.title = 'In Jira öffnen'
  keyBtn.addEventListener('click', () => issue.url && openTicket(issue))
  const close = el('button', 'icon-btn')
  close.type = 'button'
  close.title = 'Schliessen (Esc)'
  close.setAttribute('aria-label', 'Schliessen')
  close.appendChild(icon(ICONS.x))
  close.addEventListener('click', closeDetail)
  const pills = el('div', 'tt-pills')
  if (issue.type) pills.appendChild(el('span', 'tt-pill', issue.type))
  if (issue.status) pills.appendChild(el('span', 'tt-pill status', issue.status))
  if (issue.priority) pills.appendChild(el('span', `prio ${prioClass(issue.priority)}`, issue.priority))
  if (issue.url) pills.appendChild(statusChip(issue, render))
  top.append(keyBtn, pills, close)
  head.append(top, el('h2', null, issue.summary))

  const body = el('div', 'tt-detail-body')
  if (view.detailError) {
    body.appendChild(el('div', 'error', view.detailError))
  } else if (!view.detail) {
    body.appendChild(el('p', 'tt-muted', 'Lädt Ticket …'))
  } else {
    const t = view.detail
    const reporter = el('span', null, t.reporter || '–')
    if (t.reporterEmail) {
      const mail = el('button', 'link-btn', t.reporterEmail)
      mail.type = 'button'
      mail.title = 'Adresse kopieren'
      mail.addEventListener('click', () => { api.copy(t.reporterEmail); mail.textContent = 'kopiert ✓' })
      reporter.append(document.createTextNode(' · '), mail)
    }
    const meta = el('div', 'tt-meta')
    meta.append(
      metaRow('Melder', reporter),
      metaRow('Bearbeiter', t.assignee),
      metaRow('Erstellt', fmtDateTime(t.created)),
      metaRow('Aktivität', t.updated ? `${relativeTime(new Date(t.updated))} · ${fmtDateTime(t.updated)}` : ''),
      metaRow('Fällig', t.due ? fmtShortDate(new Date(t.due)) : ''),
      metaRow('Lösung', t.resolution ? `${t.resolution} · ${fmtDateTime(t.resolved)}` : ''))
    if (t.labels?.length) meta.appendChild(metaRow('Labels', t.labels.join(', ')))

    // Platz für die Ticket-KI: hier steht später ihre Zusammenfassung und der nächste Schritt.
    const entry = entryOf(t.key)
    const ai = el('section', `tt-ai${entry.aiSummary ? '' : ' empty'}`)
    ai.append(el('h3', null, '✦ KI-Zusammenfassung'),
      el('p', null, entry.aiSummary || 'Kommt mit der Ticket-KI: worum es geht, was bisher passiert ist und was als Nächstes zu tun ist.'))

    const desc = el('section', 'tt-section')
    desc.append(el('h3', null, 'Beschreibung'), el('div', 'tt-text', t.description || 'Keine Beschreibung.'))

    body.append(meta, ai, desc)

    if (t.attachments?.length) {
      const files = el('section', 'tt-section')
      files.appendChild(el('h3', null, `Anhänge (${t.attachments.length})`))
      const list = el('div', 'tt-files')
      for (const a of t.attachments) {
        const file = el('button', 'tt-file')
        file.type = 'button'
        file.title = 'Im Browser öffnen'
        file.append(el('span', null, a.name), el('span', 'tt-muted', fmtSize(a.size)))
        file.addEventListener('click', () => api.openInBrowser(a.url))
        list.appendChild(file)
      }
      files.appendChild(list)
      body.appendChild(files)
    }

    const history = el('section', 'tt-section')
    history.append(el('h3', null, `Verlauf (${t.comments.length} Kommentare)`), timeline(t))
    body.appendChild(history)
  }

  pane.replaceChildren(head, body)
  // Oben beginnen (Melder, Beschreibung); der Verlauf folgt darunter, neueste Einträge zuletzt.
  if (view.detail) pane.appendChild(composer(view.detail))
}

/* ------------------------------------------------------------ tastatur */

function moveSelection (step) {
  const items = sortedItems()
  if (!items.length) return
  const i = items.findIndex((x) => x.key === view.selected)
  const next = items[Math.min(items.length - 1, Math.max(0, i < 0 ? 0 : i + step))]
  loadDetail(next.key)
  $('tt-list').querySelector(`.tt-row[data-key="${next.key}"]`)?.scrollIntoView({ block: 'nearest' })
}

function onKey (e) {
  if (currentView() !== 'tickets' || !$('dialog').hidden) return
  const ctrl = e.ctrlKey || e.metaKey
  const typing = e.target.matches?.('input, textarea')
  if (ctrl && e.key.toLowerCase() === 'f') { e.preventDefault(); $('tt-search').focus(); $('tt-search').select() }
  else if (ctrl && e.key.toLowerCase() === 'r') { e.preventDefault(); load() }
  else if (e.key === 'Escape' && !isPopoverOpen()) {
    if (typing && e.target.id === 'tt-search' && (view.filter || view.query)) {
      e.target.value = ''
      view.filter = ''
      if (view.query) { view.query = ''; load() } else renderList()
    } else if (view.selected && !typing) closeDetail()
  } else if (!typing && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault()
    moveSelection(e.key === 'ArrowDown' ? 1 : -1)
  }
}

/* -------------------------------------------------------------- start */

export function initTicketsTool () {
  const modes = document.querySelector('.tt-modes')
  for (const m of MODES) {
    const btn = el('button', null, m.label)
    btn.type = 'button'
    btn.dataset.mode = m.id
    btn.title = m.hint
    btn.setAttribute('role', 'tab')
    btn.addEventListener('click', () => {
      view.mode = m.id
      view.query = ''
      view.items = []
      closeDetail()
      load()
    })
    modes.appendChild(btn)
  }

  const search = $('tt-search')
  search.addEventListener('input', () => {
    view.filter = search.value
    renderList()
  })
  // Enter: im ganzen Projekt suchen (Nummer oder Text), nicht nur in der geladenen Liste.
  search.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !search.value.trim()) return
    e.preventDefault()
    view.query = search.value.trim()
    view.filter = ''
    search.value = ''
    view.items = []
    load()
  })
  $('tt-query-clear').addEventListener('click', () => {
    view.query = ''
    view.items = []
    load()
  })
  $('tt-refresh').addEventListener('click', () => load())
  document.addEventListener('keydown', onKey)

  // Beim Öffnen laden – höchstens jede Minute neu, sonst die geladene Liste zeigen.
  const activate = () => {
    if (Date.now() - view.loadedAt > 60_000) load({ quiet: view.items.length > 0 })
    else render()
  }
  onView((v) => { if (v === 'tickets') activate() })
  if (currentView() === 'tickets') activate()

  // Im Hintergrund wie das Dayboard aktuell halten, solange das Werkzeug offen ist.
  setInterval(() => {
    if (currentView() === 'tickets' && !document.hidden) load({ quiet: true })
  }, Math.max(1, Number(state.config?.refreshMinutes) || 10) * 60_000)
}
