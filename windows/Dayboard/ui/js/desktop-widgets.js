// Fenster-Inhalte für den Desktop (desktop.js). Jedes Widget baut sich in den
// Fensterkörper und meldet sich für Datenänderungen an (onData); create(body, ctx)
// liefert { show?, destroy? }. Kalender, Tickets, Todos und Termine nutzen
// dieselben Daten wie das Werkzeug „Tickets“ – Änderungen hier sind dort
// sofort sichtbar und umgekehrt.

import { api } from './api.js'
import { t, tn, locale } from './i18n.js'
import { state, entryOf, saveTodos, newTodo, onData, isUnread, ownStatuses, hasChecklist, checklistSummary } from './state.js'
import { el, icon, ICONS, fmtTime, fmtShortDate, relativeTime, dayLabel, startOfDay, mondayOf, addDays } from './util.js'
import { openPopover, menuItem, menuHead } from './popover.js'
import { statusChip, prioClass } from './tickets.js'
import { showTicketInTool } from './tickets-tool.js'
import { tasksPanel, todoCheck } from './tasks.js'
import { TOOL_WIDGETS } from './desktop-tools.js'

const svg = (paths) => `<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`

/* ============================================================ kalender */

const HOUR_H = 46 // Höhe einer Stunde im Raster (px)
const DAYS_KEY = 'desktop.calendarDays'

const sameDay = (a, b) => startOfDay(a).getTime() === startOfDay(b).getTime()

/** Stunde auf der Uhr (10:30 → 10.5), danach richtet sich die Höhe im Raster – auch am Tag der Zeitumstellung. */
const hourOf = (date) => date.getHours() + date.getMinutes() / 60

/**
 * Überlappende Termine eines Tages nebeneinander: Gruppen, die sich zeitlich
 * berühren, teilen sich die Breite; jeder Termin bekommt die erste freie Spalte.
 */
function layoutDay (events) {
  const sorted = [...events].sort((a, b) => a.s - b.s || b.e - a.e)
  const out = []
  let cluster = []
  let clusterEnd = 0
  const flush = () => {
    const cols = []
    for (const ev of cluster) {
      let c = cols.findIndex((end) => end <= ev.s)
      if (c < 0) { c = cols.length; cols.push(0) }
      cols[c] = ev.e
      ev.col = c
    }
    for (const ev of cluster) { ev.cols = cols.length; out.push(ev) }
    cluster = []
  }
  for (const ev of sorted) {
    if (cluster.length && ev.s >= clusterEnd) flush()
    cluster.push(ev)
    clusterEnd = Math.max(clusterEnd, ev.e)
  }
  if (cluster.length) flush()
  return out
}

function fmtRange (start, days) {
  const end = addDays(start, days - 1)
  return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'long', year: 'numeric' }).formatRange(start, end)
}

function eventPopover (ev, anchor) {
  const box = el('div', 'cal-pop')
  const start = new Date(ev.start)
  const end = new Date(ev.end)
  box.append(
    el('strong', null, ev.summary || t('(ohne Titel)')),
    el('span', null, ev.allDay
      ? t('{date} · ganztägig', { date: start.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' }) })
      : `${start.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' })} · ${fmtTime(start)}–${fmtTime(end)}`))
  if (ev.location) box.appendChild(el('span', 'cal-pop-loc', ev.location))
  openPopover(box, { anchor, className: 'cal-pop-wrap' })
}

function calendarWidget (body) {
  let days = 5
  try { days = localStorage.getItem(DAYS_KEY) === '7' ? 7 : 5 } catch { /* Standard: Arbeitswoche */ }
  let weekStart = mondayOf(new Date())
  const cache = new Map() // Wochenbeginn → { items, at }
  let loading = false
  let error = ''
  let userScrolled = false

  const bar = el('div', 'cal-bar')
  const today = el('button', 'cal-today', t('Heute'))
  const prev = el('button', 'dw-btn', '‹')
  const next = el('button', 'dw-btn', '›')
  const title = el('span', 'cal-title')
  const toggle = el('div', 'cal-days')
  const five = el('button', null, t('5 Tage'))
  const seven = el('button', null, t('7 Tage'))
  for (const b of [today, prev, next, five, seven]) b.type = 'button'
  prev.title = t('Vorherige Woche')
  next.title = t('Nächste Woche')
  toggle.append(five, seven)
  bar.append(today, prev, next, title, toggle)

  const grid = el('div', 'cal-grid')
  body.append(bar, grid)
  body.classList.add('cal-body')

  const key = () => weekStart.toISOString()

  async function fetchWeek (force = false) {
    const k = key()
    const hit = cache.get(k)
    if (hit && !force && Date.now() - hit.at < 5 * 60_000) return
    loading = true
    error = ''
    render()
    try {
      // Immer die ganze Woche holen – 5/7 Tage ist nur die Ansicht.
      const res = await api.fetchCalendarRange(weekStart, addDays(weekStart, 7))
      if (res.ok) cache.set(k, { items: res.items, at: Date.now() })
      else error = res.error
    } catch (err) {
      error = err.message
    }
    loading = false
    if (k === key()) render()
  }

  function render () {
    five.classList.toggle('active', days === 5)
    seven.classList.toggle('active', days === 7)
    title.textContent = fmtRange(weekStart, days)
    const items = cache.get(key())?.items || []
    const dates = Array.from({ length: days }, (_, i) => addDays(weekStart, i))
    const now = new Date()
    const cols = `46px repeat(${days}, minmax(0, 1fr))`

    // Kopf: Wochentage
    const head = el('div', 'cal-head')
    head.style.gridTemplateColumns = cols
    head.appendChild(el('span'))
    for (const d of dates) {
      const cell = el('div', `cal-day-head${sameDay(d, now) ? ' today' : ''}`)
      cell.append(el('b', null, String(d.getDate())), el('span', null, d.toLocaleDateString(locale(), { weekday: 'short' })))
      head.appendChild(cell)
    }

    // Ganztägige Termine
    const allDay = el('div', 'cal-allday')
    allDay.style.gridTemplateColumns = cols
    allDay.appendChild(el('span', 'cal-gutter-label', t('ganzt.')))
    for (const d of dates) {
      const cell = el('div', 'cal-allday-cell')
      const dayEnd = addDays(d, 1)
      for (const ev of items.filter((x) => x.allDay && new Date(x.start) < dayEnd && new Date(x.end) > d)) {
        const chip = el('button', 'cal-chip', ev.summary || t('(ohne Titel)'))
        chip.type = 'button'
        chip.title = ev.summary
        chip.addEventListener('click', () => eventPopover(ev, chip))
        cell.appendChild(chip)
      }
      allDay.appendChild(cell)
    }

    // Stundenraster
    const scroll = el('div', 'cal-scroll')
    const hours = el('div', 'cal-hours')
    hours.style.gridTemplateColumns = cols
    hours.style.height = `${24 * HOUR_H}px`
    const gutter = el('div', 'cal-gutter')
    for (let h = 1; h < 24; h++) {
      const label = el('span', null, `${String(h).padStart(2, '0')}:00`)
      label.style.top = `${h * HOUR_H}px`
      gutter.appendChild(label)
    }
    hours.appendChild(gutter)
    for (const d of dates) {
      const col = el('div', `cal-col${sameDay(d, now) ? ' today' : ''}`)
      col.style.backgroundSize = `100% ${HOUR_H}px`
      const dayStart = d.getTime()
      const dayEnd = addDays(d, 1).getTime()
      const timed = items
        .filter((x) => !x.allDay)
        .map((x) => ({ ev: x, s: Math.max(Date.parse(x.start), dayStart), e: Math.min(Date.parse(x.end), dayEnd) }))
        .filter((x) => x.e > dayStart && x.s < dayEnd && x.e > x.s)
      for (const x of layoutDay(timed)) {
        const top = hourOf(new Date(x.s)) * HOUR_H
        const height = Math.max(20, ((x.e - x.s) / 3_600_000) * HOUR_H - 2)
        const block = el('button', `cal-event${x.e < now.getTime() ? ' past' : ''}`)
        block.type = 'button'
        Object.assign(block.style, {
          top: `${top}px`,
          height: `${height}px`,
          left: `calc(${(x.col / x.cols) * 100}% + 2px)`,
          width: `calc(${100 / x.cols}% - 4px)`
        })
        block.append(el('b', null, x.ev.summary || t('(ohne Titel)')))
        if (height > 34) block.appendChild(el('span', null, `${fmtTime(new Date(x.ev.start))}–${fmtTime(new Date(x.ev.end))}${x.ev.location ? ` · ${x.ev.location}` : ''}`))
        block.title = `${x.ev.summary}\n${fmtTime(new Date(x.ev.start))}–${fmtTime(new Date(x.ev.end))}${x.ev.location ? `\n${x.ev.location}` : ''}`
        block.addEventListener('click', () => eventPopover(x.ev, block))
        col.appendChild(block)
      }
      if (sameDay(d, now)) {
        const line = el('div', 'cal-now')
        line.style.top = `${hourOf(now) * HOUR_H}px`
        col.appendChild(line)
      }
      hours.appendChild(col)
    }
    scroll.appendChild(hours)

    // Stelle halten, wenn selbst gescrollt wurde – sonst zur aktuellen Stunde (bzw. 7 Uhr).
    const keepScroll = userScrolled ? grid.querySelector('.cal-scroll')?.scrollTop : undefined
    const nodes = [head, allDay, scroll]
    if (error) {
      const box = el('div', 'error', t('Kalender nicht geladen: {error}', { error }))
      const retry = el('button', null, t('Erneut versuchen'))
      retry.addEventListener('click', () => fetchWeek(true))
      box.appendChild(retry)
      nodes.splice(2, 0, box)
    } else if (loading && !items.length) {
      nodes.splice(2, 0, el('div', 'cal-loading', t('Lädt Termine …')))
    }
    grid.replaceChildren(...nodes)
    const target = keepScroll ?? Math.max(0, (sameDay(weekStart, mondayOf(now)) ? now.getHours() - 1 : 7) * HOUR_H)
    // Hat das Fenster noch keine Höhe (gerade erst geöffnet), nach dem Layout nochmals setzen.
    scroll.scrollTop = target
    requestAnimationFrame(() => { if (scroll.isConnected && !userScrolled) scroll.scrollTop = target })
    scroll.addEventListener('wheel', () => { userScrolled = true }, { passive: true })
    scroll.addEventListener('pointerdown', () => { userScrolled = true })
  }

  const go = (deltaWeeks) => {
    userScrolled = false
    weekStart = deltaWeeks === 0 ? mondayOf(new Date()) : addDays(weekStart, deltaWeeks * 7)
    render()
    fetchWeek()
  }
  today.addEventListener('click', () => go(0))
  prev.addEventListener('click', () => go(-1))
  next.addEventListener('click', () => go(1))
  const setDays = (n) => {
    days = n
    try { localStorage.setItem(DAYS_KEY, String(n)) } catch { /* nur Komfort */ }
    render()
  }
  five.addEventListener('click', () => setDays(5))
  seven.addEventListener('click', () => setDays(7))

  // Jetzt-Linie und „vorbei“ jede Minute nachziehen.
  const timer = setInterval(() => { if (body.isConnected && !body.closest('[hidden]')) render() }, 60_000)

  render()
  fetchWeek()
  return {
    show: () => fetchWeek(),
    destroy: () => clearInterval(timer)
  }
}

/* ============================================================ werkzeuge */

/** Einstellung eines Fensters aus localStorage; fehlt sie oder ist sie kaputt, gilt der Standard. */
function loadPref (key, fallback) {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || 'null')
    return raw && typeof raw === 'object' ? { ...fallback, ...raw } : { ...fallback }
  } catch {
    return { ...fallback }
  }
}

function savePref (key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* nur Komfort */ }
}

const lower = (text) => (text || '').toLocaleLowerCase('de-CH')
const timeOf = (value) => Date.parse(value || '') || 0

const SORT_ICON = svg('<path d="M3 4.5h10M4.8 8h6.4M6.6 11.5h2.8"/>')
const DIR_ICON = svg('<path d="M8 3v10M4.2 9.4L8 13l3.8-3.6"/>')

/** Knopf „Sortieren nach …“ mit Symbol, aktuellem Namen und Pfeil. Liefert { node, setLabel }. */
function sortPill (title) {
  const node = el('button', 'dwx-pill')
  node.type = 'button'
  node.title = title
  node.setAttribute('aria-haspopup', 'menu')
  const label = el('span', 'dwx-pill-label')
  node.append(icon(SORT_ICON), label, icon(ICONS.down))
  return { node, setLabel: (text) => { label.textContent = text } }
}

/** Menü mit einer Auswahl; die aktuelle trägt den Haken. */
function openSortMenu (anchor, options, current, onPick) {
  const box = el('div')
  box.appendChild(menuHead(t('Sortieren nach')))
  for (const opt of options) {
    box.appendChild(menuItem(opt.label, () => onPick(opt.id), { mark: opt.id === current ? '✓' : '' }))
  }
  openPopover(box, { anchor, className: 'dwx-sort-pop' })
}

/* ============================================================== tickets */

const TICKET_SORT_KEY = 'desktop.tickets.sort'
const PRIO_RANK = { blocker: 0, highest: 0, critical: 1, high: 2, medium: 3, normal: 3, low: 4, lowest: 5, minor: 5, trivial: 6 }

const prioRank = (issue) => PRIO_RANK[(issue.priority || '').toLowerCase()] ?? 9
const ticketNo = (issue) => Number(String(issue.key || '').split('-')[1]) || 0
/** Letzte Bewegung am Ticket: Änderung in Jira oder der neueste Kommentar. */
const activityOf = (issue) => Math.max(timeOf(issue.updated), timeOf(issue.lastComment?.created), timeOf(issue.created))

/** Stelle in der Liste der Einstellungen; ohne Status zählt „Kein Status“, ein gelöschter Status ganz hinten. */
function ownStatusRank (issue) {
  const id = entryOf(issue.key).status
  const rank = ownStatuses().findIndex((s) => (id ? s.id === id : s.default))
  return rank < 0 ? 999 : rank
}

/** cmp: natürliche Reihenfolge; der Umkehr-Knopf dreht sie. */
const TICKET_SORTS = [
  { id: 'newest', label: t('Neueste zuerst'), short: t('Neueste'), cmp: (a, b) => timeOf(b.created) - timeOf(a.created) },
  { id: 'oldest', label: t('Älteste zuerst'), short: t('Älteste'), cmp: (a, b) => timeOf(a.created) - timeOf(b.created) },
  { id: 'activity', label: t('Letzte Aktivität'), short: t('Aktivität'), cmp: (a, b) => activityOf(b) - activityOf(a) },
  { id: 'priority', label: t('Priorität'), short: t('Priorität'), cmp: (a, b) => prioRank(a) - prioRank(b) },
  { id: 'own', label: t('Mein Status'), short: t('Mein Status'), cmp: (a, b) => ownStatusRank(a) - ownStatusRank(b) },
  { id: 'key', label: t('Ticket-Nr.'), short: t('Ticket-Nr.'), cmp: (a, b) => ticketNo(a) - ticketNo(b) },
  { id: 'reporter', label: t('Melder A–Z'), short: t('Melder'), cmp: (a, b) => lower(a.reporter).localeCompare(lower(b.reporter), 'de-CH') }
]

const PRIO_COLOR = { 'p-high': 'var(--red)', 'p-mid': 'var(--amber)', 'p-low': 'var(--key)' }

function ticketsWidget (body) {
  body.classList.add('dwx-pane')
  const pref = loadPref(TICKET_SORT_KEY, { by: 'newest', rev: false, unread: false })
  let query = ''

  const bar = el('div', 'dwx-bar')
  const search = el('input', 'dwx-search')
  search.type = 'search'
  search.placeholder = t('Filtern: Nr., Titel, Melder, Notiz …')
  search.setAttribute('aria-label', t('Tickets filtern'))
  search.autocomplete = 'off'
  search.spellcheck = false
  const sort = sortPill(t('Sortieren nach'))
  const dir = el('button', 'dwx-icon')
  dir.type = 'button'
  dir.setAttribute('aria-label', t('Reihenfolge umkehren'))
  dir.appendChild(icon(DIR_ICON))
  const unread = el('button', 'dwx-chip')
  unread.type = 'button'
  unread.title = t('Nur ungelesene Tickets zeigen')
  const unreadCount = el('b')
  unread.append(el('span', null, t('Nur ungelesene')), unreadCount)
  const count = el('span', 'dwx-count')
  bar.append(search, sort.node, dir, unread, count)

  const list = el('div', 'dw-list')
  body.append(bar, list)

  const sortDef = () => TICKET_SORTS.find((s) => s.id === pref.by) || TICKET_SORTS[0]

  function matches (issue, terms) {
    if (!terms.length) return true
    const entry = entryOf(issue.key)
    const notes = (entry.notes || []).map((n) => n.text).join(' ')
    const hay = lower(`${issue.key} ${issue.summary || ''} ${issue.reporter || ''} ${entry.note || ''} ${notes}`)
    return terms.every((t) => hay.includes(t))
  }

  function ticketRow (issue, byCreated) {
    const row = el('div', 'dw-ticket dwt-row')
    if (isUnread(issue)) row.classList.add('is-unread')
    const prio = PRIO_COLOR[prioClass(issue.priority || '')]
    if (prio) row.style.setProperty('--dwt-prio', prio)
    const entry = entryOf(issue.key)
    const main = el('div', 'dw-ticket-main')
    const top = el('div', 'dw-ticket-top')
    top.append(el('span', 'dw-key', issue.key), el('span', 'dw-ticket-who', issue.reporter || ''))
    const stamp = byCreated ? timeOf(issue.created) : activityOf(issue)
    if (stamp) {
      const when = new Date(stamp)
      const time = el('span', 'dwt-time', relativeTime(when))
      time.title = `${byCreated ? t('Erstellt') : t('Letzte Aktivität')}: ${fmtShortDate(when)} ${fmtTime(when)}`
      top.appendChild(time)
    }
    main.append(top, el('div', 'dw-ticket-title', issue.summary || ''))
    // Pipeline: Stand in der Sprache der Oberfläche (gespeichert ist er deutsch).
    const note = hasChecklist(issue.key) ? checklistSummary(issue.key) : entry.note
    if (note) main.appendChild(el('div', 'dw-ticket-note', note))
    row.append(main, statusChip(issue, render))
    row.title = `${issue.priority ? `${t('Priorität: {priority}', { priority: issue.priority })}\n` : ''}${t('Klick: im Werkzeug „Tickets“ öffnen')}`
    row.addEventListener('click', () => showTicketInTool(issue.key))
    return row
  }

  function render () {
    const def = sortDef()
    sort.setLabel(def.short)
    dir.classList.toggle('rev', !!pref.rev)
    dir.setAttribute('aria-pressed', String(!!pref.rev))
    dir.title = pref.rev ? t('Reihenfolge umgekehrt – Klick stellt sie zurück') : t('Reihenfolge umkehren')

    const all = state.issues
    const unreadTotal = all.filter(isUnread).length
    unread.setAttribute('aria-pressed', String(!!pref.unread))
    unreadCount.textContent = unreadTotal ? String(unreadTotal) : ''
    unreadCount.hidden = !unreadTotal

    if (!all.length) {
      count.textContent = ''
      list.replaceChildren(el('p', 'dw-muted', state.config?.jira?.token ? t('Keine offenen Tickets in der Queue.') : t('Jira noch nicht verbunden.')))
      return
    }

    const terms = lower(query).split(/\s+/).filter(Boolean)
    const sign = pref.rev ? -1 : 1
    const shown = all
      .filter((issue) => (!pref.unread || isUnread(issue)) && matches(issue, terms))
      .sort((a, b) => (def.cmp(a, b) * sign) || (timeOf(b.created) - timeOf(a.created)))

    count.textContent = shown.length === all.length
      ? tn(all.length, '{n} Ticket', '{n} Tickets')
      : t('{shown} von {total}', { shown: shown.length, total: all.length })

    if (!shown.length) {
      const empty = el('p', 'dw-muted dwx-empty', pref.unread && !terms.length ? t('Alles gelesen.') : t('Keine Treffer.'))
      const reset = el('button', 'dwx-link', t('Filter zurücksetzen'))
      reset.type = 'button'
      reset.addEventListener('click', () => {
        query = ''
        search.value = ''
        pref.unread = false
        savePref(TICKET_SORT_KEY, pref)
        render()
      })
      empty.appendChild(reset)
      list.replaceChildren(empty)
      return
    }
    const byCreated = def.id === 'newest' || def.id === 'oldest'
    list.replaceChildren(...shown.map((issue) => ticketRow(issue, byCreated)))
  }

  search.addEventListener('input', () => {
    query = search.value.trim()
    render()
  })
  search.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !search.value) return
    e.stopPropagation()
    search.value = ''
    query = ''
    render()
  })
  sort.node.addEventListener('click', () => openSortMenu(sort.node, TICKET_SORTS, sortDef().id, (id) => {
    pref.by = id
    pref.rev = false
    savePref(TICKET_SORT_KEY, pref)
    list.scrollTop = 0
    render()
  }))
  dir.addEventListener('click', () => {
    pref.rev = !pref.rev
    savePref(TICKET_SORT_KEY, pref)
    list.scrollTop = 0
    render()
  })
  unread.addEventListener('click', () => {
    pref.unread = !pref.unread
    savePref(TICKET_SORT_KEY, pref)
    render()
  })

  const off = onData(render)
  render()
  return { show: render, destroy: off }
}

/* ================================================================ todos */

const TODO_VIEW_KEY = 'desktop.todos.view'
const TODO_PRIOS = ['low', 'mid', 'high']
const TODO_PRIO_LABEL = { low: t('tief'), mid: t('mittel'), high: t('hoch') }

const todoPrio = (todo) => (TODO_PRIOS.includes(todo.priority) ? todo.priority : 'low')
const doneLast = (a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0)

const TODO_SORTS = [
  { id: 'open', label: t('Offen zuerst'), short: t('Offen zuerst'), cmp: doneLast },
  { id: 'prio', label: t('Priorität'), short: t('Priorität'), cmp: (a, b) => doneLast(a, b) || TODO_PRIOS.indexOf(todoPrio(b)) - TODO_PRIOS.indexOf(todoPrio(a)) },
  { id: 'new', label: t('Neueste'), short: t('Neueste'), cmp: (a, b) => timeOf(b.created) - timeOf(a.created) }
]

function todosWidget (body) {
  body.classList.add('dw-todos')
  const pref = loadPref(TODO_VIEW_KEY, { filter: 'all', sort: 'open' })

  const form = el('form', 'dw-todo-add')
  form.autocomplete = 'off'
  const input = el('input')
  input.placeholder = t('Neues Todo …  Enter')
  input.setAttribute('aria-label', t('Neues Todo'))
  form.appendChild(input)

  const bar = el('div', 'dwx-bar')
  const seg = el('div', 'dwx-seg')
  seg.setAttribute('role', 'group')
  seg.setAttribute('aria-label', t('Welche Todos zeigen'))
  const onlyOpen = el('button', null, t('Offen'))
  const everything = el('button', null, t('Alle'))
  onlyOpen.type = 'button'
  everything.type = 'button'
  seg.append(onlyOpen, everything)
  const sort = sortPill(t('Sortieren nach'))
  const count = el('span', 'dwx-count')
  bar.append(seg, sort.node, count)

  const list = el('div', 'dw-list')
  body.append(form, bar, list)

  const changed = () => saveTodos() // meldet die Änderung auch allen anderen Fenstern
  const sortDef = () => TODO_SORTS.find((s) => s.id === pref.sort) || TODO_SORTS[0]

  form.addEventListener('submit', (e) => {
    e.preventDefault()
    const text = input.value.trim()
    if (!text) return
    state.todos.unshift(newTodo(text))
    input.value = ''
    changed()
  })

  function todoRow (todo) {
    const level = todoPrio(todo)
    const row = el('div', `dw-todo dwx-todo${todo.done ? ' done' : ''} prio-${level}`)
    const next = TODO_PRIOS[(TODO_PRIOS.indexOf(level) + 1) % TODO_PRIOS.length]
    const prio = el('button', 'dwx-prio')
    prio.type = 'button'
    prio.title = t('Priorität: {level} – Klick: {next}', { level: TODO_PRIO_LABEL[level], next: TODO_PRIO_LABEL[next] })
    prio.setAttribute('aria-label', t('Priorität {level}, wechseln auf {next}', { level: TODO_PRIO_LABEL[level], next: TODO_PRIO_LABEL[next] }))
    prio.addEventListener('click', () => {
      todo.priority = next
      changed()
    })
    const del = el('button', 'dw-btn dw-del')
    del.type = 'button'
    del.title = t('Löschen')
    del.setAttribute('aria-label', t('Löschen'))
    del.appendChild(icon(svg('<path d="M4 4l8 8M12 4l-8 8"/>')))
    del.addEventListener('click', () => {
      state.todos = state.todos.filter((t) => t.id !== todo.id)
      changed()
    })
    row.append(prio, todoCheck(todo), el('span', 'dw-todo-text', todo.text), del)
    return row
  }

  function render () {
    const def = sortDef()
    sort.setLabel(def.short)
    const openOnly = pref.filter === 'open'
    onlyOpen.classList.toggle('active', openOnly)
    everything.classList.toggle('active', !openOnly)
    onlyOpen.setAttribute('aria-pressed', String(openOnly))
    everything.setAttribute('aria-pressed', String(!openOnly))

    const open = state.todos.filter((t) => !t.done).length
    count.textContent = !state.todos.length ? '' : openOnly ? t('{n} offen', { n: open }) : t('{n} offen · {total} total', { n: open, total: state.todos.length })

    const todos = state.todos.filter((t) => !openOnly || !t.done).sort(def.cmp)
    if (!todos.length) {
      list.replaceChildren(el('p', 'dw-muted', state.todos.length ? t('Nichts offen.') : t('Noch keine Todos.')))
      return
    }
    list.replaceChildren(...todos.map(todoRow))
  }

  const setFilter = (value) => {
    pref.filter = value
    savePref(TODO_VIEW_KEY, pref)
    render()
  }
  onlyOpen.addEventListener('click', () => setFilter('open'))
  everything.addEventListener('click', () => setFilter('all'))
  sort.node.addEventListener('click', () => openSortMenu(sort.node, TODO_SORTS, sortDef().id, (id) => {
    pref.sort = id
    savePref(TODO_VIEW_KEY, pref)
    render()
  }))

  const off = onData(render)
  render()
  return { show: render, destroy: off }
}

/* ============================================================== termine */

/** „25 Min.“, „1 Std. 10 Min.“, „3 Tg.“ – aufgerundet, nie 0. */
function fmtSpan (ms) {
  const min = Math.max(1, Math.ceil(ms / 60_000))
  if (min < 60) return t('{n} Min.', { n: min })
  if (min < 1440) {
    const h = Math.floor(min / 60)
    const m = min % 60
    return m ? t('{h} Std. {m} Min.', { h, m }) : t('{h} Std.', { h })
  }
  return t('{n} Tg.', { n: Math.round(min / 1440) })
}

function meetingsWidget (body) {
  body.classList.add('dw-list', 'dwm-list')
  const render = () => {
    const now = Date.now()
    const upcoming = state.events
      .filter((ev) => Date.parse(ev.end) > now)
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    if (!upcoming.length) {
      body.replaceChildren(el('p', 'dw-muted', t('Keine anstehenden Termine.')))
      return
    }
    // Der nächste Termin, der noch nicht läuft, bekommt den Countdown.
    const nextUp = upcoming.find((ev) => !ev.allDay && Date.parse(ev.start) > now) || null
    const nodes = []
    let day = null
    for (const ev of upcoming) {
      const start = new Date(ev.start)
      const end = new Date(ev.end)
      const key = startOfDay(start).getTime()
      if (key !== day) {
        day = key
        nodes.push(el('div', 'dw-day', dayLabel(start)))
      }
      const running = !ev.allDay && start.getTime() <= now
      const row = el('button', `dw-meeting dwm${running ? ' now' : ''}${ev === nextUp ? ' next' : ''}${ev.allDay ? ' allday' : ''}`)
      row.type = 'button'

      const time = el('span', 'dw-meeting-time')
      if (ev.allDay) time.appendChild(el('b', null, t('ganzt.')))
      else time.append(el('b', null, fmtTime(start)), el('i', null, fmtTime(end)))

      const main = el('span', 'dwm-main')
      main.appendChild(el('span', 'dw-meeting-title', ev.summary || t('(ohne Titel)')))
      if (ev.location) {
        const loc = el('span', 'dwm-loc', ev.location)
        loc.title = ev.location
        main.appendChild(loc)
      }
      row.append(time, main)

      if (running) {
        row.appendChild(el('span', 'dwm-badge', t('Jetzt · noch {span}', { span: fmtSpan(end.getTime() - now) })))
        const total = end.getTime() - start.getTime()
        const bar = el('span', 'dwm-progress')
        const fill = el('i')
        fill.style.width = `${total > 0 ? Math.min(100, Math.max(0, ((now - start.getTime()) / total) * 100)).toFixed(1) : 0}%`
        bar.appendChild(fill)
        row.appendChild(bar)
      } else if (ev === nextUp) {
        row.appendChild(el('span', 'dwm-badge', t('in {span}', { span: fmtSpan(start.getTime() - now) })))
      }
      row.addEventListener('click', () => eventPopover(ev, row))
      nodes.push(row)
    }
    body.replaceChildren(...nodes)
  }
  const off = onData(render)
  // Restzeit und Countdown laufen mit, solange das Fenster zu sehen ist.
  const timer = setInterval(() => { if (body.isConnected && !body.closest('[hidden]')) render() }, 30_000)
  render()
  return {
    show: render,
    destroy: () => {
      clearInterval(timer)
      off()
    }
  }
}

/* ============================================================ register */

// create(body, ctx) → { show?, destroy?, resize?, title? }; ctx = { setTitle(text), focus() } ist freiwillig.
export const WIDGETS = {
  calendar: {
    title: t('Kalender'),
    hint: t('Woche'),
    icon: svg('<rect x="2" y="3" width="12" height="11" rx="2.2"/><path d="M2 6.6h12M5.4 1.8v2.4M10.6 1.8v2.4"/>'),
    create: (body, ctx) => calendarWidget(body, ctx)
  },
  tickets: {
    title: 'Tickets',
    hint: 'Queue',
    // Queue als Eingangskorb – das Listen-/Tabellen-Symbol gehört dem grossen Tickets-Werkzeug.
    icon: svg('<path d="M2 9.4l1.5-5A1.6 1.6 0 0 1 5 3.2h6a1.6 1.6 0 0 1 1.5 1.2L14 9.4v3.1a1.3 1.3 0 0 1-1.3 1.3H3.3A1.3 1.3 0 0 1 2 12.5z"/><path d="M2 9.4h3.3l1 1.7h3.4l1-1.7H14"/>'),
    create: (body, ctx) => ticketsWidget(body, ctx)
  },
  todos: {
    title: t('Todos'),
    icon: svg('<rect x="2.2" y="2.2" width="11.6" height="11.6" rx="3"/><path d="M5.2 8.2l2 2 3.8-4"/>'),
    create: (body, ctx) => todosWidget(body, ctx)
  },
  tasks: {
    title: t('Deine Aufgaben'),
    hint: t('KI und eigene'),
    icon: svg('<path d="M2.6 4.4l1.3 1.3 2.2-2.6M2.6 10.4l1.3 1.3 2.2-2.6M8.6 4.8h5M8.6 10.8h5"/>'),
    create: (body) => tasksPanel(body)
  },
  meetings: {
    title: t('Termine'),
    hint: t('als Liste'),
    icon: svg('<circle cx="8" cy="8" r="6"/><path d="M8 4.6V8l2.4 1.6"/>'),
    create: (body, ctx) => meetingsWidget(body, ctx)
  },
  // Eingebettete Werkzeuge (AI Chat, Tickets-Werkzeug) aus desktop-tools.js
  ...TOOL_WIDGETS
}
