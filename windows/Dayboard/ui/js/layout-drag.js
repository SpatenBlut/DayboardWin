// Panels am Kopf ziehen: Das gezogene Panel hängt am Mauszeiger; sobald es
// über die Mitte eines anderen fährt, tauschen sie den Platz – die anderen
// gleiten (FLIP) an ihre neue Stelle, der gestrichelte Rahmen zeigt, wo es
// landen wird.

import { layout, applyLayout, saveLayout, visiblePanels, panelEl, board, isStacked } from './layout.js'
import { $ } from './util.js'

let drag = null

function panelBox (panel) {
  return { left: panel.offsetLeft, top: panel.offsetTop, width: panel.offsetWidth, height: panel.offsetHeight }
}

function placeSlot (panel) {
  const slot = $('drop-slot')
  const box = panelBox(panel)
  slot.style.left = `${box.left}px`
  slot.style.top = `${box.top}px`
  slot.style.width = `${box.width}px`
  slot.style.height = `${box.height}px`
}

function followPointer () {
  if (!drag) return
  const { panel, grabX, grabY, pointerX, pointerY } = drag
  const b = board().getBoundingClientRect()
  const tx = pointerX - grabX - b.left + board().scrollLeft - panel.offsetLeft
  const ty = pointerY - grabY - b.top + board().scrollTop - panel.offsetTop
  panel.style.transform = `translate(${tx}px, ${ty}px) scale(1.015) rotate(${drag.tilt}deg)`
}

/** Andere Panels von ihrer alten an die neue Stelle gleiten lassen. */
function flip (panels, change) {
  const first = new Map(panels.map((p) => [p, p.getBoundingClientRect()]))
  change()
  for (const p of panels) {
    const before = first.get(p)
    const after = p.getBoundingClientRect()
    const dx = before.left - after.left
    const dy = before.top - after.top
    if (!dx && !dy) continue
    p.style.transition = 'none'
    p.style.transform = `translate(${dx}px, ${dy}px)`
    p.getBoundingClientRect() // Ausgangslage festschreiben
    p.style.transition = 'transform 0.38s var(--spring)'
    p.style.transform = ''
    p.addEventListener('transitionend', () => { p.style.transition = '' }, { once: true })
  }
}

function reorderDuringDrag () {
  const { panel, pointerX, pointerY } = drag
  const name = panel.dataset.panel
  const visible = visiblePanels()
  const others = visible.filter((p) => p !== name)
  const stacked = isStacked()
  const b = board().getBoundingClientRect()
  const pos = stacked ? pointerY - b.top + board().scrollTop : pointerX - b.left + board().scrollLeft

  // Neue Stelle = Anzahl anderer Panels, deren Mitte vor dem Mauszeiger liegt.
  let index = 0
  for (const other of others) {
    const box = panelBox(panelEl(other))
    const center = stacked ? box.top + box.height / 2 : box.left + box.width / 2
    if (pos > center) index++
  }

  const next = [...others]
  next.splice(index, 0, name)
  if (next.join() === visible.join()) return

  const otherEls = others.map(panelEl)
  flip(otherEls, () => {
    layout.order = [...next, ...layout.order.filter((p) => !next.includes(p))]
    applyLayout()
  })
  placeSlot(panel)
  followPointer()
}

function onPointerMove (e) {
  if (!drag) return
  drag.pointerX = e.clientX
  drag.pointerY = e.clientY

  if (!drag.active) {
    if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 5) return
    beginDrag()
  }
  // Leichte Neigung in Zugrichtung – das Panel wirkt angefasst.
  const vx = e.clientX - drag.lastX
  drag.tilt = Math.max(-1.2, Math.min(1.2, drag.tilt * 0.7 + vx * 0.06))
  drag.lastX = e.clientX
  followPointer()
  reorderDuringDrag()
}

function beginDrag () {
  const { panel } = drag
  drag.active = true
  drag.originalOrder = [...layout.order]
  const rect = panel.getBoundingClientRect()
  drag.grabX = drag.startX - rect.left
  drag.grabY = drag.startY - rect.top
  panel.style.transformOrigin = `${drag.grabX}px ${drag.grabY}px`
  panel.classList.add('dragging')
  document.body.classList.add('drag-active')
  placeSlot(panel)
  $('drop-slot').classList.add('visible')
}

function endDrag () {
  if (!drag) return
  const { panel, active, pointerId, head } = drag
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
  window.removeEventListener('keydown', onDragKey, true)
  try { head.releasePointerCapture(pointerId) } catch { /* schon frei */ }
  drag = null
  if (!active) return

  // Sanft in den Platz einrasten.
  panel.classList.remove('dragging')
  panel.classList.add('settling')
  panel.style.transform = ''
  document.body.classList.remove('drag-active')
  $('drop-slot').classList.remove('visible')
  const done = () => {
    panel.classList.remove('settling')
    panel.style.transformOrigin = ''
  }
  panel.addEventListener('transitionend', done, { once: true })
  setTimeout(done, 500)
  saveLayout()
}

const onPointerUp = () => endDrag()

/** Esc bricht ab: alles gleitet an den alten Platz zurück. */
function onDragKey (e) {
  if (e.key !== 'Escape' || !drag) return
  e.stopPropagation()
  if (drag.active && drag.originalOrder) {
    const name = drag.panel.dataset.panel
    const others = visiblePanels().filter((p) => p !== name).map(panelEl)
    flip(others, () => { layout.order = drag.originalOrder; applyLayout() })
  }
  endDrag()
}

/** pointerdown auf einem Panel-Kopf. */
export function startPanelDrag (e, panel) {
  if (e.button !== 0 || e.target.closest('button')) return
  if (layout.expanded || visiblePanels().length < 2) return // nichts zu verschieben
  const head = e.currentTarget
  head.setPointerCapture(e.pointerId)
  drag = {
    panel,
    head,
    pointerId: e.pointerId,
    startX: e.clientX,
    startY: e.clientY,
    pointerX: e.clientX,
    pointerY: e.clientY,
    lastX: e.clientX,
    tilt: 0,
    active: false
  }
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('keydown', onDragKey, true)
}

export function initPanelDrag () {
  window.addEventListener('resize', () => { if (drag?.active) placeSlot(drag.panel) })
}
