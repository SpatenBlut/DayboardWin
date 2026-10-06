// Panels wie kleine Fenster: schliessen, wieder öffnen, aufteilen, ziehen,
// einzeln zoomen, per Doppelklick das ganze Fenster füllen. Gespeichert in
// layout.json – gleiches Format wie die bisherige Fassung und die macOS-App.

import { api } from './api.js'
import { reportSaveResult } from './state.js'
import { $, el } from './util.js'
import { openPopover, menuItem, menuSep, menuHead } from './popover.js'

const PANELS = ['meetings', 'tickets', 'todos']
const PANEL_NAME = { meetings: 'Meetings', tickets: 'Tickets', todos: 'Todos' }

// Aufteilung bei zwei sichtbaren Panels: [Spaltenanteile, Beschriftung].
const SPLITS_2 = {
  '50-50': [[1, 1], '50 / 50'],
  '33-66': [[1, 2], '33 / 66'],
  '66-33': [[2, 1], '66 / 33']
}

const ZOOM_MIN = 0.5
const ZOOM_MAX = 2
const ZOOM_STEP = 0.1

const defaultLayout = () => ({ order: [...PANELS], hidden: [], split2: '50-50', zoom: {}, expanded: '' })
const clampZoom = (z) => Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)) * 10) / 10

export let layout = defaultLayout()

/** Gespeichertes Layout prüfen; Unbekanntes oder Kaputtes fällt auf den Standard zurück. */
function normalizeLayout (raw) {
  const base = defaultLayout()
  if (!raw || typeof raw !== 'object') return base

  const order = [...new Set(Array.isArray(raw.order) ? raw.order.filter((p) => PANELS.includes(p)) : [])]
  for (const p of PANELS) if (!order.includes(p)) order.push(p)

  let hidden = [...new Set(Array.isArray(raw.hidden) ? raw.hidden.filter((p) => PANELS.includes(p)) : [])]
  if (hidden.length >= PANELS.length) hidden = [] // nie alles zu

  const zoom = {}
  for (const p of PANELS) {
    const z = Number(raw.zoom?.[p])
    if (Number.isFinite(z) && clampZoom(z) !== 1) zoom[p] = clampZoom(z)
  }

  return {
    ...raw, // unbekannte Felder behalten
    order,
    hidden,
    split2: SPLITS_2[raw.split2] ? raw.split2 : base.split2,
    zoom,
    expanded: PANELS.includes(raw.expanded) && !hidden.includes(raw.expanded) ? raw.expanded : ''
  }
}

export const visiblePanels = () => layout.order.filter((p) => !layout.hidden.includes(p))
const panelEl = (name) => document.querySelector(`.panel[data-panel="${name}"]`)
const board = () => $('board')
const isStacked = () => getComputedStyle(board()).gridAutoFlow.startsWith('row')

let saveTimer = null

function saveLayout () {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(async () => {
    try {
      reportSaveResult(await api.setLayout(layout), 'Layout')
    } catch {
      reportSaveResult({ ok: false }, 'Layout')
    }
  }, 300)
}

function columns (visible) {
  if (layout.expanded || visible.length === 1) return '1fr'
  if (visible.length === 2) return SPLITS_2[layout.split2][0].map((n) => `minmax(0, ${n}fr)`).join(' ')
  return 'repeat(3, minmax(0, 1fr))'
}

/** Reihenfolge, Sichtbarkeit, Spalten und Zoom aus `layout` aufs Board übertragen. */
export function applyLayout () {
  const visible = visiblePanels()
  const slot = $('drop-slot')

  for (const name of layout.order) {
    const panel = panelEl(name)
    board().insertBefore(panel, slot) // umhängen = neue Reihenfolge
    panel.hidden = layout.hidden.includes(name)
    panel.classList.toggle('expanded', layout.expanded === name)
    panel.querySelector('.panel-close').disabled = visible.length <= 1

    // Gezoomt wird der Inhalt, die Kopfzeile bleibt gleich gross.
    const zoom = layout.zoom[name] || 1
    panel.querySelector('.panel-content').style.zoom = zoom === 1 ? '' : String(zoom)
  }

  board().classList.toggle('has-expanded', !!layout.expanded)
  board().style.gridTemplateColumns = columns(visible)
}

const SPRING = 'cubic-bezier(0.22, 1.2, 0.36, 1)'
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Layout-Wechsel animieren: Panels gleiten von ihrer alten an die neue
 * Stelle (FLIP), neu sichtbare blenden federnd ein. Ein Panel, das gleich
 * verschwindet (`leaving`), blendet vorher aus. Nur verschieben, nicht
 * strecken – so bleibt der Text während der Animation scharf.
 */
function animateChange (run, leaving = null) {
  if (reducedMotion()) return run()

  const go = () => {
    const panels = [...document.querySelectorAll('#board .panel')]
    const first = new Map(panels.filter((p) => !p.hidden && p.offsetParent).map((p) => [p, p.getBoundingClientRect()]))
    run()
    for (const p of panels) {
      if (p.hidden || !p.offsetParent) continue
      const before = first.get(p)
      if (!before) {
        p.animate([{ opacity: 0, transform: 'translateY(10px) scale(0.97)' }, { opacity: 1, transform: 'none' }],
          { duration: 380, easing: SPRING })
        continue
      }
      const after = p.getBoundingClientRect()
      const dx = before.left - after.left
      const dy = before.top - after.top
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue
      p.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 420, easing: SPRING })
    }
  }

  if (!leaving) return go()
  const fade = leaving.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.95)' }],
    { duration: 170, easing: 'ease-in', fill: 'forwards' })
  fade.finished.then(() => { go(); fade.cancel() }).catch(go)
}

/** Ändern, animiert anwenden, speichern. */
function updateLayout (change, animate = true, leaving = null) {
  // Erst nach der Änderung speichern – beim Schliessen läuft sie erst nach dem Ausblenden.
  const run = () => { change(); applyLayout(); saveLayout() }
  if (animate) animateChange(run, leaving)
  else run()
}

const EXPAND_MS = 420
const EXPAND_EASE = 'cubic-bezier(0.2, 0.85, 0.25, 1)'
let expanding = false

const boxOf = (p) => ({ left: p.offsetLeft, top: p.offsetTop, width: p.offsetWidth, height: p.offsetHeight })
const px = (b) => ({ left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` })

/** Panels für die Dauer der Animation an feste Stellen heften. */
function pin (panel, box, z = 1) {
  Object.assign(panel.style, { position: 'absolute', margin: '0', zIndex: String(z), ...px(box) })
}

function unpin (panels) {
  for (const p of panels) {
    for (const prop of ['position', 'margin', 'zIndex', 'left', 'top', 'width', 'height', 'opacity']) p.style[prop] = ''
  }
}

/**
 * Doppelklick auf einen Panel-Kopf: das Panel wächst fliessend von seinem
 * Platz auf das ganze Fenster (und zurück), die anderen blenden dabei aus
 * bzw. ein. Grösse statt Skalierung animiert – der Text bleibt scharf und
 * bricht laufend sauber um.
 */
export function toggleExpanded (name) {
  if (expanding) return
  const panel = panelEl(name)
  const collapsing = layout.expanded === name
  const change = () => { layout.expanded = collapsing ? '' : name }

  if (reducedMotion() || isStacked()) return updateLayout(change, false)

  expanding = true
  const others = visiblePanels().filter((p) => p !== name).map(panelEl)
  const all = [panel, ...others]
  const finish = (animations) => Promise.all(animations.map((a) => a.finished)).catch(() => {}).then(() => {
    unpin(all)
    for (const a of animations) a.cancel()
    expanding = false
  })

  if (!collapsing) {
    // Ausgangslage merken, dann Zielgrösse (ganzes Board) bestimmen.
    const from = new Map(all.map((p) => [p, boxOf(p)]))
    change()
    applyLayout()
    const to = boxOf(panel)
    // Für die Animation den alten Zustand wiederherstellen: alle sichtbar, festgeheftet.
    board().classList.remove('has-expanded')
    for (const p of others) pin(p, from.get(p))
    pin(panel, from.get(panel), 5)

    const animations = [
      panel.animate([px(from.get(panel)), px(to)], { duration: EXPAND_MS, easing: EXPAND_EASE, fill: 'forwards' }),
      ...others.map((p) => p.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.97)' }],
        { duration: EXPAND_MS * 0.6, easing: 'ease-out', fill: 'forwards' }))
    ]
    finish(animations).then(() => { applyLayout(); saveLayout() })
    return
  }

  // Zurück: Zielplätze in der Aufteilung bestimmen, vom Vollbild dorthin schrumpfen.
  const from = boxOf(panel)
  change()
  applyLayout()
  const to = new Map(all.map((p) => [p, boxOf(p)]))
  for (const p of others) pin(p, to.get(p))
  pin(panel, from, 5)

  const animations = [
    panel.animate([px(from), px(to.get(panel))], { duration: EXPAND_MS, easing: EXPAND_EASE, fill: 'forwards' }),
    ...others.map((p) => p.animate([{ opacity: 0, transform: 'scale(0.97)' }, { opacity: 1, transform: 'none' }],
      { duration: EXPAND_MS, delay: EXPAND_MS * 0.25, easing: 'ease-out', fill: 'backwards' }))
  ]
  finish(animations).then(saveLayout)
}

function closePanel (name) {
  if (visiblePanels().length <= 1) return // das letzte Panel bleibt offen
  updateLayout(() => {
    if (!layout.hidden.includes(name)) layout.hidden.push(name)
    if (layout.expanded === name) layout.expanded = ''
  }, true, panelEl(name))
}

function togglePanel (name) {
  if (!layout.hidden.includes(name)) return closePanel(name)
  updateLayout(() => {
    layout.hidden = layout.hidden.filter((p) => p !== name)
    layout.expanded = '' // ein neu geöffnetes Panel soll man auch sehen
  })
}

/* --------------------------------------------------------------- zoom */

let zoomToastTimer = null

function showZoomToast (name, zoom) {
  const toast = $('zoom-toast')
  toast.textContent = `${PANEL_NAME[name]}   ${Math.round(zoom * 100)} %`
  toast.classList.add('show')
  clearTimeout(zoomToastTimer)
  zoomToastTimer = setTimeout(() => toast.classList.remove('show'), 1200)
}

function setPanelZoom (name, zoom) {
  const next = clampZoom(zoom)
  updateLayout(() => {
    if (next === 1) delete layout.zoom[name]
    else layout.zoom[name] = next
  }, false)
  showZoomToast(name, next)
}

const zoomStep = (name, direction) => setPanelZoom(name, (layout.zoom[name] || 1) + direction * ZOOM_STEP)
const hoveredPanel = () => document.querySelector('.panel:hover')?.dataset.panel || null

// Ein Touchpad liefert pro Geste Dutzende Rad-Ereignisse.
let lastZoomWheel = 0

function onWheel (e) {
  if (!e.ctrlKey) return
  e.preventDefault() // nie die ganze Seite zoomen
  const name = e.target.closest?.('.panel')?.dataset.panel
  if (!name || !e.deltaY) return
  const now = Date.now()
  if (now - lastZoomWheel < 80) return
  lastZoomWheel = now
  zoomStep(name, e.deltaY < 0 ? 1 : -1)
}

/** Strg + / Strg - / Strg 0 für das Panel unter der Maus. true = verarbeitet. */
export function handleZoomKey (e) {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return false
  const direction = { '+': 1, '=': 1, '-': -1, 0: 0 }[e.key]
  const name = hoveredPanel()
  if (direction === undefined || !name) return false
  e.preventDefault()
  if (direction === 0) setPanelZoom(name, 1)
  else zoomStep(name, direction)
  return true
}

/* ------------------------------------------------------------ ziehen */

// Das gezogene Panel hängt am Mauszeiger; sobald es über die Mitte eines
// anderen fährt, tauschen sie den Platz – die anderen gleiten (FLIP) an ihre
// neue Stelle, der gestrichelte Rahmen zeigt, wo es landen wird.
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

function onHeadPointerDown (e, panel) {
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

/* ---------------------------------------------------------- ansicht */

function splitPreview (parts, label) {
  const wrap = el('span')
  wrap.style.display = 'inline-flex'
  wrap.style.alignItems = 'center'
  wrap.style.gap = '9px'
  const bars = el('span', 'split-preview')
  for (const n of parts) {
    const bar = el('i')
    bar.style.flex = String(n)
    bars.appendChild(bar)
  }
  wrap.append(bars, el('span', null, label))
  return wrap
}

function openViewMenu (anchor) {
  const menu = el('div')
  const visible = visiblePanels()

  menu.appendChild(menuHead('Panels'))
  for (const name of layout.order) {
    const shown = visible.includes(name)
    menu.appendChild(menuItem(PANEL_NAME[name], () => togglePanel(name), {
      mark: shown ? '✓' : '',
      disabled: shown && visible.length <= 1
    }))
  }

  menu.appendChild(menuHead('Aufteilung'))
  if (visible.length === 2) {
    for (const [key, [parts, label]] of Object.entries(SPLITS_2)) {
      menu.appendChild(menuItem(splitPreview(parts, label),
        () => updateLayout(() => { layout.split2 = key; layout.expanded = '' }),
        { mark: layout.split2 === key ? '●' : '' }))
    }
  } else {
    const three = visible.length === 3
    menu.appendChild(menuItem(splitPreview(three ? [1, 1, 1] : [1], three ? '3 × 33 %' : 'Volle Breite'), () => {}, { mark: '●' }))
    menu.appendChild(el('div', 'menu-note', three
      ? 'Für 50 / 50 oder 33 / 66 ein Panel schliessen.'
      : 'Weitere Panels oben einblenden.'))
  }

  menu.appendChild(menuSep())
  menu.appendChild(menuItem('Zoom zurücksetzen', () => updateLayout(() => { layout.zoom = {} }, false), {
    disabled: !Object.keys(layout.zoom).length, hint: 'Strg 0'
  }))
  menu.appendChild(menuItem('Layout zurücksetzen', () => updateLayout(() => { layout = defaultLayout() })))

  openPopover(menu, { anchor, align: 'right', className: 'view-pop' })
}

/* ------------------------------------------------------------- start */

export async function initLayout () {
  try {
    layout = normalizeLayout(await api.getLayout())
  } catch {
    layout = defaultLayout()
  }
  applyLayout()

  for (const panel of document.querySelectorAll('.panel')) {
    const name = panel.dataset.panel
    const head = panel.querySelector('.panel-head')
    const close = panel.querySelector('.panel-close')
    close.appendChild(document.createRange().createContextualFragment(
      '<svg width="9" height="9" viewBox="0 0 9 9" aria-hidden="true"><path d="M1.2 1.2l6.6 6.6M7.8 1.2L1.2 7.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" fill="none"/></svg>'))

    head.addEventListener('pointerdown', (e) => onHeadPointerDown(e, panel))
    head.addEventListener('dblclick', (e) => {
      if (!e.target.closest('button')) toggleExpanded(name)
    })
    close.addEventListener('click', (e) => {
      e.stopPropagation()
      closePanel(name)
    })
  }

  document.addEventListener('wheel', onWheel, { passive: false })
  $('view').addEventListener('click', (e) => openViewMenu(e.currentTarget))
  window.addEventListener('resize', () => { if (drag?.active) placeSlot(drag.panel) })
}
