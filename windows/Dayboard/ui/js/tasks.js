// „Deine Aufgaben“: kurze Tagesliste, die die KI vorschlägt und du selbst ergänzt.
// Die Einträge sind normale Todos (todos.json), KI-Einträge tragen ai: true und
// optional ticket. Kachel im HUB, Fenster auf dem Desktop und Dialog zeigen also dieselbe
// Liste wie das Todo-Fenster. Die KI läuft auf Knopfdruck oder, wenn eingeschaltet, ab 07:00, 12:00 und 15:00, sobald der HUB läuft.
// Lernfragen (ask: true): Die KI fragt zu einem Ticket, was du dort gemacht hast. Deine Antwort
// kommt in die Notiz des Tickets im Vault (AI\tickets), damit sie ähnliche Tickets später so löst wie du.

import { api } from './api.js'
import { state, saveConfig, saveTodos, newTodo, normNote, dataChanged, onData } from './state.js'
import { $, el, icon, fmtTime, startOfDay, addDays } from './util.js'
import { switchRow } from './settings-parts.js'
import { t } from './i18n.js'

const TASKS_ICON = '<svg width="44" height="44" viewBox="0 0 256 256" aria-hidden="true"><defs><linearGradient id="ht-ts" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#9d8cff"/><stop offset="1" stop-color="#ff7ac6"/></linearGradient></defs><rect x="8" y="8" width="240" height="240" rx="60" fill="url(#ht-ts)"/><g fill="none" stroke="#fff" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"><path d="M60 84l14 14 24-28"/><path d="M60 158l14 14 24-28"/><path d="M128 88h68M128 162h68"/></g></svg>'
const CLOSE_ICON = '<svg width="11" height="11" viewBox="0 0 10 10" aria-hidden="true"><path d="M1 1l8 8M9 1l-8 8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>'

const run = { busy: false, error: '' }

// Automatische Läufe: ab diesen Uhrzeiten, höchstens je einmal. Bis zu 5 neue Lernfragen am Tag.
const SLOTS = [7, 12, 15]
const MAX_QUESTIONS_PER_DAY = 5

const dayKey = (date = new Date()) => `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
const sameDay = (iso) => dayKey(new Date(iso || 0)) === dayKey()

/** Der letzte Lauf-Zeitpunkt des Tages, der schon vorbei ist, oder null vor 07:00. */
function currentSlot (now = new Date()) {
  const hour = [...SLOTS].reverse().find((h) => now.getHours() >= h)
  return hour === undefined ? null : `${dayKey(now)}@${hour}`
}

const sorted = () => [...state.todos].sort((a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0))

function todayMeetings () {
  const today = startOfDay(new Date())
  const start = today.getTime()
  const end = addDays(today, 1).getTime()
  return state.events
    .filter((ev) => Date.parse(ev.start) < end && Date.parse(ev.end) > start)
    .map((ev) => ({ time: ev.allDay ? 'all day' : fmtTime(new Date(ev.start)), summary: ev.summary || '' }))
}

/**
 * Neue KI-Liste: ersetzt offene KI-Einträge. Eigene Einträge bleiben, und was du heute
 * schon abgehakt hast, kommt nicht wieder. Gesendet wird nur ans gewählte Ticket-Modell.
 */
async function generateTasks () {
  if (run.busy) return
  run.busy = true
  run.error = ''
  dataChanged()
  try {
    const issues = state.issues.map(({ key, summary, status, assignee, priority, created, due, lastComment }) => ({ key, summary, status, assignee, priority, created, due, lastComment }))
    // Offene Fragen stapeln sich: Die KI sieht sie und fragt nicht doppelt. Dazu höchstens 5 neue Fragen am Tag.
    const open = state.todos.filter((t) => t.ask && !t.done && t.ticket)
    const askedToday = state.todos.filter((t) => t.ask && sameDay(t.created)).length
    const askLimit = Math.max(0, MAX_QUESTIONS_PER_DAY - askedToday)
    const res = await api.ticketAiTasks({ issues, meetings: todayMeetings(), askLimit, openQuestions: open.map((t) => ({ ticket: t.ticket, text: t.text })) })
    if (!res.ok) throw new Error(res.error)
    const doneToday = new Set(state.todos.filter((t) => t.ai && t.done && sameDay(t.created)).map((t) => normNote(t.text)))
    // Offene Lernfragen bleiben stehen, bis du sie beantwortest oder löschst: Die KI stellt sie nicht nochmals.
    const kept = state.todos.filter((t) => !t.ai || (t.ask && !t.done) || (t.done && sameDay(t.created)))
    const taken = new Set(kept.filter((t) => !t.done).map((t) => normNote(t.text)))
    // Ein Ticket ist ein Auftrag: Hat es schon einen offenen Eintrag (eigener oder offene Frage), kommt kein zweiter dazu.
    const busyTickets = new Set(kept.filter((t) => !t.done && t.ticket).map((t) => t.ticket))
    const stamp = Date.now()
    const fresh = res.tasks
      .filter((t) => !doneToday.has(normNote(t.text)) && !taken.has(normNote(t.text)))
      .filter((t) => !t.ticket || (!busyTickets.has(t.ticket) && (busyTickets.add(t.ticket), true)))
      .map((t, i) => ({ id: `${stamp}-ai${i}`, text: t.text, done: false, priority: 'low', created: new Date().toISOString(), ai: true, ...(t.ticket ? { ticket: t.ticket } : {}), ...(t.ask ? { ask: true, ...(t.detail ? { detail: t.detail } : {}) } : {}) }))
    state.todos = [...fresh, ...kept]
    saveTodos()
  } catch (err) {
    run.error = err.message
    api.log(`aufgaben FEHLER: ${err.message}`)
  }
  run.busy = false
  saveConfig({ aiTasks: { ...state.config?.aiTasks, lastRun: dayKey(), lastSlot: currentSlot() } })
  dataChanged()
}

/** Falls eingeschaltet: beim ersten Abruf nach 07:00, 12:00 und 15:00 selbst erstellen (nur, wenn der HUB läuft). */
export function autoGenerateTasks () {
  const cfg = state.config?.aiTasks
  const slot = currentSlot()
  if (cfg?.auto && slot && cfg.lastSlot !== slot) generateTasks()
}

function setDone (todo, done) {
  todo.done = done
  saveTodos()
}

/** Abhaken eines Todos – auch im Todo-Fenster des Desktops. */
export function todoCheck (todo) {
  const btn = el('button', 'dw-check')
  btn.type = 'button'
  btn.setAttribute('role', 'checkbox')
  btn.setAttribute('aria-checked', String(!!todo.done))
  btn.title = todo.done ? t('Wieder öffnen') : t('Erledigt')
  btn.addEventListener('click', (e) => {
    e.stopPropagation()
    setDone(todo, !todo.done)
  })
  return btn
}

function aiButton (label) {
  const btn = el('button', 'btn btn-ghost tasks-ai', run.busy ? t('KI erstellt die Liste …') : label)
  btn.type = 'button'
  btn.disabled = run.busy
  btn.title = t('Die KI (Modell aus Einstellungen → KI) liest deine offenen Tickets samt Kommentaren, Notizen, Termine und Todos. Ist Claude gewählt, gehen sie an Anthropic. Ist ihr bei einem Ticket unklar, was du gemacht hast, fragt sie dich hier danach.')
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

async function openQuestion (todo) {
  closeTasksDialog()
  const { openQuestionChat } = await import('./ticket-ai.js')
  openQuestionChat(todo)
}

/** Eine offene Lernfrage: Ein Klick öffnet ihren eigenen Chat in der Ticket-KI. */
function questionOpensChat (node, todo, disabled = false) {
  node.classList.add('tasks-q')
  node.title = t('Im AI Chat beantworten')
  if (disabled) return
  node.addEventListener('click', (e) => {
    e.stopPropagation()
    openQuestion(todo)
  })
}

/** Ticketnummer einer Aufgabe; ein Klick öffnet das Ticket und nicht die Kachel darunter. */
function ticketLink (key, disabled = false) {
  const link = el('button', 'tasks-key', key)
  link.type = 'button'
  link.title = t('Ticket öffnen')
  link.disabled = disabled
  link.addEventListener('click', (e) => {
    e.stopPropagation()
    openTicketKey(key)
  })
  return link
}

// Angefangene Antworten auf Lernfragen: Die Liste wird bei jeder Änderung neu gezeichnet.
const drafts = new Map()

/** Zeichen vor einer Aufgabe: ✦ von der KI vorgeschlagen, ? die KI fragt dich etwas. */
function taskMark (todo) {
  const mark = el('span', 'tasks-mark', todo.ask ? '? ' : '✦ ')
  mark.title = todo.ask ? t('Die KI möchte von diesem Ticket lernen') : t('Von der KI vorgeschlagen')
  return mark
}

/** Feld unter einer Lernfrage. Enter speichert die Antwort beim Ticket im Vault und hakt die Frage ab. */
function answerForm (todo) {
  const form = el('form', 'tasks-answer')
  form.autocomplete = 'off'
  const input = el('input')
  input.placeholder = t('Deine Antwort …  Enter')
  input.setAttribute('aria-label', t('Antwort zu {key}', { key: todo.ticket }))
  input.dataset.ask = todo.id
  input.value = drafts.get(todo.id) || ''
  input.addEventListener('input', () => drafts.set(todo.id, input.value))
  form.appendChild(input)
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    const text = input.value.trim()
    if (!text || input.disabled) return
    input.disabled = true
    try {
      const res = await api.ticketAiExplain(todo.ticket, todo.text, text)
      if (res?.ok === false) throw new Error(res.error)
      drafts.delete(todo.id)
      todo.answer = text
      todo.done = true
      run.error = ''
      saveTodos()
    } catch (err) {
      run.error = err.message
      api.log(`aufgaben antwort FEHLER: ${err.message}`)
      dataChanged()
    }
  })
  return form
}

/** Die volle Liste mit Eingabefeld – im Dialog und im Fenster auf dem Desktop. */
export function tasksPanel (body) {
  body.classList.add('dw-todos', 'tasks-panel')
  const form = el('form', 'dw-todo-add')
  form.autocomplete = 'off'
  const input = el('input')
  input.placeholder = t('Eigene Aufgabe …  Enter')
  input.setAttribute('aria-label', t('Eigene Aufgabe'))
  form.appendChild(input)
  const bar = el('div', 'tasks-bar')
  const list = el('div', 'dw-list')
  body.append(form, bar, list)

  form.addEventListener('submit', (e) => {
    e.preventDefault()
    const text = input.value.trim()
    if (!text) return
    state.todos.unshift(newTodo(text))
    input.value = ''
    saveTodos()
  })

  const render = () => {
    bar.replaceChildren(aiButton(state.todos.some((todo) => todo.ai) ? t('Mit KI neu erstellen') : t('Mit KI erstellen')))
    if (run.error) bar.appendChild(el('span', 'tasks-error', run.error))
    const todos = sorted()
    if (!todos.length) {
      list.replaceChildren(el('p', 'dw-muted', t('Nichts offen.')))
      return
    }
    const typing = list.contains(document.activeElement) ? document.activeElement.dataset.ask : null
    list.replaceChildren(...todos.map((todo) => {
      const asks = todo.ask && !todo.done && !!todo.ticket
      const row = el('div', `dw-todo${todo.done ? ' done' : ''}${asks ? ' tasks-ask' : ''} prio-${todo.priority || 'low'}`)
      const text = el('span', 'dw-todo-text')
      if (todo.ai) text.appendChild(taskMark(todo))
      text.appendChild(document.createTextNode(todo.text))
      if (asks) questionOpensChat(text, todo)
      if (todo.ask && todo.answer) text.appendChild(el('span', 'tasks-answered', ` – ${todo.answer}`))
      row.append(todoCheck(todo), text)
      if (todo.ticket) row.appendChild(ticketLink(todo.ticket))
      const del = el('button', 'dw-btn dw-del')
      del.type = 'button'
      del.title = t('Löschen')
      del.setAttribute('aria-label', t('Löschen'))
      del.appendChild(icon(CLOSE_ICON))
      del.addEventListener('click', () => {
        state.todos = state.todos.filter((t) => t.id !== todo.id)
        saveTodos()
      })
      row.appendChild(del)
      if (asks) row.appendChild(answerForm(todo))
      return row
    }))
    if (typing) list.querySelector(`input[data-ask="${typing}"]`)?.focus()
  }
  const off = onData(render)
  render()
  return { show: render, destroy: off, input }
}

/* --------------------------------------------------------------- dialog */

let dialog = null

function closeTasksDialog () {
  if (!dialog) return
  const { overlay, panel, onKey, onClick } = dialog
  dialog = null
  panel.destroy()
  document.removeEventListener('keydown', onKey, true)
  overlay.removeEventListener('click', onClick)
  overlay.hidden = true
  overlay.replaceChildren()
}

function openTasksDialog () {
  if (dialog) return
  const overlay = $('dialog')
  const box = el('div', 'modal tasks-dialog')
  box.setAttribute('role', 'dialog')
  box.setAttribute('aria-label', t('Deine Aufgaben'))
  const head = el('div', 'modal-head')
  const close = el('button', 'icon-btn')
  close.type = 'button'
  close.title = t('Schliessen')
  close.setAttribute('aria-label', t('Schliessen'))
  close.appendChild(icon(CLOSE_ICON))
  close.addEventListener('click', closeTasksDialog)
  head.append(el('h2', null, t('Deine Aufgaben')), close)

  const body = el('div', 'tasks-body')
  const panel = tasksPanel(body)

  const auto = switchRow('tasks-auto', t('Automatisch erstellen (07:00, 12:00, 15:00)'), t('Ab diesen Uhrzeiten, solange der HUB läuft. Die KI darf dabei bis zu 5 Fragen am Tag stellen; ein Klick auf eine Frage öffnet sie im AI Chat. Die lokale KI lädt dafür ihr Modell; ist Claude gewählt, gehen Tickets samt Kommentaren, Notizen und Termine an Anthropic.'), !!state.config?.aiTasks?.auto)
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
  text.append(el('h3', null, t('Deine Aufgaben')), el('p', null, run.busy ? t('KI erstellt die Liste …') : open.length ? t('{n} offen', { n: open.length }) : t('Nichts offen')))
  head.appendChild(text)
  node.appendChild(head)

  if (open.length) {
    const list = el('div', 'tasks-preview')
    for (const todo of open.slice(0, PREVIEW[size])) {
      const row = el('div', 'tasks-preview-row')
      const label = el('span', null, `${todo.ask ? '? ' : todo.ai ? '✦ ' : ''}${todo.text}`)
      if (todo.ask && todo.ticket) questionOpensChat(label, todo, editing)
      row.append(todoCheck(todo), label)
      if (todo.ticket) row.appendChild(ticketLink(todo.ticket, editing))
      list.appendChild(row)
    }
    node.appendChild(list)
  } else if (run.error) {
    node.appendChild(el('p', 'tasks-error', run.error))
  } else if (size !== 'small') {
    node.appendChild(aiButton(t('Mit KI erstellen')))
  }

  if (!editing) {
    node.classList.add('clickable')
    node.tabIndex = 0
    node.setAttribute('role', 'button')
    node.title = t('Öffnen und eigene Aufgaben hinzufügen')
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
