// Werkzeug „Tickets“: der Service Desk für grosse Bildschirme – kompakt wie
// Jira, aber im Stil des HUB. Links eine dichte Liste (neueste oben, sortierbar,
// sofort filterbar), rechts das gewählte Ticket mit Beschreibung, Anhängen,
// Verlauf und einem Feld zum Kommentieren (intern oder an den Kunden).
// Notizen und Zusammenfassung sind lokal (ticket-status.json) und kommen auch von
// der Ticket-KI; gesendet wird nur, was hier jemand von Hand abschickt.

import { api } from './api.js'
import { state, entryOf, statusDef, ownStatuses, saveConfig, notesOf, setEntry, onData, isUnread, markRead, dataChanged, markPipelines, hasChecklist, setPipeline, pipelines, pipelineOf } from './state.js'
import { ticketTabs, tabRequest, tabItems } from './ticket-tabs.js'
import { $, el, icon, ICONS, fmtShortDate, fmtTime, relativeTime, growToDouble } from './util.js'
import { onView, currentView, currentTab, showView, openSettings } from './hub.js'
import { statusChip, prioClass, openTicket } from './tickets.js'
import { isPopoverOpen, openPopover, menuItem } from './popover.js'
import { initSegmented } from './segmented.js'
import { checklistSummary } from './ticket-checklist.js'
import { checkOnboardings, onboardingWarnings } from './ticket-onboarding.js'
import { parseOnboarding, monthGroups, fmtStart } from './onboarding-data.js'
import { openInTicketAi } from './ticket-ai.js'
import { onTeam } from './team-sync.js'
import { teammates, personName, personKeys, personStatus, personStatusRank, personNote, personText, ownerOf, notOthers } from './team-view.js'
import { createTicketPane, fmtDateTime, APPROVAL_TEXT, makeSplitter } from './ticket-detail.js'
import { moved, setTicketHooks } from './nav.js'
import { tabler } from './icons.js'
import { t } from './i18n.js'

/** Wessen Stand bei diesem Ticket gilt: die gewählte Person oder der Bearbeiter aus dem Team, sonst meiner (''). */
const whoseOf = (issue) => view.person || ownerOf(issue)

/** Stelle in der Liste der Einstellungen; ohne Status zählt „Kein Status“, ein gelöschter Status ganz hinten. */
function ownStatusRank (issue) {
  const person = whoseOf(issue)
  if (person) return personStatusRank(person, issue.key)
  const id = entryOf(issue.key).status
  const rank = ownStatuses().findIndex((s) => (id ? s.id === id : s.default))
  return rank < 0 ? Infinity : rank
}

/** Spalten der Liste; sort: Wert zum Sortieren (fehlt = nicht sortierbar). */
const COLUMNS = [
  { id: 'key', label: t('Nr.'), sort: (i) => Number(i.key.split('-')[1]) || 0 },
  { id: 'summary', label: t('Titel'), sort: (i) => i.summary.toLocaleLowerCase('de-CH') },
  { id: 'reporter', label: t('Melder'), sort: (i) => (i.reporter || '').toLocaleLowerCase('de-CH') },
  { id: 'assignee', label: t('Bearbeiter'), sort: (i) => (i.assignee || '~').toLocaleLowerCase('de-CH') },
  { id: 'status', label: t('Jira-Status'), sort: (i) => i.status || '' },
  { id: 'approval', label: t('Freigabe'), sort: (i) => APPROVAL_RANK[approvalOf(i.key)?.state] ?? 9 },
  { id: 'own', label: t('Mein Status'), sort: ownStatusRank },
  { id: 'note', label: t('Notiz') },
  { id: 'priority', label: t('Prio'), sort: (i) => PRIO_RANK[(i.priority || '').toLowerCase()] ?? 9 },
  { id: 'created', label: t('Erstellt'), sort: (i) => Date.parse(i.created || '') || 0 },
  { id: 'updated', label: t('Aktivität'), sort: (i) => Date.parse(i.updated || '') || 0 }
]

/** In der Ansicht „Eintritte“ zeigen diese Spalten, was dort zählt – gleiche Stellen, damit dieselben Breiten gelten. */
const ONBOARDING_LABELS = { reporter: t('Vorgesetzt'), assignee: t('Gerät'), note: t('Checkliste'), priority: t('Kürzel'), created: t('Eintritt') }

const APPROVAL_RANK = { pending: 0, declined: 1, approved: 2 }

const PRIO_RANK = { blocker: 0, highest: 0, critical: 1, high: 2, medium: 3, normal: 3, low: 4, lowest: 5, minor: 5, trivial: 6 }

/** Diese Spalten sortieren beim ersten Klick absteigend (neueste/höchste oben), alle anderen aufsteigend. */
const DESC_FIRST = ['created', 'updated', 'key']

const view = {
  mode: 'queue', // ID des Reiters (ticket-tabs.js)
  person: '', // wessen Tickets (team-view.js); leer = meine
  query: '', // Suche im ganzen Projekt (Enter)
  filter: '', // sofortiger Filter in der geladenen Liste
  items: [],
  total: 0, // so viele gibt es in Jira – geladen werden höchstens 200
  loadedAt: 0,
  loading: false,
  error: '',
  approvals: new Map(), // Schlüssel → Freigaben (Liste), nachgeladen
}

/** Das offene Ticket rechts (ticket-detail.js); wird in initTicketsTool angelegt. */
let pane = null

/* ------------------------------------------------------------- laden */

/** Gewählter Reiter; in den Einstellungen entfernt: wieder die Queue. */
function activeTab () {
  const tabs = ticketTabs()
  const tab = tabs.find((x) => x.id === view.mode) || tabs[0]
  view.mode = tab.id
  return tab
}

const isOnboardingView = () => !view.query && !view.person && activeTab().show === 'onboarding'

async function load ({ quiet = false } = {}) {
  if (!state.config?.jira?.token) {
    view.items = []
    view.error = t('Jira noch nicht verbunden – Token unter HUB → Einstellungen → Verbindungen.')
    render()
    return
  }
  const tab = activeTab()
  const query = view.query
  const person = view.person
  view.loading = true
  if (!quiet) renderList()
  // Inzwischen einen anderen Reiter gewählt oder gesucht: Dessen Abruf läuft schon, diese Antwort gehört nicht dorthin.
  const outdated = () => view.mode !== tab.id || view.query !== query || view.person !== person
  try {
    const keys = person ? personKeys(person) : []
    const res = await api.ticketsList(...(person ? ['keys', '', keys] : query ? ['search', query] : tabRequest(tab)))
    if (outdated()) return
    if (res.ok) {
      // Tickets anderer nur ansehen: Sie bekommen bei mir keine Pipeline.
      if (!person) markPipelines(notOthers(res.items))
      view.items = person || query ? res.items : tabItems(tab, res.items)
      view.personKeys = keys.join()
      view.total = view.items.length < res.items.length ? view.items.length : res.total || res.items.length
      view.error = ''
      view.loadedAt = Date.now()
    } else {
      view.error = res.error
    }
  } catch (err) {
    if (outdated()) return
    view.error = err.message
  }
  view.loading = false
  render()
  loadApprovals()
  // Eintritte gleich alle im AD nachsehen, damit die Liste zeigt, wie weit jeder ist.
  if (isOnboardingView()) checkOnboardings(notOthers(view.items)).then((added) => { if (isOnboardingView()) added ? render() : renderList() })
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


function approvalCell (issue) {
  const cell = el('span', 'tt-approval')
  const a = approvalOf(issue.key)
  if (!a) return cell
  const chip = el('span', `tt-appr ${a.state}`)
  const who = a.state === 'pending' ? a.pending : a.decided
  // Ausstehend schlicht als Text – wer noch genehmigen muss, steht im Tooltip und im Detail.
  if (a.state !== 'pending') chip.appendChild(el('span', 'tt-appr-mark', a.state === 'approved' ? '✓' : '✕'))
  chip.appendChild(el('span', null, APPROVAL_TEXT[a.state]))
  chip.title = `${a.name || t('Freigabe')}: ${APPROVAL_TEXT[a.state]}` +
    (who.length ? '\n' + (a.state === 'pending' ? t('Wartet auf: {names}', { names: who.join(', ') }) : t('Von: {names}', { names: who.join(', ') })) : '') +
    (a.at ? `\n${fmtDateTime(a.at)}` : '')
  cell.appendChild(chip)
  return cell
}

/* ---------------------------------------------------- desktop-fenster
   desktop-tools.js kann das Werkzeug in ein Desktop-Fenster umhängen (Klasse
   „in-desktop“ an #tickets-tool). Dann gilt es als offen, solange der Desktop
   zu sehen ist; Tastenkürzel greifen, wenn der Fokus im Fenster liegt. */

const embedded = () => !!$('tickets-tool')?.classList.contains('in-desktop')
/** Steckt das Werkzeug in einem Desktop-Fenster, das gerade zu sehen ist? */
const onDesktop = () => embedded() && currentView() === 'hub' && currentTab() === 'desktop'
/** Gilt eine Taste dem Werkzeug? Vollansicht offen oder Fokus im Desktop-Fenster. */
const keyHere = (e) => currentView() === 'tickets' || (e.target instanceof Element && !!e.target.closest('#tickets-tool.in-desktop'))

/** Im sichtbaren Desktop-Fenster bleiben statt zur Vollansicht zu wechseln – desktop-tools.js holt das Fenster nach vorne. */
function revealOnDesktop () {
  if (!onDesktop()) return false
  $('tickets-tool').dispatchEvent(new CustomEvent('desktop-tool-reveal', { bubbles: true }))
  return true
}

/** Für desktop-tools.js: laden wie beim Öffnen der Vollansicht, aber ohne Ansichtswechsel. */
export function activateTicketsEmbedded () {
  if (pane) activate()
}

/** Für desktop-tools.js: sortierbare Spalten samt Richtung beim ersten Wählen. */
export const ticketSortColumns = () => COLUMNS.filter((c) => c.sort).map((c) => ({ id: c.id, label: c.label, dir: DESC_FIRST.includes(c.id) ? -1 : 1 }))

/** Für desktop-tools.js: aktuelle Sortierung { col, dir } – dieselbe wie per Klick auf den Spaltenkopf. */
export const ticketSort = () => currentSort()

/** Für desktop-tools.js: Sortierung setzen (bleibt in der Config, gilt auch in der Vollansicht). */
export function setTicketSort (col, dir) {
  if (!COLUMNS.some((c) => c.id === col && c.sort)) return
  saveConfig({ ticketListSort: { col, dir: dir < 0 ? -1 : 1 } })
  if (pane) renderList()
}

/** Von aussen (z. B. Desktop): Werkzeug öffnen und dieses Ticket im Detail zeigen. */
export function showTicketInTool (key) {
  // Liegt das Werkzeug in einem sichtbaren Desktop-Fenster, das Ticket dort zeigen.
  if (revealOnDesktop()) {
    activate()
    loadDetail(key)
    return
  }
  // Erst das Ticket, dann die Ansicht: ein einziger Schritt im Verlauf.
  loadDetail(key)
  showView('tickets')
}

function loadDetail (key, { replace = false } = {}) {
  moved({ ticket: key }, { replace })
  // Auch die anderen Anzeigen sollen nicht mehr leuchten.
  const issue = view.items.find((i) => i.key === key)
  if (!view.person && markRead(issue)) dataChanged()
  pane.open(key, issue)
  renderList()
}

/**
 * Das Detail ist frischer als die Liste: zeigt es ein gelöstes Ticket, gehört es
 * nicht mehr in Queue/Alle offenen. Das offene Detail bleibt stehen.
 */
function dropIfResolved (ticket) {
  if (view.query || view.person || ['done', 'jql'].includes(activeTab().show) || !(ticket.resolution || ticket.statusCategory === 'done')) return
  const left = view.items.filter((i) => i.key !== ticket.key)
  if (left.length === view.items.length) return
  view.items = left
  view.total = Math.max(left.length, view.total - 1)
  renderList()
}

/** Die Queue lädt main.js ohnehin regelmässig – dieselbe Liste auch hier zeigen, sofort. */
let syncedIssues = null
function syncQueue () {
  if (state.issues === syncedIssues) return
  const before = syncedIssues
  syncedIssues = state.issues
  const open = state.issues.find((i) => i.key === pane.key)
  const leftQueue = !open && before?.some((i) => i.key === pane.key)
  if (pane.detail?.key === pane.key && (leftQueue || Date.parse(open?.updated) > Date.parse(pane.detail.updated))) {
    pane.refresh()
  }
  if (view.mode !== 'queue' || view.query || view.person || !view.loadedAt) return
  view.items = state.issues
  view.total = state.issues.length
  view.loadedAt = Date.now()
  renderList()
}

function closeDetail () {
  moved({ ticket: '' })
  pane.close()
  renderList()
}

/* -------------------------------------------------------------- liste */

function matchesFilter (issue) {
  const terms = view.filter.toLocaleLowerCase('de-CH').split(/\s+/).filter(Boolean)
  if (!terms.length) return true
  const entry = entryOf(issue.key)
  const person = whoseOf(issue)
  const own = person
    ? [personText(person, issue.key)]
    : [...notesOf(issue.key).map((n) => n.text), hasChecklist(issue.key) ? checklistSummary(issue.key) : '', statusDef(entry.status)?.label]
  const text = [issue.key, issue.summary, issue.reporter, issue.assignee, issue.status, issue.type, ...own].filter(Boolean).join(' ').toLocaleLowerCase('de-CH')
  return terms.every((t) => text.includes(t))
}

/** Die gewählte Sortierung steht in der Config, sie bleibt über Neustart und Update. */
function currentSort () {
  const saved = state.config?.ticketListSort
  const known = COLUMNS.some((c) => c.id === saved?.col && c.sort)
  return known ? { col: saved.col, dir: saved.dir < 0 ? -1 : 1 } : { col: 'created', dir: -1 }
}

const onboardingGroups = () => monthGroups(view.items.filter(matchesFilter).map((issue) => ({ issue, info: parseOnboarding(issue) })))

function sortedItems () {
  if (isOnboardingView()) return onboardingGroups().flatMap((g) => g.items.map((x) => x.issue))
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
  const person = whoseOf(issue)
  if (person) {
    const text = personNote(person, issue.key)
    cell.appendChild(el('span', null, text))
    cell.title = text
    return cell
  }
  if (hasChecklist(issue.key)) {
    const text = `☑ ${checklistSummary(issue.key)}`
    const warnings = onboardingWarnings(issue.key)
    if (warnings) cell.appendChild(el('span', 'tt-note-warn', '⚠'))
    cell.appendChild(el('span', null, text))
    cell.title = `${pipelineOf(issue.key)?.name || t('Pipeline')}: ${text}${warnings ? `\n\n${warnings}` : ''}`
    return cell
  }
  const notes = notesOf(issue.key)
  const newest = notes.at(-1)
  if (!newest) return cell
  const more = notes.length > 1 ? '\n' + t('({n} Notizen im Ticket)', { n: notes.length }) : ''
  if (newest.by === 'ai') {
    cell.classList.add('ai')
    cell.title = t('Notiz vom AI Chat: {text}', { text: newest.text }) + more
    cell.append(el('span', 'tt-ai-mark', '✦'), el('span', null, newest.text))
  } else {
    cell.appendChild(el('span', null, newest.text))
    cell.title = `${newest.text}${more}`
  }
  return cell
}

/** info: Angaben zum Eintritt – nur in der Ansicht „Eintritte“. */
function row (issue, info = null) {
  const node = el('div', 'tt-row')
  node.setAttribute('role', 'row')
  node.dataset.key = issue.key
  node.tabIndex = -1
  // Kommt ein Kommentar, während das Ticket offen ist, ist er gleich gelesen.
  if (issue.key === pane.key) {
    if (!view.person) markRead(issue)
    node.classList.add('selected')
  }
  if (!view.person && isUnread(issue)) node.classList.add('is-unread')

  const key = el('span', 'tt-key')
  key.append(el('span', 'tt-unread-dot'), el('span', null, issue.key))
  const title = el('span', 'tt-title')
  title.append(el('span', 'tt-summary', issue.summary))
  const kind = info ? info.role : issue.type
  if (kind) title.appendChild(el('span', 'tt-type', kind))
  title.title = issue.summary

  const own = el('span', 'tt-own')
  own.appendChild(view.person ? personStatus(view.person, issue.key) : statusChip(issue, render))

  const prio = el('span', 'tt-prio')
  if (info) prio.textContent = info.account
  else if (issue.priority) prio.appendChild(el('span', `prio ${prioClass(issue.priority)}`, issue.priority))

  const updated = el('span', 'tt-updated', issue.updated ? relativeTime(new Date(issue.updated)) : '')
  if (issue.updated) updated.title = `${fmtShortDate(new Date(issue.updated))} ${fmtTime(new Date(issue.updated))}`

  node.append(
    key,
    title,
    el('span', 'tt-reporter', (info ? info.manager : issue.reporter) || ''),
    el('span', 'tt-assignee', (info ? info.device : issue.assignee) || '–'),
    el('span', 'tt-status', issue.status || ''),
    approvalCell(issue),
    own,
    noteCell(issue),
    prio,
    el('span', 'tt-created', info ? fmtStart(info.start).slice(0, 6) : shortDate(issue.created)),
    updated)
  if (info?.device) node.children[3].title = info.device
  node.addEventListener('click', () => (pane.key === issue.key ? closeDetail() : loadDetail(issue.key)))
  node.addEventListener('dblclick', () => openTicket(issue))
  node.addEventListener('contextmenu', (e) => {
    e.preventDefault()
    rowMenu(issue, e.clientX, e.clientY)
  })
  return node
}

/** Rechtsklick auf ein Ticket: Pipeline wählen oder ausschalten, öffnen. */
function rowMenu (issue, x, y) {
  const current = pipelineOf(issue.key)
  const menu = el('div', 'tt-row-menu')
  const others = !!whoseOf(issue) // Pipeline und Schritte bestimmt der Bearbeiter
  for (const p of others ? [] : pipelines()) {
    const on = current?.id === p.id
    menu.appendChild(menuItem(t('Pipeline: {name}', { name: p.name || t('ohne Namen') }), () => {
      setPipeline(issue.key, on ? null : p.id)
      render()
    }, { mark: on ? '✓' : '', hint: on ? t('ausschalten') : current ? t('beginnt leer') : t('Notizen fallen weg') }))
  }
  if (!others && !pipelines().length) {
    menu.appendChild(menuItem(t('Pipeline anlegen …'), () => openSettings('pipeline'), { hint: t('Einstellungen') }))
  }
  menu.appendChild(menuItem(t('Öffnen'), () => loadDetail(issue.key)))
  menu.appendChild(menuItem(t('In Jira öffnen'), () => openTicket(issue)))
  menu.appendChild(menuItem(t('Im AI Chat fragen'), () => openInTicketAi(issue.key)))
  openPopover(menu, { x, y, className: 'tt-row-pop' })
}

function header () {
  const head = el('div', 'tt-row tt-head')
  head.setAttribute('role', 'row')
  const sort = currentSort()
  const byMonth = isOnboardingView() // feste Reihenfolge, also nichts zum Sortieren
  for (const col of COLUMNS) {
    const cell = el(col.sort && !byMonth ? 'button' : 'span', `tt-th tt-col-${col.id}`)
    cell.append(el('span', null, (byMonth && ONBOARDING_LABELS[col.id]) || (view.person && col.id === 'own' ? t('Status') : col.label)))
    if (col.sort && !byMonth) {
      cell.type = 'button'
      cell.title = t('Sortieren')
      if (sort.col === col.id) {
        cell.classList.add('sorted')
        cell.appendChild(icon(sort.dir < 0 ? ICONS.down : ICONS.up))
      }
      cell.addEventListener('click', () => {
        saveConfig({
          ticketListSort: sort.col === col.id
            ? { col: col.id, dir: -sort.dir }
            // Daten und Prio zuerst absteigend/wichtigste, Texte aufsteigend
            : { col: col.id, dir: DESC_FIRST.includes(col.id) ? -1 : 1 }
        })
        renderList()
      })
    }
    head.appendChild(cell)
  }
  return head
}

/** Überschrift einer Monatsgruppe in „Eintritte“. */
function monthHead (group) {
  const head = el('div', `tt-month${group.past ? ' past' : ''}`)
  head.append(el('strong', null, group.label), el('span', 'tt-muted', group.hint))
  return head
}

function renderList () {
  const list = $('tt-list')
  list.classList.toggle('is-queue', view.mode === 'queue' && !view.query && !view.person)
  const items = sortedItems()

  if (view.loading && !view.items.length) {
    list.replaceChildren(el('div', 'tt-empty', t('Lädt …')))
    return
  }
  if (view.error) {
    const box = el('div', 'error', view.error)
    const retry = el('button', 'btn btn-ghost', t('Erneut versuchen'))
    retry.addEventListener('click', () => load())
    box.appendChild(retry)
    list.replaceChildren(box)
    return
  }
  if (!items.length) {
    list.replaceChildren(header(), el('div', 'tt-empty', view.items.length ? t('Kein Ticket passt zum Filter.') : isOnboardingView() ? t('Keine offenen Eintritte.') : t('Keine Tickets.')))
    return
  }
  // Kopf fest, nur die Zeilen scrollen (.tt-rows) – Scrollstand bleibt beim Neuzeichnen.
  const scroll = list.querySelector('.tt-rows')?.scrollTop || 0
  const rows = el('div', 'tt-rows')
  rows.setAttribute('role', 'rowgroup')
  if (isOnboardingView()) for (const group of onboardingGroups()) rows.append(monthHead(group), ...group.items.map((x) => row(x.issue, x.info)))
  else rows.append(...items.map((issue) => row(issue)))
  list.replaceChildren(header(), rows)
  rows.scrollTop = scroll
}

/** Reiter aufbauen – neu nur, wenn sich in den Einstellungen etwas daran geändert hat. */
let builtTabs = ''
function buildModes () {
  const tabs = ticketTabs()
  const now = JSON.stringify(tabs)
  if (now === builtTabs) return
  // Die Suche hinter dem offenen Reiter hat sich geändert: beim nächsten Mal neu laden.
  if (builtTabs && JSON.stringify(JSON.parse(builtTabs).find((x) => x.id === view.mode)) !== JSON.stringify(tabs.find((x) => x.id === view.mode))) view.loadedAt = 0
  builtTabs = now
  const modes = document.querySelector('.tt-modes')
  for (const old of modes.querySelectorAll(':scope > button')) old.remove()
  for (const tab of tabs) {
    const btn = el('button', null, tab.name)
    btn.type = 'button'
    btn.dataset.mode = tab.id
    btn.title = tab.hint
    btn.setAttribute('role', 'tab')
    btn.addEventListener('click', () => {
      view.mode = tab.id
      view.query = ''
      view.items = []
      view.error = ''
      renderModes() // Kapsel gleitet sofort, nicht erst nach dem Laden
      closeDetail()
      load()
    })
    modes.appendChild(btn)
  }
}

/* -------------------------------------------------------------- team
   Mit Team-Sync: oben wählen, wessen Tickets zu sehen sind. Die der anderen sind nur zum Ansehen. */

function showPerson (id) {
  if (view.person === id) return
  Object.assign(view, { person: id, query: '', items: [], total: 0, error: '' })
  closeDetail()
  render()
  load()
}

function openPeopleMenu (anchor) {
  const menu = el('div')
  menu.appendChild(menuItem(t('Meine Tickets'), () => showPerson(''), { mark: view.person ? '' : '✓' }))
  for (const p of teammates()) menu.appendChild(menuItem(p.name, () => showPerson(p.id), { mark: view.person === p.id ? '✓' : '' }))
  openPopover(menu, { anchor })
}

function renderPeople () {
  const others = teammates()
  // Aus dem Team entfernt oder getrennt: zurück zu den eigenen.
  if (view.person && !others.some((p) => p.id === view.person)) return showPerson('')
  const btn = $('tt-person')
  btn.hidden = !others.length
  btn.classList.toggle('other', !!view.person)
  const label = view.person ? t('Tickets von {name}', { name: personName(view.person) }) : t('Meine Tickets')
  if (btn.textContent !== label) btn.replaceChildren(icon(tabler('users', 14)), el('span', null, label), icon(ICONS.down))
}

/** Etwas vom Team ist angekommen: von meinem anderen PC (own) oder von jemand anderem (people). */
function onTeamChange ({ own, people }) {
  renderPeople()
  if (!people && (view.person || !own)) return
  if (view.person && personKeys(view.person).join() !== view.personKeys) return load({ quiet: true })
  // Wird im Ticket gerade eine Notiz geschrieben, dort nichts neu zeichnen.
  if (document.activeElement?.matches('#tt-detail .tt-note-input')) renderList()
  else render()
}

function renderModes () {
  renderPeople()
  document.querySelector('.tt-modes').hidden = !!view.person
  buildModes()
  activeTab() // gibt es den gewählten Reiter nicht mehr, gilt die Queue
  for (const btn of document.querySelectorAll('.tt-modes button')) {
    const active = !view.query && btn.dataset.mode === view.mode
    btn.classList.toggle('active', active)
    btn.setAttribute('aria-selected', String(active))
  }
  const chip = $('tt-query')
  chip.hidden = !view.query
  chip.firstChild.textContent = view.query ? t('Suche: {query}', { query: view.query }) : ''
}

function render () {
  renderModes()
  renderList()
  if (pane.detail) pane.render()
}


/* ------------------------------------------------------------ tastatur */

function moveSelection (step) {
  const items = sortedItems()
  if (!items.length) return
  const i = items.findIndex((x) => x.key === pane.key)
  const next = items[Math.min(items.length - 1, Math.max(0, i < 0 ? 0 : i + step))]
  loadDetail(next.key, { replace: true })
  $('tt-list').querySelector(`.tt-row[data-key="${next.key}"]`)?.scrollIntoView({ block: 'nearest' })
}

function onKey (e) {
  if (!keyHere(e) || !$('dialog').hidden) return
  const ctrl = e.ctrlKey || e.metaKey
  const typing = e.target.matches?.('input, textarea')
  if (ctrl && e.key.toLowerCase() === 'f') { e.preventDefault(); $('tt-search').focus(); $('tt-search').select() }
  else if (ctrl && e.key.toLowerCase() === 'r') { e.preventDefault(); load() }
  else if (e.key === 'Escape' && !isPopoverOpen()) {
    if (typing && e.target.id === 'tt-search' && (view.filter || view.query)) {
      e.target.value = ''
      view.filter = ''
      if (view.query) { view.query = ''; load() } else renderList()
    } else if (pane.key && !typing) closeDetail()
  } else if (!typing && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault()
    moveSelection(e.key === 'ArrowDown' ? 1 : -1)
  }
}

/* -------------------------------------------------------------- start */

/** Beim Öffnen laden – höchstens jede Minute neu, sonst die geladene Liste zeigen. */
function activate () {
  renderModes()
  if (Date.now() - view.loadedAt > 60_000) load({ quiet: view.items.length > 0 })
  else render()
}

export function initTicketsTool () {
  pane = createTicketPane($('tt-detail'), {
    onClose: closeDetail,
    person: () => view.person,
    onAskAi: (key) => openInTicketAi(key),
    onChange: renderList,
    onLoaded: (ticket) => {
      if (ticket.approvals?.length) view.approvals.set(ticket.key, ticket.approvals) // Liste gleich mitführen
      dropIfResolved(ticket)
    },
    onShow: (open) => $('tickets-tool').classList.toggle('has-detail', open)
  })
  makeSplitter($('tt-split'), document.querySelector('#tickets-tool .tt-body'))
  // Zurück/Vor (nav.js): das Ticket von damals wieder öffnen oder schliessen.
  setTicketHooks(() => pane.key || '', (key) => {
    if (key && pane.key !== key) loadDetail(key)
    else if (!key && pane.key) closeDetail()
  })
  const modes = document.querySelector('.tt-modes')
  renderModes()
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
    if (view.person) closeDetail()
    view.person = '' // gesucht wird im ganzen Projekt, nicht bei einer Person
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

  onView((v) => { if (v === 'tickets') activate() })
  if (currentView() === 'tickets') activate()
  onData(syncQueue)
  $('tt-person').addEventListener('click', (e) => openPeopleMenu(e.currentTarget))
  onTeam(onTeamChange)
  // Neue Reiter oder Stati von der Firma (company.js).
  window.addEventListener('hub:company', () => { if (pane) render() })

  // Im Hintergrund aktuell halten, solange das Werkzeug offen ist (Vollansicht oder sichtbares Desktop-Fenster).
  setInterval(() => {
    if ((currentView() === 'tickets' || onDesktop()) && !document.hidden) load({ quiet: true })
  }, Math.max(1, Number(state.config?.refreshMinutes) || 10) * 60_000)
}
