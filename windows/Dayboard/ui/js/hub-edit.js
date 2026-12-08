// Bearbeitungsmodus des HUB wie beim Mac: Kacheln wackeln, lassen sich ziehen,
// entfernen, hinzufügen und in der Grösse ändern. Hier liegen die Knöpfe auf den
// Kacheln und das Ziehen; ein- und ausschalten tut hub.js.

import { el, icon } from './util.js'
import { t } from './i18n.js'
import { openPopover, closePopover, isPopoverOpen, menuItem, menuHead } from './popover.js'
import { SIZES, fieldOn, setField, changeTile } from './hub-layout.js'

const CLOSE_ICON = '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 2l6 6M8 2l-6 6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>'
const TUNE_ICON = '<svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2.5 4.5h6M12 4.5h1.5M2.5 11.5H4M7.5 11.5h6"/><circle cx="10.2" cy="4.5" r="1.7"/><circle cx="5.8" cy="11.5" r="1.7"/></svg>'

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
let lastPress = 0

/** Gerade einen Knopf gedrückt? Dann ist ein zweiter schneller Klick kein Doppelklick auf die freie Fläche. */
export const pressedJustNow = () => performance.now() - lastPress < 500

/**
 * Wirkt schon beim Drücken: Die Kacheln wackeln, und zwischen Drücken und Loslassen kann
 * die Kachel neu gezeichnet werden – ein normaler Klick ginge dann verloren. Tastatur bleibt.
 */
export function onPress (btn, fn) {
  btn.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    lastPress = performance.now()
    fn()
  })
  btn.addEventListener('click', (e) => { if (e.detail === 0) fn() })
}

/** Änderung ausführen; die Kacheln gleiten an ihren neuen Platz, enter springt neu hinein. */
function glide (grid, change, enter) {
  const before = new Map([...grid.querySelectorAll('.hub-tile')].map((t) => [t.dataset.tile, t.getBoundingClientRect()]))
  change()
  if (calm()) return
  for (const t of grid.querySelectorAll('.hub-tile')) {
    if (t.dataset.tile === enter) {
      t.animate([{ opacity: 0, scale: 0.7 }, { opacity: 1, scale: 1 }], { duration: 300, easing: 'cubic-bezier(.2,1.2,.4,1)' })
      continue
    }
    const old = before.get(t.dataset.tile)
    if (!old) continue
    const now = t.getBoundingClientRect()
    const dx = old.left - now.left
    const dy = old.top - now.top
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) t.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }], { duration: 300, easing: 'cubic-bezier(.2,.8,.2,1)' })
  }
}

/** Kachel schrumpft und verblasst, danach rücken die anderen nach. */
function removeTile (tile, id, redraw) {
  if (tile.classList.contains('leaving')) return
  tile.classList.add('leaving')
  const grid = tile.parentElement
  const gone = () => glide(grid, () => {
    changeTile(id, { hidden: true })
    redraw()
  })
  if (calm()) return gone()
  tile.animate(
    [{ opacity: 1, scale: 1, filter: 'blur(0)' }, { opacity: 0, scale: 0.6, filter: 'blur(8px)' }],
    { duration: 220, easing: 'cubic-bezier(.4,0,.8,.3)', fill: 'forwards' }
  ).finished.catch(() => {}).then(gone)
}

/** Entfernte Kachel zurückholen. */
export function addTile (grid, id, redraw) {
  glide(grid, () => {
    changeTile(id, { hidden: false })
    redraw()
  }, id)
}

/** Vorschau aller entfernten Kacheln, scrollt bei vielen. Die Wahl schliesst nur die Vorschau, das Bearbeiten läuft weiter. */
export function openTilePicker (anchor, items, onPick) {
  if (isPopoverOpen('tile-picker')) return closePopover()
  const box = el('div')
  box.appendChild(menuHead(t('Werkzeug hinzufügen')))
  const list = el('div', 'tile-picker-list')
  for (const { id, title, preview } of items) {
    const pick = el('div', 'tile-pick')
    pick.tabIndex = 0
    pick.setAttribute('role', 'button')
    pick.setAttribute('aria-label', t('{title} hinzufügen', { title }))
    preview.inert = true
    pick.appendChild(preview)
    const choose = () => {
      closePopover()
      onPick(id)
    }
    pick.addEventListener('click', choose)
    pick.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      e.preventDefault()
      choose()
    })
    list.appendChild(pick)
  }
  box.appendChild(list)
  openPopover(box, { anchor, className: 'tile-picker' })
}

function fieldsMenu (anchor, id, title, fields, redraw) {
  const box = el('div')
  box.appendChild(menuHead(t('{title}: was steht', { title })))
  for (const [key, label, fallback = true] of fields) {
    const item = menuItem(label, () => {
      const on = !fieldOn(id, key, fallback)
      item.querySelector('.mark').textContent = on ? '✓' : ''
      setField(id, key, on)
      redraw()
    }, { mark: fieldOn(id, key, fallback) ? '✓' : '', close: false })
    box.appendChild(item)
  }
  openPopover(box, { anchor, align: 'right' })
}

/** Knöpfe auf einer Kachel. entry: Eintrag der Anordnung, def: { title, fields }. */
export function editControls (entry, def, redraw) {
  const box = el('div', 'tile-edit')
  const hide = el('button', 'tile-hide')
  hide.type = 'button'
  hide.title = t('Entfernen')
  hide.setAttribute('aria-label', t('{title} entfernen', { title: def.title }))
  hide.appendChild(icon(CLOSE_ICON))
  onPress(hide, () => removeTile(box.parentElement, entry.id, redraw))
  box.appendChild(hide)

  if (def.fields?.length) {
    const tune = el('button', 'tile-tune')
    tune.type = 'button'
    tune.title = t('Anpassen, was auf der Kachel steht')
    tune.setAttribute('aria-label', t('{title} anpassen', { title: def.title }))
    tune.appendChild(icon(TUNE_ICON))
    tune.addEventListener('click', () => fieldsMenu(tune, entry.id, def.title, def.fields, redraw))
    box.appendChild(tune)
  }

  const sizes = el('div', 'tile-sizes')
  sizes.setAttribute('role', 'group')
  sizes.setAttribute('aria-label', t('Grösse'))
  for (const [size, label] of SIZES) {
    const btn = el('button', size === entry.size ? 'active' : null, label)
    btn.type = 'button'
    onPress(btn, () => {
      changeTile(entry.id, { size })
      redraw()
    })
    sizes.appendChild(btn)
  }
  box.appendChild(sizes)
  return box
}

/* ---------------------------------------------------------------- ziehen */

let drag = null

export const isDraggingTile = () => !!drag

const others = (grid) => [...grid.querySelectorAll('.hub-tile')].filter((t) => t !== drag.tile)

/** Kachel im Raster verschieben; die anderen gleiten an ihren neuen Platz. */
function moveTo (grid, target) {
  const tiles = others(grid)
  const before = new Map(tiles.map((t) => [t, t.getBoundingClientRect()]))
  const all = [...grid.querySelectorAll('.hub-tile')]
  const after = all.indexOf(drag.tile) < all.indexOf(target)
  grid.insertBefore(drag.tile, after ? target.nextSibling : target)
  place()
  for (const t of tiles) {
    const old = before.get(t)
    const now = t.getBoundingClientRect()
    const dx = old.left - now.left
    const dy = old.top - now.top
    if (dx || dy) t.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }], { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' })
  }
}

/** Gezogene Kachel unter dem Zeiger halten, egal wo sie im Raster gerade steht. */
function place () {
  const { tile, x, y, grabX, grabY } = drag
  tile.style.translate = 'none'
  const home = tile.getBoundingClientRect()
  tile.style.translate = `${x - grabX - home.left}px ${y - grabY - home.top}px`
}

/**
 * Am Raster anmelden. onDrop(ids) bekommt die neue Reihenfolge; Klicks auf die
 * Knöpfe einer Kachel lösen kein Ziehen aus.
 */
export function startTileDrag (e, grid, onDrop) {
  if (e.button !== 0 || e.target.closest('.tile-edit')) return
  const tile = e.target.closest('.hub-tile')
  if (!tile || tile.classList.contains('more')) return
  e.preventDefault()
  const rect = tile.getBoundingClientRect()
  const start = { x: e.clientX, y: e.clientY }
  let active = false
  let last = null
  let cooldown = 0

  const move = (ev) => {
    if (!active) {
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 6) return
      active = true
      drag = { tile, x: ev.clientX, y: ev.clientY, grabX: start.x - rect.left, grabY: start.y - rect.top }
      tile.classList.add('dragging')
      grid.classList.add('has-drag')
    }
    drag.x = ev.clientX
    drag.y = ev.clientY
    place()
    if (performance.now() < cooldown) return
    const over = others(grid).filter((t) => !t.classList.contains('more')).find((t) => {
      const r = t.getBoundingClientRect()
      return ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom
    })
    // Erst wieder tauschen, wenn der Zeiger die letzte Kachel verlassen hat – sonst springen ungleich grosse hin und her.
    if (over !== last) last = null
    if (over && !last) {
      last = over
      cooldown = performance.now() + 180
      moveTo(grid, over)
    }
  }
  const up = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', up)
    if (!active) return
    const ids = [...grid.querySelectorAll('.hub-tile')].map((t) => t.dataset.tile)
    const from = tile.style.translate
    drag = null
    tile.classList.remove('dragging')
    grid.classList.remove('has-drag')
    tile.style.translate = ''
    tile.animate([{ translate: from }, { translate: '0 0' }], { duration: 240, easing: 'cubic-bezier(.2,.8,.2,1)' })
    onDrop(ids)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', up)
}
