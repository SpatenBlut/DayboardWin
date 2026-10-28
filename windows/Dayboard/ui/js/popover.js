// Ein schwebendes Menü zur Zeit: Statusmenü, Kontextmenü, Ansicht, Glocke.
// Öffnet mit kurzer Federanimation, schliesst bei Klick daneben oder Esc.

import { el } from './util.js'

let current = null

/**
 * @param {HTMLElement} content Inhalt des Menüs
 * @param {{ anchor?: Element, x?: number, y?: number, align?: 'left'|'right', className?: string, onClose?: () => void, dragHandle?: string }} options
 *   dragHandle: Selektor im Inhalt, an dem sich das Menü verschieben lässt (z. B. die Kopfzeile).
 */
export function openPopover (content, options = {}) {
  closePopover(true)

  const pop = el('div', `popover ${options.className || ''}`)
  pop.appendChild(content)
  // Für Screenreader: reine Menüs als „menu“, alles mit Eingabefeldern als Dialog.
  const isMenu = !pop.querySelector('input, textarea, select')
  pop.setAttribute('role', isMenu ? 'menu' : 'dialog')
  if (isMenu) for (const item of pop.querySelectorAll('.menu-item')) item.setAttribute('role', 'menuitem')
  pop.addEventListener('keydown', onPopKey)
  document.body.appendChild(pop)

  // Position: unter dem Anker (oder am Punkt), am Fensterrand eingeklappt.
  const margin = 8
  const width = pop.offsetWidth
  const height = pop.offsetHeight
  let left
  let top
  let originY = 'top'

  if (options.anchor) {
    const rect = options.anchor.getBoundingClientRect()
    left = options.align === 'right' ? rect.right - width : rect.left
    top = rect.bottom + 6
    if (top + height + margin > window.innerHeight) {
      top = rect.top - height - 6
      originY = 'bottom'
    }
  } else {
    left = options.x ?? 0
    top = options.y ?? 0
    if (top + height + margin > window.innerHeight) {
      top = top - height
      originY = 'bottom'
    }
  }

  left = Math.max(margin, Math.min(left, window.innerWidth - width - margin))
  top = Math.max(margin, Math.min(top, window.innerHeight - height - margin))
  pop.style.left = `${left}px`
  pop.style.top = `${top}px`
  pop.style.setProperty('--origin', `${options.align === 'right' ? 'right' : 'left'} ${originY}`)

  current = { pop, anchor: options.anchor || null, onClose: options.onClose, returnTo: document.activeElement }
  const handle = options.dragHandle ? pop.querySelector(options.dragHandle) : null
  if (handle) makeDraggable(pop, handle)
  options.anchor?.classList.add('active')

  // Erst nach dem auslösenden Klick zuhören – sonst schlösse er sofort wieder.
  setTimeout(() => document.addEventListener('mousedown', onOutside, true), 0)
  return pop
}

/** Menü an handle mit der Maus verschieben – innerhalb des Fensters. Knöpfe im Griff bleiben klickbar. */
function makeDraggable (pop, handle) {
  handle.classList.add('pop-handle')
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button, input, textarea, select')) return
    e.preventDefault()
    const start = { x: e.clientX, y: e.clientY, left: pop.offsetLeft, top: pop.offsetTop }
    try { handle.setPointerCapture(e.pointerId) } catch { /* ohne Capture zieht es nur langsamer nach */ }
    pop.classList.add('dragging')
    const move = (ev) => {
      const left = Math.max(0, Math.min(window.innerWidth - pop.offsetWidth, start.left + ev.clientX - start.x))
      const top = Math.max(0, Math.min(window.innerHeight - pop.offsetHeight, start.top + ev.clientY - start.y))
      pop.style.left = `${left}px`
      pop.style.top = `${top}px`
    }
    const up = () => {
      handle.removeEventListener('pointermove', move)
      pop.classList.remove('dragging')
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up, { once: true })
    handle.addEventListener('pointercancel', up, { once: true })
  })
}

const focusables = (pop) => [...pop.querySelectorAll('button:not(:disabled), input, textarea, select, [tabindex]:not([tabindex="-1"])')]
  .filter((node) => node.offsetParent !== null)

/** Tastatur im Menü: Tab bleibt drin, Pfeiltasten wandern durch die Einträge. */
function onPopKey (e) {
  const pop = e.currentTarget
  if (e.key === 'Tab') {
    const list = focusables(pop)
    if (!list.length) return
    const i = list.indexOf(document.activeElement)
    const next = e.shiftKey ? (i <= 0 ? list.length - 1 : i - 1) : (i === list.length - 1 ? 0 : i + 1)
    e.preventDefault()
    list[next].focus()
  } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.target.matches('input, textarea, select')) {
    const items = [...pop.querySelectorAll('.menu-item:not(:disabled)')]
    if (!items.length) return
    const i = items.indexOf(document.activeElement)
    const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i <= 0 ? items.length - 1 : i - 1)
    e.preventDefault()
    items[next].focus()
  }
}

function onOutside (e) {
  if (!current) return
  if (current.pop.contains(e.target)) return
  // Klick auf denselben Knopf schliesst nur (statt zu und wieder auf).
  if (current.anchor && current.anchor.contains(e.target)) {
    e.stopPropagation()
    e.preventDefault()
    current.anchor.addEventListener('click', swallowOnce, { capture: true, once: true })
  }
  closePopover()
}

function swallowOnce (e) {
  e.stopPropagation()
  e.preventDefault()
}

export function closePopover (immediate = false) {
  if (!current) return
  const { pop, anchor, onClose, returnTo } = current
  current = null
  document.removeEventListener('mousedown', onOutside, true)
  anchor?.classList.remove('active')
  onClose?.()
  // Stand der Fokus im Menü, geht er dorthin zurück, wo er vorher war (meist der Knopf).
  if (pop.contains(document.activeElement)) (anchor || returnTo)?.focus?.()

  if (immediate) {
    pop.remove()
    return
  }
  pop.classList.add('closing')
  pop.addEventListener('animationend', () => pop.remove(), { once: true })
  setTimeout(() => pop.remove(), 200)
}

export const isPopoverOpen = (className) => !!current && (!className || current.pop.classList.contains(className))

/** Menüeintrag mit optionalem Farbpunkt/Haken. */
export function menuItem (label, onClick, { mark = '', color = null, hint = '', disabled = false, close = true } = {}) {
  const item = el('button', 'menu-item')
  item.type = 'button'
  if (color !== null) {
    const dot = el('span', 'swatch')
    if (color) dot.style.setProperty('--st-color', color)
    item.appendChild(dot)
  } else {
    item.appendChild(el('span', 'mark', mark))
  }
  if (label instanceof Node) item.appendChild(label)
  else item.appendChild(el('span', null, label))
  if (hint) item.appendChild(el('span', 'hint', hint))
  item.disabled = disabled
  item.addEventListener('click', () => {
    if (close) closePopover()
    onClick()
  })
  return item
}

export const menuSep = () => el('div', 'menu-sep')
export const menuHead = (text) => el('div', 'menu-head', text)
