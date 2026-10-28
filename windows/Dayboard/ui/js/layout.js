// Panels wie kleine Fenster: schliessen, wieder öffnen, aufteilen, ziehen,
// einzeln zoomen, per Doppelklick das ganze Fenster füllen. Gespeichert in
// layout.json – gleiches Format wie die bisherige Fassung und die macOS-App.
// Hier: Zustand, Anwenden, Speichern und das Ansicht-Menü. Ziehen, Zoom und
// Vergrössern liegen in layout-drag.js, layout-zoom.js und layout-expand.js.

import { api } from './api.js'
import { reportSaveResult } from './state.js'
import { $, el } from './util.js'
import { openPopover, menuItem, menuSep, menuHead } from './popover.js'
import { toggleExpanded } from './layout-expand.js'
import { startPanelDrag, initPanelDrag } from './layout-drag.js'
import { initZoom } from './layout-zoom.js'

const PANELS = ['meetings', 'tickets', 'todos']
export const PANEL_NAME = { meetings: 'Meetings', tickets: 'Tickets', todos: 'Todos' }

// Aufteilung bei zwei sichtbaren Panels: [Spaltenanteile, Beschriftung].
const SPLITS_2 = {
  '50-50': [[1, 1], '50 / 50'],
  '33-66': [[1, 2], '33 / 66'],
  '66-33': [[2, 1], '66 / 33']
}

const ZOOM_MIN = 0.5
const ZOOM_MAX = 2

const defaultLayout = () => ({ order: [...PANELS], hidden: [], split2: '50-50', zoom: {}, expanded: '' })
export const clampZoom = (z) => Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)) * 10) / 10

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
export const panelEl = (name) => document.querySelector(`.panel[data-panel="${name}"]`)
export const board = () => $('board')
export const isStacked = () => getComputedStyle(board()).gridAutoFlow.startsWith('row')

let saveTimer = null

async function persistLayout () {
  clearTimeout(saveTimer)
  saveTimer = null
  try {
    reportSaveResult(await api.setLayout(layout), 'Layout')
  } catch {
    reportSaveResult({ ok: false }, 'Layout')
  }
}

/** Steht noch ein gebündeltes Sichern aus, jetzt sofort schicken (beim Schliessen). */
export function flushLayout () {
  if (saveTimer) persistLayout()
}

export function saveLayout () {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(persistLayout, 300)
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
export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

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
export function updateLayout (change, animate = true, leaving = null) {
  // Erst nach der Änderung speichern – beim Schliessen läuft sie erst nach dem Ausblenden.
  const run = () => { change(); applyLayout(); saveLayout() }
  if (animate) animateChange(run, leaving)
  else run()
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

    head.addEventListener('pointerdown', (e) => startPanelDrag(e, panel))
    head.addEventListener('dblclick', (e) => {
      if (!e.target.closest('button')) toggleExpanded(name)
    })
    close.addEventListener('click', (e) => {
      e.stopPropagation()
      closePanel(name)
    })
  }

  initZoom()
  $('view').addEventListener('click', (e) => openViewMenu(e.currentTarget))
  initPanelDrag()
}
