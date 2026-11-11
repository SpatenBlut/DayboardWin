// Werkzeug „Tickets“: der Service Desk für grosse Bildschirme – kompakt wie
// Jira, aber im Stil des HUB. Links eine dichte Liste (neueste oben, sortierbar,
// sofort filterbar), rechts das gewählte Ticket mit Beschreibung, Anhängen,
// Verlauf und einem Feld zum Kommentieren (intern oder an den Kunden).
// Notizen und Zusammenfassung sind lokal (ticket-status.json) und kommen auch von
// der Ticket-KI; gesendet wird nur, was hier jemand von Hand abschickt.

import { api } from './api.js'
import { state, entryOf, statusDef, ownStatuses, saveConfig, notesOf, setEntry, onData, isUnread, markRead, dataChanged, markNotebookRequests, hasChecklist, setNotebook } from './state.js'
import { $, el, icon, ICONS, fmtShortDate, fmtTime, relativeTime, growToDouble } from './util.js'
import { onView, currentView, showView } from './hub.js'
import { statusChip, prioClass, openTicket } from './tickets.js'
import { isPopoverOpen, openPopover, menuItem } from './popover.js'
import { initSegmented } from './segmented.js'
import { notesSection } from './ticket-notes.js'
import { checklistSection, applyDetected, checklistSummary } from './ticket-checklist.js'
import { openInTicketAi } from './ticket-ai.js'

const MODES = [
  { id: 'queue', label: 'Queue', hint: 'Deine Queue – dieselben Tickets wie auf dem Desktop' },
  { id: 'open', label: 'Alle offenen', hint: 'Alle offenen Tickets im Projekt' },
  { id: 'done', label: 'Erledigt', hint: 'Deine Tickets, in den letzten 14 Tagen erledigt' }
]

/** Stelle in der Liste der Einstellungen; ohne Status zählt „Kein Status“, ein gelöschter Status ganz hinten. */
function ownStatusRank (issue) {
  const id = entryOf(issue.key).status
  const rank = ownStatuses().findIndex((s) => (id ? s.id === id : s.default))
  return rank < 0 ? Infinity : rank
}

/** Spalten der Liste; sort: Wert zum Sortieren (fehlt = nicht sortierbar). */
const COLUMNS = [
  { id: 'key', label: 'Nr.', sort: (i) => Number(i.key.split('-')[1]) || 0 },
  { id: 'summary', label: 'Titel', sort: (i) => i.summary.toLocaleLowerCase('de-CH') },
  { id: 'reporter', label: 'Melder', sort: (i) => (i.reporter || '').toLocaleLowerCase('de-CH') },
  { id: 'assignee', label: 'Bearbeiter', sort: (i) => (i.assignee || '~').toLocaleLowerCase('de-CH') },
  { id: 'status', label: 'Jira-Status', sort: (i) => i.status || '' },
  { id: 'approval', label: 'Freigabe', sort: (i) => APPROVAL_RANK[approvalOf(i.key)?.state] ?? 9 },
  { id: 'own', label: 'Mein Status', sort: ownStatusRank },
  { id: 'note', label: 'Notiz' },
  { id: 'priority', label: 'Prio', sort: (i) => PRIO_RANK[(i.priority || '').toLowerCase()] ?? 9 },
  { id: 'created', label: 'Erstellt', sort: (i) => Date.parse(i.created || '') || 0 },
  { id: 'updated', label: 'Aktivität', sort: (i) => Date.parse(i.updated || '') || 0 }
]

const APPROVAL_RANK = { pending: 0, declined: 1, approved: 2 }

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
  approvals: new Map(), // Schlüssel → Freigaben (Liste), nachgeladen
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
  try {
    const res = await api.ticketsList(view.query ? 'search' : view.mode, view.query)
    if (res.ok) {
      view.items = res.items
      markNotebookRequests(res.items)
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
  render()
  loadApprovals()
}

/**
 * Freigaben nachladen – nur für Tickets, die eine haben können (Typ „… with
 * Approvals“ oder Status mit „approval“), in Paketen, ohne die Liste aufzuhalten.
 */
async function loadApprovals () {
  const keys = view.items
    .filter((i) => /approv/i.test(`${i.type} ${i.status}`))
    .map((i) => i.key)
  for (let i = 0; i < keys.length; i += 25) {
    try {
      const res = await api.ticketApprovals(keys.slice(i, i + 25))
      if (!res.ok) break
      for (const [key, list] of Object.entries(res.approvals)) view.approvals.set(key, list)
      renderList()
    } catch (err) {
      api.log(`freigaben laden FEHLER: ${err.message}`)
      break
    }
  }
}

/** Kurzfassung: der neueste Freigabe-Schritt eines Tickets. */
function approvalOf (key) {
  const list = view.approvals.get(key)
  if (!list?.length) return null
  const last = list[list.length - 1]
  const pending = last.approvers.filter((a) => a.decision === 'pending').map((a) => a.name)
  const decided = last.approvers.filter((a) => a.decision === last.decision).map((a) => a.name)
  return { state: last.decision, pending, decided, name: last.name, at: last.completed }
}

const APPROVAL_TEXT = { approved: 'Genehmigt', declined: 'Abgelehnt', pending: 'Ausstehend' }

function approvalCell (issue) {
  const cell = el('span', 'tt-approval')
  const a = approvalOf(issue.key)
  if (!a) return cell
  const chip = el('span', `tt-appr ${a.state}`)
  const who = a.state === 'pending' ? a.pending : a.decided
  // Ausstehend schlicht als Text – wer noch genehmigen muss, steht im Tooltip und im Detail.
  if (a.state !== 'pending') chip.appendChild(el('span', 'tt-appr-mark', a.state === 'approved' ? '✓' : '✕'))
  chip.appendChild(el('span', null, APPROVAL_TEXT[a.state]))
  chip.title = `${a.name || 'Freigabe'}: ${APPROVAL_TEXT[a.state]}` +
    (who.length ? `\n${a.state === 'pending' ? 'Wartet auf' : 'Von'}: ${who.join(', ')}` : '') +
    (a.at ? `\n${fmtDateTime(a.at)}` : '')
  cell.appendChild(chip)
  return cell
}

/** Von aussen (z. B. Desktop): Werkzeug öffnen und dieses Ticket im Detail zeigen. */
export function showTicketInTool (key) {
  showView('tickets')
  loadDetail(key)
}

async function loadDetail (key) {
  view.selected = key
  view.detail = null
  view.detailError = ''
  // Auch die anderen Anzeigen sollen nicht mehr leuchten.
  if (markRead(view.items.find((i) => i.key === key))) dataChanged()
  renderList()
  renderDetail()
  try {
    const res = await api.ticketDetail(key)
    if (view.selected !== key) return // inzwischen ein anderes gewählt
    if (res.ok) {
      view.detail = res.ticket
      dropIfResolved(res.ticket)
    } else view.detailError = res.error
  } catch (err) {
    if (view.selected !== key) return
    view.detailError = err.message
  }
  renderDetail()
}

let detailRefreshing = false

/**
 * Das Detail ist frischer als die Liste: zeigt es ein gelöstes Ticket, gehört es
 * nicht mehr in Queue/Alle offenen. Das offene Detail bleibt stehen.
 */
function dropIfResolved (ticket) {
  if (view.query || view.mode === 'done' || !(ticket.resolution || ticket.statusCategory === 'done')) return
  const left = view.items.filter((i) => i.key !== ticket.key)
  if (left.length === view.items.length) return
  view.items = left
  view.total = Math.max(left.length, view.total - 1)
  renderList()
}

/**
 * Offenes Ticket hat sich in Jira geändert: Status, Angaben und Verlauf ersetzen.
 * Nicht das ganze Detail neu aufbauen – Kommentar- und Notizentwürfe bleiben stehen.
 */
async function refreshDetail (key) {
  if (detailRefreshing) return
  detailRefreshing = true
  try {
    const res = await api.ticketDetail(key)
    if (res.ok && view.selected === key && view.detail?.key === key) {
      view.detail = res.ticket
      dropIfResolved(res.ticket)
      const pane = $('tt-detail')
      pane.querySelector('.tt-pills')?.replaceWith(detailPills(res.ticket))
      pane.querySelector('.tt-meta')?.replaceWith(metaSection(res.ticket))
      pane.querySelector('.tt-history')?.replaceWith(historySection(res.ticket))
    }
  } catch (err) {
    api.log(`ticket ${key} nachladen FEHLER: ${err.message}`)
  }
  detailRefreshing = false
}

/** Die Queue lädt main.js ohnehin regelmässig – dieselbe Liste auch hier zeigen, sofort. */
let syncedIssues = null
function syncQueue () {
  if (state.issues === syncedIssues) return
  const before = syncedIssues
  syncedIssues = state.issues
  const open = state.issues.find((i) => i.key === view.selected)
  const leftQueue = !open && before?.some((i) => i.key === view.selected)
  if (view.detail?.key === view.selected && (leftQueue || Date.parse(open?.updated) > Date.parse(view.detail.updated))) {
    refreshDetail(view.selected)
  }
  if (view.mode !== 'queue' || view.query || !view.loadedAt) return
  view.items = state.issues
  view.total = state.issues.length
  view.loadedAt = Date.now()
  renderList()
}

function closeDetail () {
  view.selected = null
  view.detail = null
  renderList()
  renderDetail()
}

/* -------------------------------------------------------------- liste */

function matchesFilter (issue) {
  const terms = view.filter.toLocaleLowerCase('de-CH').split(/\s+/).filter(Boolean)
  if (!terms.length) return true
  const entry = entryOf(issue.key)
  const text = [issue.key, issue.summary, issue.reporter, issue.assignee, issue.status, issue.type, ...notesOf(issue.key).map((n) => n.text), hasChecklist(issue.key) ? checklistSummary(issue.key) : '',
    statusDef(entry.status)?.label].filter(Boolean).join(' ').toLocaleLowerCase('de-CH')
  return terms.every((t) => text.includes(t))
}

/** Die gewählte Sortierung steht in der Config, sie bleibt über Neustart und Update. */
function currentSort () {
  const saved = state.config?.ticketListSort
  const known = COLUMNS.some((c) => c.id === saved?.col && c.sort)
  return known ? { col: saved.col, dir: saved.dir < 0 ? -1 : 1 } : { col: 'created', dir: -1 }
}

function sortedItems () {
  const sort = currentSort()
  const col = COLUMNS.find((c) => c.id === sort.col)
  return view.items
    .filter(matchesFilter)
    .map((issue, index) => ({ issue, index, value: col.sort(issue) }))
    .sort((a, b) => (a.value < b.value ? -1 : a.value > b.value ? 1 : a.index - b.index) * sort.dir)
    .map((x) => x.issue)
}

function shortDate (iso) {
  const d = new Date(iso || '')
  if (Number.isNaN(d.getTime())) return ''
  return d.toDateString() === new Date().toDateString() ? fmtTime(d) : fmtShortDate(d)
}

function noteCell (issue) {
  const cell = el('span', 'tt-note')
  if (hasChecklist(issue.key)) {
    const text = `☑ ${checklistSummary(issue.key)}`
    cell.appendChild(el('span', null, text))
    cell.title = `Checkliste: ${text}`
    return cell
  }
  const notes = notesOf(issue.key)
  const newest = notes.at(-1)
  if (!newest) return cell
  const more = notes.length > 1 ? `\n(${notes.length} Notizen im Ticket)` : ''
  if (newest.by === 'ai') {
    cell.classList.add('ai')
    cell.title = `Notiz der Ticket-KI: ${newest.text}${more}`
    cell.append(el('span', 'tt-ai-mark', '✦'), el('span', null, newest.text))
  } else {
    cell.appendChild(el('span', null, newest.text))
    cell.title = `${newest.text}${more}`
  }
  return cell
}

function row (issue) {
  const node = el('div', 'tt-row')
  node.setAttribute('role', 'row')
  node.dataset.key = issue.key
  node.tabIndex = -1
  // Kommt ein Kommentar, während das Ticket offen ist, ist er gleich gelesen.
  if (issue.key === view.selected) {
    markRead(issue)
    node.classList.add('selected')
  }
  if (isUnread(issue)) node.classList.add('is-unread')

  const key = el('span', 'tt-key')
  key.append(el('span', 'tt-unread-dot'), el('span', null, issue.key))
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
    el('span', 'tt-assignee', issue.assignee || '–'),
    el('span', 'tt-status', issue.status || ''),
    approvalCell(issue),
    own,
    noteCell(issue),
    prio,
    el('span', 'tt-created', shortDate(issue.created)),
    updated)
  node.addEventListener('click', () => (view.selected === issue.key ? closeDetail() : loadDetail(issue.key)))
  node.addEventListener('dblclick', () => openTicket(issue))
  node.addEventListener('contextmenu', (e) => {
    e.preventDefault()
    rowMenu(issue, e.clientX, e.clientY)
  })
  return node
}

/** Rechtsklick auf ein Ticket: Notebook-Antrag an/aus, öffnen. */
function rowMenu (issue, x, y) {
  const on = hasChecklist(issue.key)
  const menu = el('div', 'tt-row-menu')
  menu.appendChild(menuItem(on ? 'Kein Notebook-Antrag' : 'Notebook-Antrag (Checkliste)', () => {
    setNotebook(issue.key, !on)
    render()
  }, { mark: on ? '✓' : '', hint: on ? '' : 'Notizen fallen weg' }))
  menu.appendChild(menuItem('Öffnen', () => loadDetail(issue.key)))
  menu.appendChild(menuItem('In Jira öffnen', () => openTicket(issue)))
  menu.appendChild(menuItem('In der Ticket-KI fragen', () => openInTicketAi(issue.key)))
  openPopover(menu, { x, y, className: 'tt-row-pop' })
}

function header () {
  const head = el('div', 'tt-row tt-head')
  head.setAttribute('role', 'row')
  const sort = currentSort()
  for (const col of COLUMNS) {
    const cell = el(col.sort ? 'button' : 'span', `tt-th tt-col-${col.id}`)
    cell.append(el('span', null, col.label))
    if (col.sort) {
      cell.type = 'button'
      cell.title = 'Sortieren'
      if (sort.col === col.id) {
        cell.classList.add('sorted')
        cell.appendChild(icon(sort.dir < 0 ? ICONS.down : ICONS.up))
      }
      cell.addEventListener('click', () => {
        saveConfig({
          ticketListSort: sort.col === col.id
            ? { col: col.id, dir: -sort.dir }
            // Daten und Prio zuerst absteigend/wichtigste, Texte aufsteigend
            : { col: col.id, dir: ['created', 'updated', 'key'].includes(col.id) ? -1 : 1 }
        })
        renderList()
      })
    }
    head.appendChild(cell)
  }
  return head
}

function renderList () {
  const list = $('tt-list')
  list.classList.toggle('is-queue', view.mode === 'queue' && !view.query)
  const items = sortedItems()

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

// Vom Host (JiraText.Clean) markiert: Erwähnungen als \u0001Name\u0002,
// eingebettete Bilder als \u0003Dateiname\u0004.
const MARKS = /\u0001([^\u0002]*)\u0002|\u0003([^\u0004]*)\u0004/g

/** Text mit Erwähnungen und Bildern als Knoten – nur textContent, kein HTML. */
function richText (text, className = 'tt-text') {
  const node = el('div', className)
  const source = text || ''
  let last = 0
  for (const m of source.matchAll(MARKS)) {
    if (m.index > last) node.appendChild(document.createTextNode(source.slice(last, m.index)))
    if (m[1] !== undefined) {
      node.appendChild(el('span', 'tt-mention', `@${m[1]}`))
    } else {
      // Bild aus den Anhängen dieses Tickets; ohne passenden Anhang nur der Name.
      const file = view.detail?.attachments?.find((a) => a.name === m[2] && isImage(a))
      node.appendChild(file ? imageThumb(file, 'tt-inline-img') : el('span', 'tt-muted', `[Bild: ${m[2]}]`))
    }
    last = m.index + m[0].length
  }
  if (last < source.length) node.appendChild(document.createTextNode(source.slice(last)))
  return node
}

/* -------------------------------------------------------------- bilder */

const isImage = (a) => /^image\/(png|jpe?g|gif|webp|bmp)$/i.test(a.mime || '') ||
  (!a.mime && /\.(png|jpe?g|gif|webp|bmp)$/i.test(a.name || ''))

const imageCache = new Map() // URL → Promise<data:-URL>

/** Bild über den Host laden (mit Token, als data:-URL) – jedes nur einmal. */
function loadImage (url) {
  if (!imageCache.has(url)) {
    const p = api.ticketImage(url).then((res) => {
      if (!res.ok) throw new Error(res.error)
      return res.dataUrl
    })
    p.catch(() => imageCache.delete(url)) // beim nächsten Mal erneut versuchen
    imageCache.set(url, p)
  }
  return imageCache.get(url)
}

/** Vorschaubild; ein Klick zeigt es gross. */
function imageThumb (a, className = 'tt-thumb') {
  const btn = el('button', className)
  btn.type = 'button'
  btn.title = `${a.name} – gross anzeigen`
  const img = el('img')
  img.alt = a.name
  img.decoding = 'async'
  btn.appendChild(img)
  if (className === 'tt-thumb') btn.appendChild(el('span', 'tt-thumb-name', a.name))
  // Im Text das ganze Bild, im Raster das kleinere Vorschaubild von Jira.
  loadImage(className === 'tt-thumb' && a.thumbnail ? a.thumbnail : a.url)
    .then((src) => { img.src = src })
    .catch(() => { btn.classList.add('broken'); img.replaceWith(el('span', 'tt-muted', 'Bild nicht ladbar')) })
  btn.addEventListener('click', () => openLightbox(a))
  return btn
}

function openLightbox (a) {
  const overlay = el('div', 'tt-lightbox')
  overlay.setAttribute('role', 'dialog')
  overlay.setAttribute('aria-label', a.name)
  const img = el('img')
  img.alt = a.name
  const bar = el('div', 'tt-lightbox-bar')
  const open = el('button', 'btn btn-ghost', 'Im Browser öffnen')
  open.type = 'button'
  open.addEventListener('click', (e) => { e.stopPropagation(); api.openInBrowser(a.url) })
  bar.append(el('span', null, a.name), open)
  overlay.append(img, bar)
  const close = () => {
    document.removeEventListener('keydown', onKey, true)
    overlay.remove()
  }
  const onKey = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close() }
  }
  overlay.addEventListener('click', close)
  document.addEventListener('keydown', onKey, true)
  document.body.appendChild(overlay)
  loadImage(a.url).then((src) => { img.src = src }).catch(() => img.replaceWith(el('p', 'tt-muted', 'Bild nicht ladbar')))
}

/* ----------------------------------------------------------- freigaben */

const DECISION_TEXT = { approved: 'genehmigt', declined: 'abgelehnt', pending: 'ausstehend' }

function approvalSection (approvals) {
  const box = el('section', 'tt-section')
  box.appendChild(el('h3', null, 'Freigabe'))
  for (const a of approvals) {
    const card = el('div', `tt-approval-card ${a.decision}`)
    const head = el('div', 'tt-approval-head')
    head.append(el('b', null, a.name || 'Freigabe'),
      el('span', `tt-appr ${a.decision}`, APPROVAL_TEXT[a.decision] || a.decision))
    if (a.completed) head.appendChild(el('span', 'tt-muted', fmtDateTime(a.completed)))
    const people = el('div', 'tt-approvers')
    for (const p of a.approvers) {
      const person = el('span', `tt-approver ${p.decision}`)
      person.append(el('span', null, p.name), el('span', 'tt-muted', DECISION_TEXT[p.decision] || p.decision))
      people.appendChild(person)
    }
    card.append(head, people)
    box.appendChild(card)
  }
  return box
}

/**
 * Kommentare, der neueste oben, der älteste unten. Status- und
 * Bearbeiterwechsel (t.history) werden bewusst nicht gezeigt; sie bleiben in den
 * Daten für die Ticket-KI.
 */
function timeline (t) {
  const comments = [...t.comments].sort((a, b) => Date.parse(b.created) - Date.parse(a.created))
  const box = el('div', 'tt-timeline')
  if (!comments.length) box.appendChild(el('p', 'tt-muted', 'Noch keine Kommentare.'))
  for (const c of comments) {
    const node = el('div', `tt-comment${c.mine ? ' mine' : ''}${c.public === false ? ' internal' : ''}`)
    const head = el('div', 'tt-comment-head')
    head.append(el('b', null, c.author || 'Unbekannt'), el('span', 'tt-muted', fmtDateTime(c.created)))
    if (c.public === false) head.appendChild(el('span', 'tt-badge internal', 'Intern'))
    else if (c.public === true) head.appendChild(el('span', 'tt-badge public', 'Öffentlich'))
    node.append(head, richText(c.body))
    box.appendChild(node)
  }
  return box
}

/**
 * @-Erwähnungen im Kommentarfeld: „@“ zeigt sofort die Leute im Ticket (Melder zuerst),
 * mit jedem Buchstaben passende, ab zwei Buchstaben auch aus der Jira-Suche. Pfeiltasten
 * wählen, Enter/Tab/Klick übernimmt „@Anzeigename“. Beim Senden wird
 * daraus [~benutzername] – so taggt Jira die Person wirklich (Benachrichtigung).
 */
const MAX_MENTIONS = 8

function mentionPicker (text, t) {
  const chosen = new Map() // Anzeigename → Benutzername
  const list = el('div', 'tt-mention-list')
  list.hidden = true
  list.setAttribute('role', 'listbox')
  let users = []
  let active = 0
  let range = null // Stelle von „@suche“ im Text
  let timer = null
  let seq = 0

  const close = () => {
    clearTimeout(timer)
    seq++
    list.hidden = true
    users = []
    range = null
  }

  function pick (user) {
    if (!range || !user) return
    const insert = `@${user.display} `
    text.value = text.value.slice(0, range.start) + insert + text.value.slice(range.end)
    const caret = range.start + insert.length
    text.setSelectionRange(caret, caret)
    chosen.set(user.display, user.name)
    close()
    text.focus()
  }

  function show () {
    list.replaceChildren()
    users.forEach((user, i) => {
      const item = el('button', `tt-mention-item${i === active ? ' active' : ''}`)
      item.type = 'button'
      item.setAttribute('role', 'option')
      item.append(el('b', null, user.display), el('span', 'tt-muted', [user.role, user.email || user.name].filter(Boolean).join(' · ')))
      // mousedown statt click: das Textfeld behält den Fokus.
      item.addEventListener('mousedown', (e) => { e.preventDefault(); pick(user) })
      list.appendChild(item)
    })
    list.hidden = !users.length
  }

  text.addEventListener('input', () => {
    const before = text.value.slice(0, text.selectionStart)
    const m = /(^|\s)@([^\s@[\]]{0,30})$/.exec(before)
    if (!m) return close()
    clearTimeout(timer)
    range = { start: before.length - m[2].length - 1, end: before.length }
    const mine = ++seq
    const query = m[2].toLocaleLowerCase('de-CH')
    const inTicket = (t.participants || []).filter((u) => [u.display, u.name, u.email].some((v) => (v || '').toLocaleLowerCase('de-CH').includes(query)))
    users = inTicket.slice(0, MAX_MENTIONS)
    active = 0
    show()
    if (m[2].length < 2) return
    timer = setTimeout(async () => {
      try {
        const res = await api.ticketUsers(t.key, m[2])
        if (mine !== seq || !res.ok) return
        const others = res.users.filter((u) => !inTicket.some((known) => known.name === u.name))
        users = [...inTicket, ...others].slice(0, MAX_MENTIONS)
        active = Math.min(active, Math.max(users.length - 1, 0))
        show()
      } catch (err) {
        api.log(`erwähnung suchen FEHLER: ${err.message}`)
      }
    }, 220)
  })

  // Vor den übrigen Tasten-Handlern des Feldes registriert: solange die Liste
  // offen ist, gehören Pfeile, Enter, Tab und Esc ihr.
  text.addEventListener('keydown', (e) => {
    if (list.hidden) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + users.length) % users.length
      show()
    } else if ((e.key === 'Enter' && !e.ctrlKey && !e.metaKey) || e.key === 'Tab') {
      e.preventDefault()
      e.stopImmediatePropagation()
      pick(users[active])
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
    }
  })
  text.addEventListener('blur', () => setTimeout(close, 150))

  return {
    list,
    /** @Anzeigename → [~benutzername] (längste Namen zuerst, falls einer im anderen steckt). */
    toJira: (body) => [...chosen].sort((a, b) => b[0].length - a[0].length)
      .reduce((out, [display, name]) => out.split(`@${display}`).join(`[~${name}]`), body),
    reset: () => { chosen.clear(); close() }
  }
}

/** Was die KI für einen Antwort-Entwurf braucht – ohne Anhänge und Bilder. */
function replyInput (t) {
  return {
    key: t.key,
    summary: t.summary,
    type: t.type,
    reporter: t.reporter,
    description: t.description,
    comments: t.comments.map((c) => ({ author: c.author, mine: c.mine, public: c.public, created: c.created, body: c.body }))
  }
}

/**
 * Kommentarfeld: links „Mit KI verbessern“ bzw. bei leerem Feld „Antwort generieren“
 * (Modell aus Einstellungen → KI, ersetzt nur den Text), rechts
 * zwei Sende-Knöpfe – intern (nur Team) und an den Kunden (er bekommt eine Mail).
 * Strg+Enter sendet sicherheitshalber intern. @ erwähnt jemanden (mentionPicker).
 */
function composer (t) {
  const wrap = el('form', 'tt-composer')
  wrap.autocomplete = 'off'
  const text = el('textarea')
  text.placeholder = 'Kommentar schreiben …  (@ erwähnt jemanden, Strg+Enter sendet intern)'
  text.rows = 3
  text.setAttribute('aria-label', 'Kommentar')
  const mentions = mentionPicker(text, t)

  // Leeres Feld: „Antwort generieren“ (mit deinen früheren Antworten als Vorbild), sonst „Mit KI verbessern“.
  const improve = el('button', 'btn btn-ghost tt-ai-btn')
  improve.type = 'button'
  const improveLabel = document.createTextNode('')
  improve.append(el('span', 'tt-ai-mark', '✦'), improveLabel)
  const fitHeight = growToDouble(text)
  const updateImprove = () => {
    fitHeight()
    const empty = !text.value.trim()
    improveLabel.textContent = empty ? ' Antwort generieren' : ' Mit KI verbessern'
    improve.title = empty
      ? 'Entwirft eine Antwort im Stil deiner früheren Antworten auf ähnliche Tickets – mit dem Modell aus Einstellungen → KI. Im Ticket wird nichts gesendet'
      : 'Rechtschreibung und Formulierung verbessern – mit dem Modell aus Einstellungen → KI. Im Ticket wird nichts gesendet'
  }
  updateImprove()
  text.addEventListener('input', updateImprove)

  const status = el('span', 'tt-send-state')
  const internal = el('button', 'btn btn-ghost tt-send-internal', 'Intern senden')
  internal.type = 'button'
  internal.title = 'Nur für das Team sichtbar (Strg+Enter)'
  const customer = el('button', 'btn btn-primary tt-send-public', 'An Kunde senden')
  customer.type = 'button'
  customer.title = 'Der Kunde sieht den Kommentar und bekommt eine Mail'

  const foot = el('div', 'tt-composer-foot')
  foot.append(improve, status, internal, customer)
  wrap.append(mentions.list, text, foot)

  /** kind: 'ok' (grün), 'problem' (rot) oder 'info' (grau). */
  const showStatus = (message, kind = 'ok') => {
    status.textContent = message
    status.classList.toggle('problem', kind === 'problem')
    status.classList.toggle('info', kind === 'info')
  }

  // Die KI ersetzt nur den Text im Feld – gesendet wird erst mit einem der Sende-Knöpfe.
  improve.addEventListener('click', async () => {
    const draft = text.value.trim()
    const generate = !draft
    // Während die KI arbeitet, nichts senden – sonst ginge der alte Text raus.
    improve.disabled = text.readOnly = internal.disabled = customer.disabled = true
    const ai = await api.aiState().catch(() => null)
    const doing = generate ? 'schreibt einen Entwurf' : 'verbessert den Text'
    showStatus(ai?.loaded ? `KI ${doing} …` : `KI wird geladen und ${doing} …`, 'info')
    try {
      // view.detail: im Hintergrund nachgeladene Kommentare zählen mit.
      const res = generate ? await api.aiReply(replyInput(view.detail?.key === t.key ? view.detail : t)) : await api.aiImprove(draft)
      if (!res.ok) throw new Error(res.error)
      // Inzwischen anderes Ticket geöffnet? Dann gibt es dieses Feld nicht mehr.
      if (!text.isConnected) return
      const before = text.value
      text.value = res.text
      updateImprove()
      showStatus(generate
        ? `Entwurf${res.examples ? ` (Vorbild: ${res.examples} frühere Antworten)` : ''} – prüfen, gesendet wird nichts. `
        : 'Verbessert – noch nicht gesendet. ', 'ok')
      const undo = el('button', 'link-btn', generate ? 'Verwerfen' : 'Rückgängig')
      undo.type = 'button'
      undo.addEventListener('click', () => {
        text.value = before
        updateImprove()
        showStatus(generate ? 'Entwurf verworfen.' : 'Ursprünglicher Text wiederhergestellt.', 'info')
        text.focus()
      })
      status.appendChild(undo)
      text.focus()
    } catch (err) {
      showStatus(err.message, 'problem')
      api.log(`ki ${generate ? 'antwort' : 'verbessern'} ${t.key} FEHLER: ${err.message}`)
    } finally {
      improve.disabled = text.readOnly = internal.disabled = customer.disabled = false
    }
  })

  async function send (isPublic) {
    const body = mentions.toJira(text.value.trim())
    if (improve.disabled || internal.disabled) return // KI arbeitet oder es wird schon gesendet
    if (!body) {
      text.focus()
      return
    }
    internal.disabled = customer.disabled = true
    showStatus('Wird gesendet …', 'info')
    try {
      const res = await api.ticketComment(t.key, body, isPublic)
      if (!res.ok) throw new Error(res.error)
      text.value = ''
      updateImprove()
      mentions.reset()
      showStatus(isPublic ? 'An Kunde gesendet ✓' : 'Intern gespeichert ✓')
      await loadDetail(t.key)
    } catch (err) {
      showStatus(`NICHT gesendet: ${err.message}`, 'problem')
      api.log(`kommentar ${t.key} FEHLER: ${err.message}`)
    }
    internal.disabled = customer.disabled = false
  }

  internal.addEventListener('click', () => send(false))
  customer.addEventListener('click', () => send(true))
  wrap.addEventListener('submit', (e) => { e.preventDefault(); send(false) })
  text.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(false) }
  })
  return wrap
}

const summarizing = new Set() // Schlüssel, die die KI gerade zusammenfasst

/** KI-Zusammenfassung: bleibt beim Ticket gespeichert, nur auf diesem PC. */
function summarySection (key) {
  const section = el('section', 'tt-ai')
  const paint = (problem = '') => {
    const { aiSummary } = entryOf(key)
    const busy = summarizing.has(key)
    section.classList.toggle('empty', !aiSummary)
    const head = el('div', 'tt-ai-head')
    const run = el('button', 'btn btn-ghost tt-ai-btn', busy ? 'Liest das Ticket …' : aiSummary ? 'Neu' : 'Zusammenfassen')
    run.type = 'button'
    run.disabled = busy
    run.title = 'Die KI (Modell aus Einstellungen → KI) liest das Ticket und fasst es zusammen'
    run.addEventListener('click', async () => {
      summarizing.add(key)
      paint()
      let failed = ''
      try {
        const res = await api.ticketAiSummary(key)
        if (!res.ok) throw new Error(res.error)
        setEntry(key, { aiSummary: res.text, aiSummaryAt: new Date().toISOString() })
      } catch (err) {
        failed = err.message
        api.log(`ki-zusammenfassung ${key} FEHLER: ${err.message}`)
      }
      summarizing.delete(key)
      if (section.isConnected) paint(failed)
    })
    head.append(el('h3', null, '✦ KI-Zusammenfassung'), run)
    const text = el('p', problem ? 'problem' : null, problem || aiSummary || 'Worum es geht, was bisher passiert ist und was als Nächstes zu tun ist – auf Knopfdruck von der KI.')
    section.replaceChildren(head, text)
  }
  paint()
  return section
}

function detailPills (issue) {
  const pills = el('div', 'tt-pills')
  if (issue.type) pills.appendChild(el('span', 'tt-pill', issue.type))
  if (issue.status) pills.appendChild(el('span', 'tt-pill status', issue.status))
  if (issue.priority) pills.appendChild(el('span', `prio ${prioClass(issue.priority)}`, issue.priority))
  if (issue.url) pills.appendChild(statusChip(issue, render))
  return pills
}

function metaSection (t) {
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
  return meta
}

/** Was im Antragsformular ausgefüllt wurde (Notebook-Modell, Tastatur, Lieferung …). */
function requestFieldsSection (fields) {
  const box = el('section', 'tt-section')
  box.appendChild(el('h3', null, 'Angaben im Antrag'))
  const grid = el('div', 'tt-meta tt-fields')
  for (const f of fields) {
    const value = richText(f.value, 'tt-field-value')
    value.title = f.value.replace(/[-]/g, '')
    grid.appendChild(metaRow(f.label, value))
  }
  box.appendChild(grid)
  return box
}

function historySection (t) {
  const history = el('section', 'tt-section tt-history')
  history.append(el('h3', null, `Verlauf (${t.comments.length} Kommentare)`), timeline(t))
  return history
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
  const pills = detailPills(issue)
  const askAi = el('button', 'btn btn-ghost tt-ai-btn')
  askAi.type = 'button'
  askAi.title = 'Mit diesem Ticket in der Ticket-KI weiterfragen'
  askAi.append(el('span', 'tt-ai-mark', '✦'), document.createTextNode(' Ticket-KI'))
  askAi.addEventListener('click', () => openInTicketAi(issue.key))
  top.append(keyBtn, pills, askAi, close)
  head.append(top, el('h2', null, issue.summary))

  const body = el('div', 'tt-detail-body')
  if (view.detailError) {
    body.appendChild(el('div', 'error', view.detailError))
  } else if (!view.detail) {
    body.appendChild(el('p', 'tt-muted', 'Lädt Ticket …'))
  } else {
    const t = view.detail
    const meta = metaSection(t)

    const desc = el('section', 'tt-section')
    desc.append(el('h3', null, 'Beschreibung'), richText(t.description || 'Keine Beschreibung.'))

    body.append(meta, summarySection(t.key))
    markNotebookRequests([t])
    if (hasChecklist(t.key)) {
      // Notebook-Antrag: nur die Checkliste, keine Notizen.
      if (applyDetected(t)) renderList()
      body.appendChild(checklistSection(t, renderList))
    } else {
      body.appendChild(notesSection(t.key, renderList))
    }
    if (t.approvals?.length) {
      view.approvals.set(t.key, t.approvals) // Liste gleich mitaktualisieren
      body.appendChild(approvalSection(t.approvals))
    }
    if (t.fields?.length) body.appendChild(requestFieldsSection(t.fields))
    body.appendChild(desc)

    if (t.attachments?.length) {
      const files = el('section', 'tt-section')
      files.appendChild(el('h3', null, `Anhänge (${t.attachments.length})`))
      const images = t.attachments.filter(isImage)
      if (images.length) {
        const grid = el('div', 'tt-thumbs')
        for (const a of images) grid.appendChild(imageThumb(a))
        files.appendChild(grid)
      }
      const list = el('div', 'tt-files')
      for (const a of t.attachments.filter((x) => !isImage(x))) {
        const file = el('button', 'tt-file')
        file.type = 'button'
        file.title = 'Im Browser öffnen'
        file.append(el('span', null, a.name), el('span', 'tt-muted', fmtSize(a.size)))
        file.addEventListener('click', () => api.openInBrowser(a.url))
        list.appendChild(file)
      }
      if (list.childElementCount) files.appendChild(list)
      body.appendChild(files)
    }

    body.appendChild(historySection(t))
  }

  pane.replaceChildren(head, body)
  // Oben beginnen (Melder, Beschreibung); der Verlauf folgt darunter, neueste Kommentare zuerst.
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
      renderModes() // Kapsel gleitet sofort, nicht erst nach dem Laden
      closeDetail()
      load()
    })
    modes.appendChild(btn)
  }

  initSegmented(modes)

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
    renderModes()
    load()
  })
  $('tt-query-clear').addEventListener('click', () => {
    view.query = ''
    view.items = []
    renderModes()
    load()
  })
  document.addEventListener('keydown', onKey)

  // Beim Öffnen laden – höchstens jede Minute neu, sonst die geladene Liste zeigen.
  const activate = () => {
    if (Date.now() - view.loadedAt > 60_000) load({ quiet: view.items.length > 0 })
    else render()
  }
  onView((v) => { if (v === 'tickets') activate() })
  if (currentView() === 'tickets') activate()
  onData(syncQueue)

  // Im Hintergrund aktuell halten, solange das Werkzeug offen ist.
  setInterval(() => {
    if (currentView() === 'tickets' && !document.hidden) load({ quiet: true })
  }, Math.max(1, Number(state.config?.refreshMinutes) || 10) * 60_000)
}
