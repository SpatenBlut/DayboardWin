// Todos: Farbbalken = Dringlichkeit (Klick schaltet weiter), Haken,
// Bearbeiten per Klick auf den Text.

import { state, saveTodos } from './state.js'
import { $, el, icon, ICONS, stagger } from './util.js'
import { renderState } from './panels.js'

const PRIOS = ['low', 'mid', 'high']
const PRIO_LABEL = { low: 'Nicht dringend', mid: 'Dringend', high: 'Sehr dringend' }

export function renderTodos ({ animate = false, fresh = null } = {}) {
  const box = $('todos')
  const todos = state.todos
  $('count-todos').textContent = todos.filter((t) => !t.done).length || ''
  $('clear-done').hidden = !todos.some((t) => t.done)

  if (!todos.length) {
    renderState(box, 'empty', 'Nichts offen. Oben eintippen und Enter drücken.')
    return
  }

  // Erledigtes nach unten, sonst nach Dringlichkeit; innerhalb einer Stufe
  // bleibt die Eingabereihenfolge (stabile Sortierung).
  const rank = (t) => PRIOS.indexOf(t.priority || 'low')
  const sorted = [...todos].sort((a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0) || rank(b) - rank(a))

  const before = new Map([...box.querySelectorAll('.todo')].map((n) => [n.dataset.id, n.getBoundingClientRect()]))
  box.replaceChildren(...sorted.map((todo, i) => row(todo, i, animate || todo.id === fresh)))

  // Umsortieren (z. B. erledigt) gleitet statt zu springen.
  for (const node of box.querySelectorAll('.todo')) {
    const old = before.get(node.dataset.id)
    if (!old) continue
    const dy = old.top - node.getBoundingClientRect().top
    if (Math.abs(dy) < 1) continue
    node.style.transition = 'none'
    node.style.transform = `translateY(${dy}px)`
    node.getBoundingClientRect()
    node.style.transition = 'transform 0.38s var(--spring)'
    node.style.transform = ''
  }
}

function row (todo, index, animate) {
  const prio = PRIOS.includes(todo.priority) ? todo.priority : 'low'
  const node = el('div', `todo${todo.done ? ' done' : ''}`)
  node.dataset.id = todo.id
  if (animate) stagger(node, index)

  const bar = el('button', 'todo-prio')
  bar.type = 'button'
  bar.appendChild(el('span', `p-${prio}`))
  bar.title = `${PRIO_LABEL[prio]} – klicken zum Ändern`
  bar.addEventListener('click', () => {
    todo.priority = PRIOS[(PRIOS.indexOf(prio) + 1) % PRIOS.length]
    saveTodos()
    renderTodos()
  })

  const check = el('button', 'check')
  check.type = 'button'
  const ring = el('span')
  ring.appendChild(icon(ICONS.check))
  check.appendChild(ring)
  check.setAttribute('role', 'checkbox')
  check.setAttribute('aria-checked', String(!!todo.done))
  check.title = todo.done ? 'Als offen markieren' : 'Als erledigt markieren'
  check.addEventListener('click', () => {
    todo.done = !todo.done
    saveTodos()
    node.classList.toggle('done', todo.done) // Haken sofort, Umsortieren kurz danach
    setTimeout(renderTodos, 260)
  })

  const text = el('div', 'todo-text', todo.text)
  text.title = 'Klicken zum Bearbeiten'
  text.addEventListener('click', () => startEdit(text, todo))

  const del = el('button', 'todo-del')
  del.type = 'button'
  del.appendChild(icon(ICONS.x))
  del.title = 'Löschen'
  del.addEventListener('click', () => {
    node.style.transition = 'opacity 0.2s, transform 0.25s var(--ease)'
    node.style.opacity = '0'
    node.style.transform = 'translateX(12px)'
    state.todos = state.todos.filter((t) => t.id !== todo.id)
    saveTodos()
    setTimeout(renderTodos, 200)
  })

  node.append(bar, check, text, del)
  return node
}

function startEdit (node, todo) {
  const input = el('input', 'todo-edit')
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
    if (e.key === 'Escape') { e.stopPropagation(); finished = true; renderTodos() }
  })

  node.replaceWith(input)
  input.focus()
  input.select()
}

export function initTodos () {
  $('todo-form').addEventListener('submit', (e) => {
    e.preventDefault()
    const input = $('todo-input')
    const text = input.value.trim()
    if (!text) return
    const todo = {
      id: `${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      text,
      done: false,
      priority: 'low', // Stufe wird nachträglich über den Farbbalken geändert
      created: new Date().toISOString()
    }
    state.todos.unshift(todo)
    input.value = ''
    saveTodos()
    renderTodos({ fresh: todo.id })
  })

  $('clear-done').addEventListener('click', () => {
    state.todos = state.todos.filter((t) => !t.done)
    saveTodos()
    renderTodos()
  })
}
