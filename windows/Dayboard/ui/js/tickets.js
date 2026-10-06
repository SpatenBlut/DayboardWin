// Tickets: Karten, Sortierung, eigener Status, Kommentar mit Antwortvorlagen,
// Rechtsklick-Menü.

import { api } from './api.js'
import { state, entryOf, setEntry, ownStatuses, statusDef, noteTemplates } from './state.js'
import { $, el, icon, ICONS, fmtShortDate, fmtTime, relativeTime, startOfDay, stagger, validColor, HEX_COLOR } from './util.js'
import { openPopover, closePopover, isPopoverOpen, menuItem, menuSep } from './popover.js'
import { renderState } from './panels.js'

/* ---------------------------------------------------------- sortierung */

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
  for (const [pattern, rank] of PRIO_ORDER) if (pattern.test(priority || '')) return rank
  return 5 // unbekannt oder leer ganz nach hinten
}

// Innerhalb einer Dringlichkeit: Stati vor den Unmarkierten (Reihenfolge der
// Einstellungen), dann Unmarkiertes, zuletzt Stati mit „hinten“ (wie Warten).
function statusRank (key) {
  const list = ownStatuses()
  const index = list.findIndex((s) => s.id === entryOf(key).status)
  if (index < 0) return 1000
  return (list[index].sortLast ? 2000 : 0) + index
}

const recencyRank = (updated) => {
  const t = updated ? Date.parse(updated) : NaN
  return Number.isFinite(t) ? -t : Number.POSITIVE_INFINITY
}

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

/* ---------------------------------------------------------- statusmenü */

// Noch nicht geschriebener Kommentar – wird beim Schliessen sofort gesichert.
let noteSaveTimer = null
let pendingNoteSave = null

export function flushPendingNote () {
  clearTimeout(noteSaveTimer)
  if (!pendingNoteSave) return
  const save = pendingNoteSave
  pendingNoteSave = null
  save()
}

function openStatusMenu (anchor, key) {
  const menu = el('div', 'status-menu')
  const entry = entryOf(key)

  // Erst setzen, dann schliessen – das Schliessen zeichnet die Karten neu.
  const choose = (status) => () => { setEntry(key, { status }); closePopover() }
  for (const s of ownStatuses()) {
    menu.appendChild(menuItem(s.menu || s.label, choose(s.id), {
      color: validColor(s.color),
      hint: entry.status === s.id ? '✓' : '',
      close: false
    }))
  }
  if (entry.status) {
    menu.appendChild(menuItem('Status entfernen', choose(null), { color: '', close: false }))
  }

  menu.appendChild(menuSep())

  const note = el('textarea', 'status-note')
  note.rows = 2
  note.placeholder = 'Kommentar …'
  note.value = entry.note || ''
  note.setAttribute('aria-label', `Kommentar zu ${key}`)

  // Beim Tippen gebündelt sichern, beim Schliessen sofort. Die Farbe bleibt
  // beim Weitertippen; nur ein geleertes Feld verliert sie.
  note.addEventListener('input', () => {
    clearTimeout(noteSaveTimer)
    pendingNoteSave = () => {
      const text = note.value.trim()
      setEntry(key, text ? { note: text } : { note: '', noteColor: null })
    }
    noteSaveTimer = setTimeout(flushPendingNote, 300)
  })
  note.addEventListener('blur', flushPendingNote)
  // Enter speichert und schliesst, Shift+Enter macht einen Zeilenumbruch.
  note.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      closePopover()
    }
  })
  menu.appendChild(note)

  // Vordefinierte Antworten: Klick ersetzt den Kommentar, übernimmt die Farbe.
  const templates = noteTemplates().filter((t) => t && t.text)
  if (templates.length) {
    const list = el('div', 'templates')
    for (const t of templates) {
      const chip = el('button', 'template')
      chip.type = 'button'
      chip.title = t.text
      chip.style.setProperty('--st-color', validColor(t.color))
      chip.append(el('span', 'swatch'), el('span', null, t.text))
      chip.querySelector('.swatch').style.setProperty('--st-color', validColor(t.color))
      chip.addEventListener('click', () => {
        clearTimeout(noteSaveTimer)
        pendingNoteSave = null
        setEntry(key, { note: t.text, noteColor: validColor(t.color) })
        closePopover()
      })
      list.appendChild(chip)
    }
    menu.appendChild(list)
  }

  openPopover(menu, {
    anchor,
    className: 'status-pop',
    onClose: () => {
      flushPendingNote() // erst sichern, dann wegräumen
      renderTickets(state.issues) // Status/Kommentar sofort auf der Karte zeigen
    }
  })
  setTimeout(() => note.focus(), 30)
}

/* ------------------------------------------------------------- karten */

function statusChip (issue) {
  const own = entryOf(issue.key).status
  const def = own ? statusDef(own) : null
  const chip = el('button', 'own-status')
  chip.type = 'button'

  if (def) {
    chip.style.setProperty('--st-color', validColor(def.color))
    if (def.id === 'todo') chip.appendChild(icon(ICONS.bang))
    if (def.id === 'waiting') chip.appendChild(icon(ICONS.hourglass))
    chip.appendChild(el('span', null, def.label))
    chip.title = def.menu || def.label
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
    openStatusMenu(chip, issue.key)
  })
  chip.addEventListener('contextmenu', (e) => e.stopPropagation())
  return chip
}

function card (issue, index, today, animate) {
  const node = el('div', 'card')
  node.dataset.key = issue.key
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
    if (HEX_COLOR.test(entry.noteColor || '')) note.style.color = entry.noteColor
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
      when.title = `Letzte Aktivität in Jira: ${fmtShortDate(updated)} ${fmtTime(updated)}`
      side.appendChild(when)
    }
  }
  if (side.childElementCount) node.appendChild(side)
  return node
}

/**
 * Karten rendern. Bestehende Karten gleiten bei einer neuen Sortierung an
 * ihren Platz (FLIP); neue erscheinen gestaffelt.
 */
export function renderTickets (issues, { animate = false } = {}) {
  state.issues = issues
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
  box.replaceChildren(...sortIssues(issues).map((issue, i) => card(issue, i, today, animate || !before.has(issue.key))))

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

export const isStatusMenuOpen = () => isPopoverOpen('status-pop')
