// Ein schwebendes Menü zur Zeit: Statusmenü, Kontextmenü, Ansicht, Glocke.
// Öffnet mit kurzer Federanimation, schliesst bei Klick daneben oder Esc.

import { el } from './util.js'

let current = null

/**
 * @param {HTMLElement} content Inhalt des Menüs
 * @param {{ anchor?: Element, x?: number, y?: number, align?: 'left'|'right', className?: string, onClose?: () => void }} options
 */
export function openPopover (content, options = {}) {
  closePopover(true)

  const pop = el('div', `popover ${options.className || ''}`)
  pop.appendChild(content)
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

  current = { pop, anchor: options.anchor || null, onClose: options.onClose }
  options.anchor?.classList.add('active')

  // Erst nach dem auslösenden Klick zuhören – sonst schlösse er sofort wieder.
  setTimeout(() => document.addEventListener('mousedown', onOutside, true), 0)
  return pop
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
  const { pop, anchor, onClose } = current
  current = null
  document.removeEventListener('mousedown', onOutside, true)
  anchor?.classList.remove('active')
  onClose?.()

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
