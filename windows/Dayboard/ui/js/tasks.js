// „Deine Aufgaben“: kurze Tagesliste, die die KI vorschlägt und du selbst ergänzt.
// Die Einträge sind normale Todos (todos.json), KI-Einträge tragen ai: true und
// optional ticket. Kachel im HUB, Fenster auf dem Desktop und Dialog zeigen also dieselbe
// Liste wie das Todo-Fenster. Die KI läuft nur auf Knopfdruck oder, wenn eingeschaltet, einmal täglich.

import { api } from './api.js'
import { state, saveConfig, saveTodos, dataChanged, onData } from './state.js'
import { $, el, icon, fmtTime, startOfDay } from './util.js'
import { switchRow } from './settings-parts.js'

const TASKS_ICON = '<svg width="44" height="44" viewBox="0 0 256 256" aria-hidden="true"><defs><linearGradient id="ht-ts" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#9d8cff"/><stop offset="1" stop-color="#ff7ac6"/></linearGradient></defs><rect x="8" y="8" width="240" height="240" rx="60" fill="url(#ht-ts)"/><g fill="none" stroke="#fff" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"><path d="M60 84l14 14 24-28"/><path d="M60 158l14 14 24-28"/><path d="M128 88h68M128 162h68"/></g></svg>'
const CLOSE_ICON = '<svg width="11" height="11" viewBox="0 0 10 10" aria-hidden="true"><path d="M1 1l8 8M9 1l-8 8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>'

const run = { busy: false, error: '' }

const dayKey = (date = new Date()) => `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
const norm = (text) => (text || '').trim().toLocaleLowerCase('de-CH')
const sameDay = (iso) => dayKey(new Date(iso || 0)) === dayKey()

const sorted = () => [...state.todos].sort((a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0))

function todayMeetings () {
  const start = startOfDay(new Date()).getTime()
  const end = start + 86_400_000
  return state.events
    .filter((ev) => Date.parse(ev.start) < end && Date.parse(ev.end) > start)
    .map((ev) => ({ time: ev.allDay ? 'all day' : fmtTime(new Date(ev.start)), summary: ev.summary || '' }))
}

/**
 * Neue KI-Liste: ersetzt offene KI-Einträge. Eigene Einträge bleiben, und was du heute
 * schon abgehakt hast, kommt nicht wieder. Gesendet wird nur ans gewählte Ticket-Modell.
 */
export async function generateTasks () {
  if (run.busy) return
  run.busy = true
  run.error = ''
  dataChanged()
  try {
    const issues = state.issues.map(({ key, summary, status, assignee, priority, created, due, lastComment }) => ({ key, summary, status, assignee, priority, created, due, lastComment }))
    const res = await api.ticketAiTasks({ issues, meetings: todayMeetings() })
    if (!res.ok) throw new Error(res.error)
    const doneToday = new Set(state.todos.filter((t) => t.ai && t.done && sameDay(t.created)).map((t) => norm(t.text)))
    const kept = state.todos.filter((t) => !t.ai || (t.done && sameDay(t.created)))
    const taken = new Set(kept.filter((t) => !t.done).map((t) => norm(t.text)))
    const stamp = Date.now()
    const fresh = res.tasks
      .filter((t) => !doneToday.has(norm(t.text)) && !taken.has(norm(t.text)))
      .map((t, i) => ({ id: `${stamp}-ai${i}`, text: t.text, done: false, priority: 'low', created: new Date().toISOString(), ai: true, ...(t.ticket ? { ticket: t.ticket } : {}) }))
    state.todos = [...fresh, ...kept]
    saveTodos()
  } catch (err) {
    run.error = err.message
    api.log(`aufgaben FEHLER: ${err.message}`)
  }
  run.busy = false
  saveConfig({ aiTasks: { ...state.config?.aiTasks, lastRun: dayKey() } })
  dataChanged()
}

/** Falls eingeschaltet: beim ersten erfolgreichen Abruf des Tages selbst erstellen. */
export function autoGenerateTasks () {
  const cfg = state.config?.aiTasks
  if (cfg?.auto && cfg.lastRun !== dayKey()) generateTasks()
}

function setDone (todo, done) {
  todo.done = done
  saveTodos()
}

function check (todo) {
  const btn = el('button', 'dw-check')
  btn.type = 'button'
  btn.setAttribute('role', 'checkbox')
  btn.setAttribute('aria-checked', String(!!todo.done))
  btn.title = todo.done ? 'Wieder öffnen' : 'Erledigt'
  btn.addEventListener('click', (e) => {
    e.stopPropagation()
    setDone(todo, !todo.done)
  })
  return btn
}

function aiButton (label) {
  const btn = el('button', 'btn btn-ghost tasks-ai', run.busy ? 'KI erstellt die Liste …' : label)
  btn.type = 'button'
  btn.disabled = run.busy
  btn.title = 'Die KI (Modell aus Einstellungen → KI) liest deine offenen Tickets samt Kommentaren, Notizen, Termine und Todos. Ist Claude gewählt, gehen sie an Anthropic.'
  btn.addEventListener('click', (e) => {
    e.stopPropagation()
    generateTasks()
  })
  return btn
}

async function openTicketKey (key) {
  closeTasksDialog()
  const { showTicketInTool } = await import('./tickets-tool.js')
  showTicketInTool(key)
}

/** Ticketnummer einer Aufgabe; ein Klick öffnet das Ticket und nicht die Kachel darunter. */
function ticketLink (key, disabled = false) {
  const link = el('button', 'tasks-key', key)
  link.type = 'button'
  link.title = 'Ticket öffnen'
  link.disabled = disabled
  link.addEventListener('click', (e) => {
    e.stopPropagation()
    openTicketKey(key)
  })
  return link
}

/** Die volle Liste mit Eingabefeld – im Dialog und im Fenster auf dem Desktop. */
export function tasksPanel (body) {
  body.classList.add('dw-todos', 'tasks-panel')
  const form = el('form', 'dw-todo-add')
  form.autocomplete = 'off'
  const input = el('input')
  input.placeholder = 'Eigene Aufgabe …  Enter'
  input.setAttribute('aria-label', 'Eigene Aufgabe')
  form.appendChild(input)
  const bar = el('div', 'tasks-bar')
  const list = el('div', 'dw-list')
  body.append(form, bar, list)

  form.addEventListener('submit', (e) => {
    e.preventDefault()
    const text = input.value.trim()
    if (!text) return
    state.todos.unshift({ id: `${Date.now()}-${Math.floor(Math.random() * 1000)}`, text, done: false, priority: 'low', created: new Date().toISOString() })
    input.value = ''
    saveTodos()
  })

  const render = () => {
    bar.replaceChildren(aiButton(state.todos.some((t) => t.ai) ? 'Mit KI neu erstellen' : 'Mit KI erstellen'))
    if (run.error) bar.appendChild(el('span', 'tasks-error', run.error))
    const todos = sorted()
    if (!todos.length) {
      list.replaceChildren(el('p', 'dw-muted', 'Nichts offen.'))
      return
    }
    list.replaceChildren(...todos.map((todo) => {
      const row = el('div', `dw-todo${todo.done ? ' done' : ''} prio-${todo.priority || 'low'}`)
      const text = el('span', 'dw-todo-text')
      if (todo.ai) {
        const mark = el('span', 'tasks-mark', '✦ ')
        mark.title = 'Von der KI vorgeschlagen'
        text.appendChild(mark)
      }
      text.appendChild(document.createTextNode(todo.text))
      row.append(check(todo), text)
      if (todo.ticket) row.appendChild(ticketLink(todo.ticket))
      const del = el('button', 'dw-btn dw-del')
      del.type = 'button'
      del.title = 'Löschen'
      del.setAttribute('aria-label', 'Löschen')
      del.appendChild(icon(CLOSE_ICON))
      del.addEventListener('click', () => {
        state.todos = state.todos.filter((t) => t.id !== todo.id)
        saveTodos()
      })
      row.appendChild(del)
      return row
    }))
  }
  const off = onData(render)
  render()
  return { show: render, destroy: off, input }
}

/* --------------------------------------------------------------- dialog */

let dialog = null

export function closeTasksDialog () {
  if (!dialog) return
  const { overlay, panel, onKey, onClick } = dialog
  dialog = null
  panel.destroy()
  document.removeEventListener('keydown', onKey, true)
  overlay.removeEventListener('click', onClick)
  overlay.hidden = true
  overlay.replaceChildren()
}

export function openTasksDialog () {
  if (dialog) return
  const overlay = $('dialog')
  const box = el('div', 'modal tasks-dialog')
  box.setAttribute('role', 'dialog')
  box.setAttribute('aria-label', 'Deine Aufgaben')
  const head = el('div', 'modal-head')
  const close = el('button', 'icon-btn')
  close.type = 'button'
  close.title = 'Schliessen'
  close.setAttribute('aria-label', 'Schliessen')
  close.appendChild(icon(CLOSE_ICON))
  close.addEventListener('click', closeTasksDialog)
  head.append(el('h2', null, 'Deine Aufgaben'), close)

  const body = el('div', 'tasks-body')
  const panel = tasksPanel(body)

  const auto = switchRow('tasks-auto', 'Jeden Tag automatisch erstellen', 'Beim ersten Abruf des Tages. Die lokale KI lädt dafür ihr Modell; ist Claude gewählt, gehen Tickets samt Kommentaren, Notizen und Termine an Anthropic.', !!state.config?.aiTasks?.auto)
  auto.classList.add('tasks-auto')
  auto.querySelector('input').addEventListener('change', (e) => saveConfig({ aiTasks: { ...state.config?.aiTasks, auto: e.target.checked } }))

  box.append(head, body, auto)
  overlay.replaceChildren(box)
  overlay.hidden = false
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      e.preventDefault()
      closeTasksDialog()
    }
  }
  const onClick = (e) => { if (e.target === overlay) closeTasksDialog() }
  document.addEventListener('keydown', onKey, true)
  overlay.addEventListener('click', onClick)
  dialog = { overlay, panel, onKey, onClick }
  panel.input.focus()
}

/* --------------------------------------------------------------- kachel */

const PREVIEW = { small: 1, wide: 3, large: 11 }

export function tasksTile (index, size = 'wide', { editing = false } = {}) {
  const node = el('div', `hub-tile size-${size} tasks-tile`)
  node.style.setProperty('--i', String(index))
  const open = state.todos.filter((t) => !t.done)

  const head = el('div', 'hub-tile-head')
  head.appendChild(icon(TASKS_ICON))
  const text = el('div', 'hub-tile-text')
  text.append(el('h3', null, 'Deine Aufgaben'), el('p', null, run.busy ? 'KI erstellt die Liste …' : open.length ? `${open.length} offen` : 'Nichts offen'))
  head.appendChild(text)
  node.appendChild(head)

  if (open.length) {
    const list = el('div', 'tasks-preview')
    for (const todo of open.slice(0, PREVIEW[size])) {
      const row = el('div', 'tasks-preview-row')
      row.append(check(todo), el('span', null, `${todo.ai ? '✦ ' : ''}${todo.text}`))
      if (todo.ticket) row.appendChild(ticketLink(todo.ticket, editing))
      list.appendChild(row)
    }
    node.appendChild(list)
  } else if (run.error) {
    node.appendChild(el('p', 'tasks-error', run.error))
  } else if (size !== 'small') {
    node.appendChild(aiButton('Mit KI erstellen'))
  }

  if (!editing) {
    node.classList.add('clickable')
    node.tabIndex = 0
    node.setAttribute('role', 'button')
    node.title = 'Öffnen und eigene Aufgaben hinzufügen'
    node.addEventListener('click', openTasksDialog)
    node.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target === node) {
        e.preventDefault()
        openTasksDialog()
      }
    })
  }
  return node
}
