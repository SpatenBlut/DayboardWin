// Panels einzeln zoomen: Strg + Mausrad, Strg + / Strg - / Strg 0.

import { layout, updateLayout, clampZoom, PANEL_NAME } from './layout.js'
import { $ } from './util.js'

const ZOOM_STEP = 0.1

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

export function initZoom () {
  document.addEventListener('wheel', onWheel, { passive: false })
}
