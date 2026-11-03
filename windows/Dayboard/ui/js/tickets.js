// Tickets: Karten, Gruppen nach eigenem Status, Öffnen und Rechtsklick-Menü.
// Sortierung, Status-Menü, Suche und automatischer Status liegen in ticket-*.js.

import { api } from './api.js'
import { state, entryOf, ownStatuses, statusDef, noteTemplateFor, dataChanged } from './state.js'
import { $, el, icon, ICONS, fmtShortDate, fmtTime, relativeTime, startOfDay, stagger, validColor, HEX_COLOR } from './util.js'
import { openPopover, menuItem, menuSep } from './popover.js'
import { renderState } from './panels.js'
import { sortIssues, saveTicketView } from './ticket-sort.js'
import { openStatusMenu } from './ticket-status-menu.js'
import { searchTerms, matchesSearch, updateSearchHits } from './ticket-search.js'

/* --------------------------------------------------------------- öffnen */

// Ein Doppelklick darf ein Ticket nicht zweimal öffnen.
let lastOpen = { key: null, at: 0 }

export function openTicket (issue) {
  const now = Date.now()
  if (lastOpen.key === issue.key && now - lastOpen.at < 800) return
  lastOpen = { key: issue.key, at: now }
  api.openTicket(issue.url, issue.key)
}

function openContextMenu (issue, x, y) {
  const inBrowser = state.config.openTicketsInBrowser !== false
  const menu = el('div')
  menu.appendChild(menuItem(inBrowser ? 'Im Browser öffnen' : 'Im Fenster öffnen', () => openTicket(issue)))
  menu.appendChild(menuItem(inBrowser ? 'Im Fenster öffnen' : 'Im Browser öffnen', () => {
    if (inBrowser) api.openInWindow(issue.url, issue.key)
    else api.openInBrowser(issue.url)
  }))
  menu.appendChild(menuSep())
  menu.appendChild(menuItem(`${issue.key} kopieren`, () => api.copy(issue.key)))
  menu.appendChild(menuItem('Link kopieren', () => api.copy(issue.url)))
  menu.appendChild(menuSep())
  menu.appendChild(menuItem('Status & Kommentar …', () => {
    const chip = document.querySelector(`.card[data-key="${CSS.escape(issue.key)}"] .own-status`)
    if (chip) openStatusMenu(chip, issue.key)
  }))
  openPopover(menu, { x, y })
}

/* ------------------------------------------------------------- karten */

export function prioClass (priority) {
  if (/^(highest|blocker|critical|high)$/i.test(priority)) return 'p-high'
  if (/^(medium|normal)$/i.test(priority)) return 'p-mid'
  if (/^(low|lowest|minor|trivial)$/i.test(priority)) return 'p-low'
  return ''
}

/** Eigener Status als Kapsel; Klick öffnet das Status-Menü. onChange: nach dem Schliessen des Menüs. */
export function statusChip (issue, onChange) {
  const own = entryOf(issue.key).status
  const def = own ? statusDef(own) : null
  const chip = el('button', 'own-status')
  chip.type = 'button'

  if (def) {
    chip.style.setProperty('--st-color', validColor(def.color))
    if (def.id === 'todo') chip.appendChild(icon(ICONS.bang))
    else if (def.role === 'support') chip.appendChild(icon(ICONS.bubble))
    else if (def.role === 'customer' || def.id === 'waiting') chip.appendChild(icon(ICONS.hourglass))
    else if (def.role === 'done') chip.appendChild(icon(ICONS.check))
    chip.appendChild(el('span', null, def.label))
    chip.title = def.menu || def.label
    const auto = entryOf(issue.key).auto
    if (auto) {
      const when = auto.at ? new Date(auto.at) : null
      const at = when && !Number.isNaN(when.getTime()) ? ` (${fmtShortDate(when)} ${fmtTime(when)})` : ''
      chip.title += auto.ai
        ? `\nVon der KI gesetzt${at}${auto.reason ? `: ${auto.reason}` : ''}`
        : `\nAutomatisch gesetzt: ${auto.by ? `${auto.by} hat geschrieben` : 'du hast geantwortet'}${at}`
      chip.classList.add('auto')
    }
  } else if (own) {
    chip.classList.add('unknown')
    chip.textContent = '?'
    chip.title = 'Status wurde in den Einstellungen entfernt – neu wählen'
  } else {
    chip.classList.add('add')
    chip.appendChild(icon(entryOf(issue.key).note ? ICONS.bubble : ICONS.plus))
    chip.title = 'Eigenen Status oder Kommentar setzen'
  }

  chip.addEventListener('click', (e) => {
    e.stopPropagation() // sonst öffnet sich zusätzlich das Ticket
    openStatusMenu(chip, issue.key, onChange)
  })
  chip.addEventListener('contextmenu', (e) => e.stopPropagation())
  return chip
}

function card (issue, index, today, animate) {
  const node = el('div', 'card')
  node.dataset.key = issue.key
  if (statusDef(entryOf(issue.key).status)?.role === 'done') node.classList.add('is-done')
  node.title = issue.status ? `Jira-Status: ${issue.status}` : ''
  if (animate) stagger(node, index)
  node.addEventListener('click', () => openTicket(issue))
  node.addEventListener('contextmenu', (e) => {
    e.preventDefault()
    openContextMenu(issue, e.clientX, e.clientY)
  })

  const main = el('div', 'card-main')
  const top = el('div', 'card-top')
  top.append(el('span', 'key', issue.key), statusChip(issue))

  if (issue.reporter) {
    const user = el('span', 'card-user')
    user.append(icon(ICONS.user), el('span', null, issue.reporter))
    user.title = `Melder: ${issue.reporter}` + (issue.assignee ? `\nBearbeiter: ${issue.assignee}` : '')
    top.appendChild(user)
  }
  main.appendChild(top)
  main.appendChild(el('div', 'card-title', issue.summary))

  const entry = entryOf(issue.key)
  if (entry.note) {
    const note = el('div', 'card-note')
    note.appendChild(el('span', null, entry.note))
    note.title = entry.note
    // Farbe aus dem Text ableiten: weggetippte Notizen werden zu „Custom“.
    const noteColor = noteTemplateFor(entry.note)?.color
    if (HEX_COLOR.test(noteColor || '')) note.style.color = noteColor
    main.appendChild(note)
  }

  if (issue.due) {
    const due = new Date(issue.due)
    main.appendChild(el('div', `card-meta${due < today ? ' overdue' : ''}`, `fällig ${fmtShortDate(due)}`))
  }
  node.appendChild(main)

  const side = el('div', 'card-side')
  if (issue.priority) side.appendChild(el('span', `prio ${prioClass(issue.priority)}`, issue.priority))
  if (issue.updated) {
    const updated = new Date(issue.updated)
    if (!Number.isNaN(updated.getTime())) {
      const when = el('span', 'updated', relativeTime(updated))
      when.dataset.at = issue.updated
      when.title = `Letzte Aktivität in Jira: ${fmtShortDate(updated)} ${fmtTime(updated)}`
      side.appendChild(when)
    }
  }
  if (side.childElementCount) node.appendChild(side)
  return node
}

/* ------------------------------------------------------------ gruppen */

const collapsedGroups = () => (Array.isArray(state.config.ticketCollapsed) ? state.config.ticketCollapsed : [])

/**
 * Tickets nach eigenem Status gruppieren – in der Reihenfolge der Einstellungen.
 * Innerhalb einer Gruppe gilt die gewählte Sortierung. Stati, die es nicht mehr
 * gibt, landen in einer eigenen Gruppe ganz unten.
 */
function groupIssues (sorted) {
  const groups = ownStatuses().map((s) => ({ id: s.id, def: s, issues: [] }))
  const byId = new Map(groups.map((g) => [g.id, g]))
  const none = groups.find((g) => g.def.default)
  const unknown = { id: '?', def: null, issues: [] }
  for (const issue of sorted) {
    const own = entryOf(issue.key).status
    const group = own ? byId.get(own) || unknown : none || unknown
    group.issues.push(issue)
  }
  return [...groups, unknown].filter((g) => g.issues.length)
}

function groupHeader (group, collapsed) {
  const head = el('button', `ticket-group${collapsed ? ' collapsed' : ''}`)
  head.type = 'button'
  head.dataset.group = group.id
  head.title = collapsed ? 'Aufklappen' : 'Zuklappen'
  head.style.setProperty('--st-color', validColor(group.def?.color || '#5c626d'))
  const chevron = icon(ICONS.down)
  chevron.classList.add('tg-chevron')
  const dot = el('span', 'swatch')
  dot.style.setProperty('--st-color', validColor(group.def?.color || '#5c626d'))
  const label = group.def ? (group.def.default ? 'Kein Status' : group.def.label || group.def.menu) : 'Unbekannter Status'
  head.append(chevron, dot, el('span', 'tg-label', label), el('span', 'tg-count', String(group.issues.length)))
  head.addEventListener('click', () => {
    const list = collapsedGroups().filter((id) => id !== group.id)
    if (!collapsed) list.push(group.id)
    saveTicketView({ ticketCollapsed: list })
  })
  return head
}

/* ------------------------------------------------------------- liste */

/**
 * Karten rendern. Bestehende Karten gleiten bei einer neuen Sortierung an
 * ihren Platz (FLIP); neue erscheinen gestaffelt.
 */
let renderedDay = 0 // Tag des letzten Aufbaus – „fällig“ und Gruppen hängen am Datum

/**
 * Für die Uhr: nur „vor x Min.“ weiterzählen, statt die ganze Liste neu zu
 * bauen. Am nächsten Tag (überfällig, Gruppen) doch komplett neu.
 */
export function refreshTicketTimes () {
  if (!state.issues.length) return
  if (startOfDay(new Date()).getTime() !== renderedDay) {
    renderTickets(state.issues)
    return
  }
  for (const node of $('tickets').querySelectorAll('.updated[data-at]')) {
    const text = relativeTime(new Date(node.dataset.at))
    if (node.textContent !== text) node.textContent = text
  }
}

export function renderTickets (issues, { animate = false } = {}) {
  state.issues = issues
  dataChanged()
  renderedDay = startOfDay(new Date()).getTime()
  const box = $('tickets')
  $('count-tickets').textContent = issues.length || ''

  if (!issues.length) {
    renderState(box, 'empty', state.config.jira.token
      ? 'Keine offenen Tickets. 🎉'
      : 'Jira noch nicht verbunden – Token in den Einstellungen hinterlegen.')
    return
  }

  const before = new Map([...box.querySelectorAll('.card')].map((c) => [c.dataset.key, c.getBoundingClientRect()]))
  const today = startOfDay(new Date())
  const searching = searchTerms().length > 0
  const sorted = sortIssues(searching ? issues.filter(matchesSearch) : issues)
  const makeCard = (issue, i) => card(issue, i, today, animate || !before.has(issue.key))
  updateSearchHits(sorted.length, issues.length)

  if (searching && !sorted.length) {
    renderState(box, 'empty', 'Kein Ticket passt zur Suche.')
  } else if (state.config.ticketGroup === false) {
    box.replaceChildren(...sorted.map(makeCard))
  } else {
    const nodes = []
    let i = 0
    for (const group of groupIssues(sorted)) {
      // Beim Suchen sind alle Gruppen offen – sonst wären Treffer versteckt.
      const collapsed = !searching && collapsedGroups().includes(group.id)
      nodes.push(groupHeader(group, collapsed))
      if (!collapsed) for (const issue of group.issues) nodes.push(makeCard(issue, i++))
    }
    box.replaceChildren(...nodes)
  }

  if (!animate && before.size) {
    for (const node of box.querySelectorAll('.card')) {
      const old = before.get(node.dataset.key)
      if (!old) continue
      const dy = old.top - node.getBoundingClientRect().top
      if (Math.abs(dy) < 1) continue
      node.style.transition = 'none'
      node.style.transform = `translateY(${dy}px)`
      node.getBoundingClientRect()
      node.style.transition = 'transform 0.4s var(--spring)'
      node.style.transform = ''
      node.addEventListener('transitionend', () => { node.style.transition = '' }, { once: true })
    }
  }
}
