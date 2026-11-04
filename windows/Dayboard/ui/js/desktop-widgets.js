// Fenster-Inhalte für den Desktop (desktop.js). Jedes Widget baut sich in den
// Fensterkörper und meldet sich für Datenänderungen an (onData); create()
// liefert { show?, destroy? }. Kalender, Tickets, Todos und Termine nutzen
// dieselben Daten wie das Werkzeug „Tickets“ – Änderungen hier sind dort
// sofort sichtbar und umgekehrt.

import { api } from './api.js'
import { state, entryOf, saveTodos, onData } from './state.js'
import { el, icon, fmtTime, dayLabel, startOfDay, validColor } from './util.js'
import { openPopover } from './popover.js'
import { statusChip } from './tickets.js'
import { showTicketInTool } from './tickets-tool.js'
import { tasksPanel } from './tasks.js'

const svg = (paths) => `<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`

const DAY = 86_400_000

/* ============================================================ kalender */

const HOUR_H = 46 // Höhe einer Stunde im Raster (px)
const DAYS_KEY = 'desktop.calendarDays'

function mondayOf (date) {
  const d = startOfDay(date)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return d
}

const sameDay = (a, b) => startOfDay(a).getTime() === startOfDay(b).getTime()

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
  const end = new Date(start.getTime() + (days - 1) * DAY)
  const left = start.toLocaleDateString('de-CH', { day: 'numeric', month: start.getMonth() === end.getMonth() ? undefined : 'long' })
  const right = end.toLocaleDateString('de-CH', { day: 'numeric', month: 'long', year: 'numeric' })
  return `${left}. – ${right}`
}

function eventPopover (ev, anchor) {
  const box = el('div', 'cal-pop')
  const start = new Date(ev.start)
  const end = new Date(ev.end)
  box.append(
    el('strong', null, ev.summary || '(ohne Titel)'),
    el('span', null, ev.allDay
      ? `${start.toLocaleDateString('de-CH', { weekday: 'long', day: 'numeric', month: 'long' })} · ganztägig`
      : `${start.toLocaleDateString('de-CH', { weekday: 'long', day: 'numeric', month: 'long' })} · ${fmtTime(start)}–${fmtTime(end)}`))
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
  const today = el('button', 'cal-today', 'Heute')
  const prev = el('button', 'dw-btn', '‹')
  const next = el('button', 'dw-btn', '›')
  const title = el('span', 'cal-title')
  const toggle = el('div', 'cal-days')
  const five = el('button', null, '5 Tage')
  const seven = el('button', null, '7 Tage')
  for (const b of [today, prev, next, five, seven]) b.type = 'button'
  prev.title = 'Vorherige Woche'
  next.title = 'Nächste Woche'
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
      const res = await api.fetchCalendarRange(weekStart, new Date(weekStart.getTime() + 7 * DAY))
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
    const dates = Array.from({ length: days }, (_, i) => new Date(weekStart.getTime() + i * DAY))
    const now = new Date()
    const cols = `46px repeat(${days}, minmax(0, 1fr))`

    // Kopf: Wochentage
    const head = el('div', 'cal-head')
    head.style.gridTemplateColumns = cols
    head.appendChild(el('span'))
    for (const d of dates) {
      const cell = el('div', `cal-day-head${sameDay(d, now) ? ' today' : ''}`)
      cell.append(el('b', null, String(d.getDate())), el('span', null, d.toLocaleDateString('de-CH', { weekday: 'short' })))
      head.appendChild(cell)
    }

    // Ganztägige Termine
    const allDay = el('div', 'cal-allday')
    allDay.style.gridTemplateColumns = cols
    allDay.appendChild(el('span', 'cal-gutter-label', 'ganzt.'))
    for (const d of dates) {
      const cell = el('div', 'cal-allday-cell')
      const dayEnd = new Date(d.getTime() + DAY)
      for (const ev of items.filter((x) => x.allDay && new Date(x.start) < dayEnd && new Date(x.end) > d)) {
        const chip = el('button', 'cal-chip', ev.summary || '(ohne Titel)')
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
      const dayEnd = dayStart + DAY
      const timed = items
        .filter((x) => !x.allDay)
        .map((x) => ({ ev: x, s: Math.max(Date.parse(x.start), dayStart), e: Math.min(Date.parse(x.end), dayEnd) }))
        .filter((x) => x.e > dayStart && x.s < dayEnd && x.e > x.s)
      for (const x of layoutDay(timed)) {
        const top = ((x.s - dayStart) / 3_600_000) * HOUR_H
        const height = Math.max(20, ((x.e - x.s) / 3_600_000) * HOUR_H - 2)
        const block = el('button', `cal-event${x.e < now.getTime() ? ' past' : ''}`)
        block.type = 'button'
        Object.assign(block.style, {
          top: `${top}px`,
          height: `${height}px`,
          left: `calc(${(x.col / x.cols) * 100}% + 2px)`,
          width: `calc(${100 / x.cols}% - 4px)`
        })
        block.append(el('b', null, x.ev.summary || '(ohne Titel)'))
        if (height > 34) block.appendChild(el('span', null, `${fmtTime(new Date(x.ev.start))}–${fmtTime(new Date(x.ev.end))}${x.ev.location ? ` · ${x.ev.location}` : ''}`))
        block.title = `${x.ev.summary}\n${fmtTime(new Date(x.ev.start))}–${fmtTime(new Date(x.ev.end))}${x.ev.location ? `\n${x.ev.location}` : ''}`
        block.addEventListener('click', () => eventPopover(x.ev, block))
        col.appendChild(block)
      }
      if (sameDay(d, now)) {
        const line = el('div', 'cal-now')
        line.style.top = `${((now - startOfDay(now)) / 3_600_000) * HOUR_H}px`
        col.appendChild(line)
      }
      hours.appendChild(col)
    }
    scroll.appendChild(hours)

    // Stelle halten, wenn selbst gescrollt wurde – sonst zur aktuellen Stunde (bzw. 7 Uhr).
    const keepScroll = userScrolled ? grid.querySelector('.cal-scroll')?.scrollTop : undefined
    const nodes = [head, allDay, scroll]
    if (error) {
      const box = el('div', 'error', `Kalender nicht geladen: ${error}`)
      const retry = el('button', null, 'Erneut versuchen')
      retry.addEventListener('click', () => fetchWeek(true))
      box.appendChild(retry)
      nodes.splice(2, 0, box)
    } else if (loading && !items.length) {
      nodes.splice(2, 0, el('div', 'cal-loading', 'Lädt Termine …'))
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
    weekStart = deltaWeeks === 0 ? mondayOf(new Date()) : new Date(weekStart.getTime() + deltaWeeks * 7 * DAY)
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

/* ============================================================== tickets */

function ticketsWidget (body) {
  body.classList.add('dw-list')
  const render = () => {
    const issues = [...state.issues].sort((a, b) => (Date.parse(b.created || '') || 0) - (Date.parse(a.created || '') || 0))
    if (!issues.length) {
      body.replaceChildren(el('p', 'dw-muted', state.config?.jira?.token ? 'Keine offenen Tickets in der Queue.' : 'Jira noch nicht verbunden.'))
      return
    }
    body.replaceChildren(...issues.map((issue) => {
      const row = el('div', 'dw-ticket')
      if (Date.now() - Date.parse(issue.created || '') < DAY) row.classList.add('is-new')
      const entry = entryOf(issue.key)
      const main = el('div', 'dw-ticket-main')
      const top = el('div', 'dw-ticket-top')
      top.append(el('span', 'dw-key', issue.key), el('span', 'dw-ticket-who', issue.reporter || ''))
      main.append(top, el('div', 'dw-ticket-title', issue.summary))
      if (entry.note) {
        const note = el('div', 'dw-ticket-note', entry.note)
        note.style.setProperty('--note-color', validColor(entry.noteColor, 'var(--faint)'))
        main.appendChild(note)
      }
      row.append(main, statusChip(issue, render))
      row.title = 'Klick: im Werkzeug „Tickets“ öffnen'
      row.addEventListener('click', () => showTicketInTool(issue.key))
      return row
    }))
  }
  const off = onData(render)
  render()
  return { show: render, destroy: off }
}

/* ================================================================ todos */

function todosWidget (body) {
  body.classList.add('dw-todos')
  const form = el('form', 'dw-todo-add')
  form.autocomplete = 'off'
  const input = el('input')
  input.placeholder = 'Neues Todo …  Enter'
  input.setAttribute('aria-label', 'Neues Todo')
  form.appendChild(input)
  const list = el('div', 'dw-list')
  body.append(form, list)

  const changed = () => saveTodos() // meldet die Änderung auch allen anderen Fenstern

  form.addEventListener('submit', (e) => {
    e.preventDefault()
    const text = input.value.trim()
    if (!text) return
    state.todos.unshift({ id: `${Date.now()}-${Math.floor(Math.random() * 1000)}`, text, done: false, priority: 'low', created: new Date().toISOString() })
    input.value = ''
    changed()
  })

  const render = () => {
    const todos = [...state.todos].sort((a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0))
    if (!todos.length) {
      list.replaceChildren(el('p', 'dw-muted', 'Nichts offen.'))
      return
    }
    list.replaceChildren(...todos.map((todo) => {
      const row = el('div', `dw-todo${todo.done ? ' done' : ''} prio-${todo.priority || 'low'}`)
      const check = el('button', 'dw-check')
      check.type = 'button'
      check.setAttribute('role', 'checkbox')
      check.setAttribute('aria-checked', String(!!todo.done))
      check.title = todo.done ? 'Wieder öffnen' : 'Erledigt'
      check.addEventListener('click', () => { todo.done = !todo.done; changed() })
      const del = el('button', 'dw-btn dw-del')
      del.type = 'button'
      del.title = 'Löschen'
      del.setAttribute('aria-label', 'Löschen')
      del.appendChild(icon(svg('<path d="M4 4l8 8M12 4l-8 8"/>')))
      del.addEventListener('click', () => {
        state.todos = state.todos.filter((t) => t.id !== todo.id)
        changed()
      })
      row.append(check, el('span', 'dw-todo-text', todo.text), del)
      return row
    }))
  }
  const off = onData(render)
  render()
  return { show: render, destroy: off }
}

/* ============================================================== termine */

function meetingsWidget (body) {
  body.classList.add('dw-list')
  const render = () => {
    const now = Date.now()
    const upcoming = state.events
      .filter((ev) => Date.parse(ev.end) > now)
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
    if (!upcoming.length) {
      body.replaceChildren(el('p', 'dw-muted', 'Keine anstehenden Termine.'))
      return
    }
    const nodes = []
    let day = null
    for (const ev of upcoming) {
      const start = new Date(ev.start)
      const key = startOfDay(start).getTime()
      if (key !== day) {
        day = key
        nodes.push(el('div', 'dw-day', dayLabel(start)))
      }
      const running = Date.parse(ev.start) <= now
      const row = el('button', `dw-meeting${running ? ' now' : ''}`)
      row.type = 'button'
      row.append(el('span', 'dw-meeting-time', ev.allDay ? 'ganzt.' : fmtTime(start)),
        el('span', 'dw-meeting-title', ev.summary || '(ohne Titel)'))
      row.addEventListener('click', () => eventPopover(ev, row))
      nodes.push(row)
    }
    body.replaceChildren(...nodes)
  }
  const off = onData(render)
  render()
  return { show: render, destroy: off }
}

/* ============================================================ register */

export const WIDGETS = {
  calendar: {
    title: 'Kalender',
    hint: 'Woche',
    icon: svg('<rect x="2" y="3" width="12" height="11" rx="2.2"/><path d="M2 6.6h12M5.4 1.8v2.4M10.6 1.8v2.4"/>'),
    create: calendarWidget
  },
  tickets: {
    title: 'Tickets',
    hint: 'Queue',
    icon: svg('<rect x="2" y="3" width="12" height="2.6" rx="1"/><rect x="2" y="6.8" width="12" height="2.6" rx="1"/><rect x="2" y="10.6" width="8" height="2.6" rx="1"/>'),
    create: ticketsWidget
  },
  todos: {
    title: 'Todos',
    icon: svg('<rect x="2.2" y="2.2" width="11.6" height="11.6" rx="3"/><path d="M5.2 8.2l2 2 3.8-4"/>'),
    create: todosWidget
  },
  tasks: {
    title: 'Deine Aufgaben',
    hint: 'KI und eigene',
    icon: svg('<path d="M2.6 4.4l1.3 1.3 2.2-2.6M2.6 10.4l1.3 1.3 2.2-2.6M8.6 4.8h5M8.6 10.8h5"/>'),
    create: tasksPanel
  },
  meetings: {
    title: 'Termine',
    hint: 'als Liste',
    icon: svg('<circle cx="8" cy="8" r="6"/><path d="M8 4.6V8l2.4 1.6"/>'),
    create: meetingsWidget
  }
}
