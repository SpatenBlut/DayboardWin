// Fokus-Modus: Der HUB wird zum ganzen Bildschirm – wie ein eigener Desktop.
// Der Host (Bridge „window.focusMode“) legt das Fenster randlos über den Monitor,
// auch über die Windows-Taskleiste, und fängt Alt+Tab ab, solange der HUB vorne
// ist: Statt zwischen Windows-Programmen wechselt Alt+Tab dann zwischen den
// Desktop-Fenstern (Ereignisse focus.switch / focus.commit / focus.cancel).
// Ausserhalb des HUB bleibt Alt+Tab, wie es ist.
//
// Ohne Host (oder mit einem älteren Host) bleibt es ein reiner Ansichtsmodus;
// Strg+Tab wechselt dann genauso. Ein und aus: Taskleiste, Startmenü, Rechtsklick
// auf den Desktop oder Strg+Umschalt+F. Esc beendet den Modus bewusst nicht – zu
// leicht versehentlich gedrückt. Der Modus wird nicht gespeichert: Start immer normal.

import { api, on } from './api.js'
import { el } from './util.js'
import { t } from './i18n.js'
import * as hub from './hub.js'
import { mruWindows, windowsList, activeWindow, activateWindow, appIconOf, windowTitle } from './desktop.js'

let active = false
let hostQueue = Promise.resolve()
const listeners = new Set()

/** Umschalter (Alt+Tab / Strg+Tab): Liste wird beim Öffnen festgehalten. */
const sw = { open: false, shown: false, via: '', list: [], index: 0, node: null, timer: 0 }

export const isFocus = () => active

/** Taskleiste & Co.: erfahren, wenn der Modus an- oder ausgeht. */
export function onFocusChange (fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function notify () {
  for (const fn of listeners) {
    try {
      fn(active)
    } catch (err) {
      api.log(`fokus-modus zuhörer FEHLER: ${err.message}`).catch(() => {})
    }
  }
}

/** Dem Host Bescheid geben – nacheinander, damit schnelles Ein/Aus in der richtigen Reihenfolge ankommt. */
function tellHost (on) {
  if (typeof api.setFocusMode !== 'function') return
  hostQueue = hostQueue
    .then(() => api.setFocusMode(on))
    .catch((err) => {
      // Ohne Host oder mit altem Host: nur der Ansichtsmodus.
      api.log(`fokus-modus ${on ? 'an' : 'aus'}: ${err.message}`).catch(() => {})
    })
}

/** In den Desktop-Reiter wechseln (hub.js hat dafür keinen eigenen Export – dann über den Reiter-Knopf). */
function showDesktopTab () {
  try {
    if (hub.currentView() !== 'hub') hub.showView('hub')
    if (hub.currentTab() === 'desktop') return
    if (typeof hub.showTab === 'function') hub.showTab('desktop')
    else document.querySelector('.hub-tabs button[data-tab="desktop"]')?.click()
  } catch (err) {
    api.log(`fokus-modus desktop zeigen FEHLER: ${err.message}`).catch(() => {})
  }
}

/**
 * Nicht auf dem Desktop (Einstellungen, ein Werkzeug in der Vollansicht): Die
 * Titelleiste kommt zurück, damit man wieder hinfindet – der Bildschirm bleibt ganz.
 */
function syncAway () {
  const root = document.documentElement
  const away = active && (hub.currentView() !== 'hub' || hub.currentTab() !== 'desktop')
  if (away) root.dataset.focusAway = '1'
  else delete root.dataset.focusAway
}

export function enterFocus () {
  if (active) return
  active = true
  document.documentElement.dataset.focus = '1'
  showDesktopTab()
  syncAway()
  tellHost(true)
  notify()
}

/** fromHost: Der Host hat den Modus selbst beendet (z. B. minimiert) – dann nichts zurückschicken. */
export function exitFocus (fromHost = false) {
  if (!active) return
  active = false
  closeSwitcher()
  delete document.documentElement.dataset.focus
  syncAway()
  if (!fromHost) tellHost(false)
  notify()
}

export const toggleFocus = () => (active ? exitFocus() : enterFocus())

/* ---------------------------------------------------------- umschalter */

/** Einen Schritt weiter (dir 1) oder zurück (-1); beim ersten Druck öffnet die Übersicht. */
function step (dir, via) {
  if (!active) return
  const d = dir < 0 ? -1 : 1
  if (!sw.open) {
    sw.open = true
    sw.via = via
    sw.list = mruWindows()
    const n = sw.list.length
    // Wie bei Windows: zuerst das zuletzt benutzte andere Fenster.
    sw.index = n > 1 ? (d > 0 ? 1 : n - 1) : 0
    // Kurz Alt+Tab gedrückt: gleich wechseln, ohne dass die Übersicht aufblitzt.
    clearTimeout(sw.timer)
    sw.timer = setTimeout(renderSwitcher, 130)
    return
  }
  const n = sw.list.length
  if (n) sw.index = (sw.index + d + n) % n
  if (sw.shown) markSelection()
  else renderSwitcher()
}

function commit () {
  if (!sw.open) return
  const win = sw.list[sw.index]
  closeSwitcher()
  if (!win || !windowsList().includes(win)) return
  // In den Einstellungen oder einem Werkzeug: zuerst zurück auf den Desktop, sonst sähe man den Wechsel nicht.
  if (document.documentElement.dataset.focusAway) showDesktopTab()
  activateWindow(win)
}

function cancel () {
  closeSwitcher()
}

function closeSwitcher () {
  clearTimeout(sw.timer)
  sw.open = false
  sw.shown = false
  sw.via = ''
  sw.list = []
  sw.index = 0
  const node = sw.node
  sw.node = null
  if (!node) return
  node.classList.add('closing')
  setTimeout(() => node.remove(), 140)
}

/** Kleine Skizze: wo das Fenster auf dem Desktop liegt. */
function thumb (win) {
  const box = el('span', 'fx-thumb')
  const rect = el('span', `fx-rect${win.min ? ' min' : ''}`)
  const r = win.max ? { x: 0, y: 0, w: 1, h: 1 } : win
  const clip = (v) => Math.min(Math.max(v, 0), 1)
  const x = clip(r.x)
  const y = clip(r.y)
  Object.assign(rect.style, {
    left: `${x * 100}%`,
    top: `${y * 100}%`,
    width: `${Math.max(0.12, clip(r.x + r.w) - x) * 100}%`,
    height: `${Math.max(0.12, clip(r.y + r.h) - y) * 100}%`
  })
  rect.appendChild(appIconOf(win.kind, 'fx-icon'))
  box.appendChild(rect)
  return box
}

function renderSwitcher () {
  clearTimeout(sw.timer)
  if (!sw.open) return
  sw.shown = true
  const overlay = sw.node || el('div', 'fx-switch')
  const panel = el('div', 'fx-panel')
  panel.setAttribute('role', 'listbox')
  panel.setAttribute('aria-label', t('Fenster wechseln'))
  if (!sw.list.length) {
    panel.appendChild(el('p', 'fx-empty', t('Keine offenen Fenster – öffne welche über die Taskleiste.')))
  } else {
    const current = activeWindow()
    const cards = el('div', 'fx-cards')
    sw.list.forEach((win, i) => {
      const card = el('button', 'fx-card')
      card.type = 'button'
      card.setAttribute('role', 'option')
      const sub = win.min ? t('Minimiert') : win === current ? t('Aktiv') : ''
      card.append(thumb(win), el('span', 'fx-title', windowTitle(win)), el('span', 'fx-sub', sub))
      // Kein Fokuswechsel beim Klicken – die Tastatur gehört weiter dem Umschalter.
      card.addEventListener('pointerdown', (e) => e.preventDefault())
      card.addEventListener('click', () => {
        sw.index = i
        commit()
      })
      cards.appendChild(card)
    })
    panel.appendChild(cards)
  }
  const keys = sw.via === 'ctrl' ? t('Strg') : 'Alt'
  panel.appendChild(el('div', 'fx-hint', t('{keys} halten · Tab wechselt · loslassen öffnet · Esc bricht ab', { keys })))
  overlay.replaceChildren(panel)
  if (!sw.node) {
    overlay.addEventListener('pointerdown', (e) => { if (e.target === overlay) cancel() })
    document.body.appendChild(overlay)
    sw.node = overlay
  }
  markSelection()
}

function markSelection () {
  if (!sw.node) return
  const cards = [...sw.node.querySelectorAll('.fx-card')]
  cards.forEach((card, i) => {
    const on = i === sw.index
    card.classList.toggle('sel', on)
    card.setAttribute('aria-selected', String(on))
  })
  cards[sw.index]?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

/* ------------------------------------------------------------ tastatur */

function onKeyDown (e) {
  const ctrl = e.ctrlKey || e.metaKey
  // Strg+Umschalt+F: ein und aus – überall im HUB.
  if (ctrl && e.shiftKey && !e.altKey && (e.code === 'KeyF' || e.key?.toLowerCase() === 'f')) {
    e.preventDefault()
    e.stopPropagation()
    toggleFocus()
    return
  }
  if (!active) return
  // Strg+Tab / Strg+Umschalt+Tab: Fensterwechsel ohne Host (und als Ergänzung zu Alt+Tab).
  if (ctrl && !e.altKey && e.key === 'Tab') {
    e.preventDefault()
    e.stopPropagation()
    step(e.shiftKey ? -1 : 1, sw.open ? sw.via : 'ctrl')
    return
  }
  if (!sw.open) return
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopImmediatePropagation()
    cancel()
  } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault()
    e.stopPropagation()
    step(e.key === 'ArrowRight' ? 1 : -1, sw.via)
  } else if (e.key === 'Enter') {
    e.preventDefault()
    e.stopPropagation()
    commit()
  }
}

function onKeyUp (e) {
  // Strg losgelassen: gewähltes Fenster öffnen (wie Alt bei Alt+Tab).
  if (sw.open && sw.via === 'ctrl' && (e.key === 'Control' || e.key === 'Meta')) commit()
}

/** Strg wurde losgelassen, ohne dass ein keyup ankam (z. B. kurz ein anderes Fenster vorne): beim nächsten Bewegen übernehmen. */
function onPointerMove (e) {
  if (sw.open && sw.shown && sw.via === 'ctrl' && !e.ctrlKey && !e.metaKey) commit()
}

/* --------------------------------------------------------------- start */

export function initFocus () {
  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('keyup', onKeyUp, true)
  window.addEventListener('pointermove', onPointerMove, true)
  // HUB verliert den Fokus mitten im Strg+Tab: abbrechen statt raten.
  window.addEventListener('blur', () => { if (sw.open && sw.via === 'ctrl') cancel() })

  // Alt+Tab vom Host (nur solange der Fokus-Modus an ist und der HUB vorne liegt).
  on('focus.switch', (data) => step(Number(data?.dir) < 0 ? -1 : 1, sw.open ? sw.via : 'alt'))
  on('focus.commit', () => commit())
  on('focus.cancel', () => cancel())
  on('focus.exited', () => exitFocus(true))

  // Start immer normal: Wurde nur die Oberfläche neu geladen, während der Host noch im
  // Fokus-Modus war (Vollbild + Alt+Tab-Haken), den Host zurücksetzen.
  if (typeof api.isFocusMode === 'function') {
    api.isFocusMode()
      .then((hostOn) => { if (hostOn === true && !active) tellHost(false) })
      .catch(() => {})
  }

  // Werkzeug oder Einstellungen geöffnet: Titelleiste wieder zeigen, zurück auf dem Desktop ausblenden.
  hub.onTab(() => syncAway())
  hub.onView(() => syncAway())
}
