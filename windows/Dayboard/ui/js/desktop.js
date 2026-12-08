// Desktop: Reiter im HUB mit Fenstern wie bei Windows 11 – Kalender, Tickets,
// Todos, Termine und die Werkzeuge (AI Chat, Tickets). Unten liegt die
// Taskleiste (desktop-taskbar.js), dazu kommt der Fokus-Modus (desktop-focus.js):
// Der HUB füllt den ganzen Bildschirm und Alt+Tab wechselt zwischen den Fenstern.
//
// Zwei Arten der Anordnung (layout in desktop.json):
// - 'free': Fenster ziehen, an allen Kanten und Ecken in der Grösse ändern, an
//   Rändern und Ecken einrasten (Hälften, Viertel; oben = maximieren) oder über das
//   Raster-Menü im Fensterkopf in Hälften, Drittel und Viertel legen.
// - 'auto': Alle sichtbaren Fenster liegen lückenlos gekachelt nebeneinander, in
//   der Reihenfolge des Öffnens. Ein Fenster auf ein anderes ziehen tauscht die
//   beiden; die Trennlinien zwischen den Kacheln lassen sich ziehen – die Anteile
//   merkt sich der Desktop je Aufteilung (splits).
//
// Lage und Grösse stehen als Anteile (0–1) der Fensterfläche in desktop.json,
// damit die Anordnung bei jeder Fenstergrösse passt. Die Fensterfläche endet über
// der Taskleiste – kein Fenster verschwindet darunter.

import { api } from './api.js'
import { t } from './i18n.js'
import { $, el, icon, ICONS } from './util.js'
import { openPopover, closePopover, menuItem, menuHead } from './popover.js'
import { onTab, currentTab } from './hub.js'
import { WIDGETS } from './desktop-widgets.js'
import { initTaskbar } from './desktop-taskbar.js'
import { initFocus, toggleFocus, isFocus, onFocusChange } from './desktop-focus.js'

const GAP = 8 // Abstand eingerasteter und gekachelter Fenster zueinander und zum Rand (px)
const MIN_W = 280 // kleinstes freies Fenster (px)
const MIN_H = 170
const HEAD_H = 34 // Höhe des Fensterkopfs – er bleibt immer in der Fläche
const GRAB = 96 // so viel vom Kopf bleibt seitlich mindestens in der Fläche (px)
const EDGE = 14 // so nah am Rand rastet ein Fenster beim Loslassen ein (px)
const CORNER = 90 // so nah an einer Ecke wird daraus ein Viertel (px)
const COL_MIN = 360 // schmaler wird eine automatische Spalte nicht (px)
const TILE_MIN_W = 220 // kleinste Kachel beim Ziehen der Trennlinien (px)
const TILE_MIN_H = 120
const SPLIT = 12 // Breite einer ziehbaren Trennlinie (px)
const ANIM_MS = 300 // Dauer der Lage-Animation (desktop.css: .dw.animating)
const EPS = 0.001
const TILE = 'tile' // snap-Wert gekachelter Fenster

/** Einrast-Stellen als Anteile der Fläche; group: Zeile im Raster-Menü. */
const SNAPS = [
  { id: 'left', label: t('Linke Hälfte'), group: t('Hälften'), r: [0, 0, 1 / 2, 1] },
  { id: 'right', label: t('Rechte Hälfte'), group: t('Hälften'), r: [1 / 2, 0, 1 / 2, 1] },
  { id: 'top', label: t('Obere Hälfte'), group: t('Hälften'), r: [0, 0, 1, 1 / 2] },
  { id: 'bottom', label: t('Untere Hälfte'), group: t('Hälften'), r: [0, 1 / 2, 1, 1 / 2] },
  { id: 'third-1', label: t('Linkes Drittel'), group: t('Drittel'), r: [0, 0, 1 / 3, 1] },
  { id: 'third-2', label: t('Mittleres Drittel'), group: t('Drittel'), r: [1 / 3, 0, 1 / 3, 1] },
  { id: 'third-3', label: t('Rechtes Drittel'), group: t('Drittel'), r: [2 / 3, 0, 1 / 3, 1] },
  { id: 'two-left', label: t('Links zwei Drittel'), group: t('Drittel'), r: [0, 0, 2 / 3, 1] },
  { id: 'two-right', label: t('Rechts zwei Drittel'), group: t('Drittel'), r: [1 / 3, 0, 2 / 3, 1] },
  { id: 'q-tl', label: t('Oben links'), group: t('Viertel'), r: [0, 0, 1 / 2, 1 / 2] },
  { id: 'q-tr', label: t('Oben rechts'), group: t('Viertel'), r: [1 / 2, 0, 1 / 2, 1 / 2] },
  { id: 'q-bl', label: t('Unten links'), group: t('Viertel'), r: [0, 1 / 2, 1 / 2, 1 / 2] },
  { id: 'q-br', label: t('Unten rechts'), group: t('Viertel'), r: [1 / 2, 1 / 2, 1 / 2, 1 / 2] },
  { id: 'full', label: t('Ganze Fläche'), group: t('Viertel'), r: [0, 0, 1, 1] }
]

const GRID_ICON = '<svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.8" y="1.8" width="5.4" height="12.4" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="8.8" y="1.8" width="5.4" height="5.4" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="8.8" y="8.8" width="5.4" height="5.4" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>'
const MIN_ICON = '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M1 5h8" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/></svg>'
const CLOSE_ICON = '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M1.3 1.3l7.4 7.4M8.7 1.3L1.3 8.7" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/></svg>'

const desktop = {
  // { id, kind, x, y, w, h, snap, min, max, order, prev, extra }
  // Reihenfolge = Stapel (letztes oben) = zuletzt benutzt (für Alt+Tab).
  // order = Reihenfolge des Öffnens (Kacheln), prev = freie Lage vor dem Einrasten.
  windows: [],
  layout: 'free',
  splits: {}, // Aufteilung ('1-2', '2-2' …) → { cols: [Anteile], rows: [[Anteile je Spalte]] }
  extra: {}, // unbekannte Felder aus desktop.json – bleiben beim Sichern erhalten
  activeId: null,
  loaded: false
}

const mounted = new Map() // id → { id, node, head, titleText, maxBtn, widget, title, maxState, animTimer, fly }
let areaNode = null
let plan = null // Kachelraster im automatischen Modus: { counts, key, wins }
let dragging = false // ein Fenster wird gezogen (Trennlinien ausgeblendet)
let activeSplit = null // gerade gezogene Trennlinie
let loading = false
let peeked = [] // von „Desktop anzeigen“ minimierte Fenster
const pendingOpen = [] // vor dem Laden gewünschte Fenster

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi))
const round4 = (v) => Math.round(v * 10000) / 10000
const sum = (list) => list.reduce((a, b) => a + b, 0)

function logError (where, err) {
  api.log(`desktop ${where} FEHLER: ${err?.message || err}`).catch(() => {})
}

/** Fremden Code (Fensterinhalte, Zuhörer) laufen lassen, ohne dass ein Fehler den Desktop mitreisst. */
function safe (where, fn) {
  try {
    return fn()
  } catch (err) {
    logError(where, err)
    return undefined
  }
}

/* ------------------------------------------------------- änderungen */

const changeListeners = new Set()
let changeQueued = false

/** Taskleiste und Fokus-Modus erfahren hier von jeder Änderung (öffnen, Fokus, minimieren …). */
export function onDesktopChange (fn) {
  changeListeners.add(fn)
  return () => changeListeners.delete(fn)
}

function changed () {
  if (changeQueued) return
  changeQueued = true
  queueMicrotask(() => {
    changeQueued = false
    for (const fn of changeListeners) safe('zuhörer', fn)
  })
}

/* ------------------------------------------------------------ sichern */

let saveTimer = null

function save () {
  if (!desktop.loaded) return
  clearTimeout(saveTimer)
  saveTimer = setTimeout(persist, 400)
}

function persist () {
  clearTimeout(saveTimer)
  saveTimer = null
  // Nie vor dem Laden sichern – sonst wäre die gespeicherte Anordnung weg.
  if (!desktop.loaded) return
  const data = {
    ...desktop.extra,
    layout: desktop.layout,
    splits: desktop.splits,
    windows: desktop.windows.map((win) => ({
      ...win.extra,
      id: win.id,
      kind: win.kind,
      x: round4(win.x),
      y: round4(win.y),
      w: round4(win.w),
      h: round4(win.h),
      snap: win.snap || null,
      min: !!win.min,
      max: !!win.max,
      order: win.order,
      prev: win.prev ? { x: round4(win.prev.x), y: round4(win.prev.y), w: round4(win.prev.w), h: round4(win.prev.h) } : null
    }))
  }
  api.setDesktop(data).catch((err) => logError('speichern', err))
}

/** Beim Schliessen der App: gebündeltes Sichern sofort schicken. */
export function flushDesktop () {
  if (saveTimer) persist()
}

/* ------------------------------------------------------------ fläche */

const size = () => ({ W: areaNode?.clientWidth || 0, H: areaNode?.clientHeight || 0 })

/**
 * Anteile → Pixel. Maximiert: die ganze Fläche. Eingerastet und gekachelt: GAP
 * zueinander und zum Rand. Frei: nie grösser als die Fläche, Kopf immer greifbar.
 */
function rectOf (win, dims = size()) {
  const { W, H } = dims
  if (win.max) return { left: 0, top: 0, width: W, height: H }
  const left = win.x * W
  const top = win.y * H
  const width = win.w * W
  const height = win.h * H
  if (win.snap) {
    const l = win.x < EPS ? GAP : GAP / 2
    const t = win.y < EPS ? GAP : GAP / 2
    const r = win.x + win.w > 1 - EPS ? GAP : GAP / 2
    const b = win.y + win.h > 1 - EPS ? GAP : GAP / 2
    return { left: left + l, top: top + t, width: Math.max(60, width - l - r), height: Math.max(HEAD_H, height - t - b) }
  }
  const w = clamp(width, Math.min(MIN_W, W), W)
  const h = clamp(height, Math.min(MIN_H, H), H)
  return { left: clamp(left, GRAB - w, W - GRAB), top: clamp(top, 0, H - HEAD_H), width: w, height: h }
}

function place (win, animate = false) {
  const m = mounted.get(win.id)
  const dims = size()
  if (!m || !dims.W || !dims.H) return
  const r = rectOf(win, dims)
  if (animate) animateNode(m)
  const s = m.node.style
  s.left = `${r.left}px`
  s.top = `${r.top}px`
  s.width = `${r.width}px`
  s.height = `${r.height}px`
  m.node.classList.toggle('snapped', !!win.snap && !win.max)
  m.node.classList.toggle('max', !!win.max)
  syncMaxButton(win, m)
  queueResize(win.id)
}

/** Lage weich ändern; danach erfährt der Inhalt die endgültige Grösse. */
function animateNode (m) {
  m.node.classList.add('animating')
  clearTimeout(m.animTimer)
  m.animTimer = setTimeout(() => {
    m.node.classList.remove('animating')
    queueResize(m.id)
  }, ANIM_MS + 30)
}

const resizeQueue = new Set()
let resizeFrame = 0

/** Fensterinhalt über die neue Grösse informieren – höchstens einmal pro Bild. */
function queueResize (id) {
  resizeQueue.add(id)
  if (!resizeFrame) resizeFrame = requestAnimationFrame(flushResize)
}

function flushResize () {
  resizeFrame = 0
  const ids = [...resizeQueue]
  resizeQueue.clear()
  for (const id of ids) {
    const m = mounted.get(id)
    if (m?.widget?.resize) safe(`resize ${id}`, () => m.widget.resize())
  }
}

function syncMaxButton (win, m) {
  const max = !!win.max
  if (m.maxState === max) return
  m.maxState = max
  m.maxBtn.replaceChildren(icon(max ? ICONS.restore : ICONS.maximize))
  const label = max ? t('Verkleinern') : t('Maximieren')
  m.maxBtn.title = label
  m.maxBtn.setAttribute('aria-label', label)
}

/** Stapelreihenfolge und aktives Fenster auf die Knoten übertragen. */
function restack () {
  desktop.windows.forEach((win, i) => {
    const m = mounted.get(win.id)
    if (!m) return
    m.node.style.zIndex = String(10 + i)
    m.node.classList.toggle('active', win.id === desktop.activeId && !win.min)
  })
}

function pickActive () {
  const top = [...desktop.windows].reverse().find((w) => !w.min)
  desktop.activeId = top ? top.id : null
}

function deactivate () {
  if (!desktop.activeId) return
  desktop.activeId = null
  restack()
  changed()
}

const nextOrder = () => desktop.windows.reduce((n, w) => Math.max(n, w.order), -1) + 1
const tiledWindows = () => desktop.windows.filter((w) => !w.min).sort((a, b) => a.order - b.order)

/* ----------------------------------------------- für Taskleiste & Fokus */

/** Alle Fenster in Stapelreihenfolge (unterstes zuerst). */
export const windowsList = () => [...desktop.windows]

/** Zuletzt benutzt zuerst – für Alt+Tab. */
export const mruWindows = () => [...desktop.windows].reverse()

export const windowByKind = (kind) => desktop.windows.find((w) => w.kind === kind) || null

/** Das aktive Fenster (vorne, nicht minimiert) oder null. */
export const activeWindow = () => desktop.windows.find((w) => w.id === desktop.activeId && !w.min) || null

export const layoutMode = () => desktop.layout

/** Titel eines Fensters – der Inhalt kann ihn über ctx.setTitle() ändern. */
export function windowTitle (win) {
  return mounted.get(win.id)?.title || WIDGETS[win.kind]?.title || win.kind
}

function setWindowTitle (win, text, quiet = false) {
  const m = mounted.get(win.id)
  if (!m) return
  const title = String(text || '').trim() || WIDGETS[win.kind]?.title || win.kind
  if (m.title === title) return
  m.title = title
  m.titleText.textContent = title
  m.node.setAttribute('aria-label', title)
  if (!quiet) changed()
}

/**
 * App-Symbol einer Fensterart: einfarbig, das Linien-Symbol aus WIDGETS[kind].icon
 * in currentColor – so folgt es dem Theme (Taskleiste, Startmenü, Alt+Tab, Menüs).
 */
export function appIconOf (kind, className = '') {
  const def = WIDGETS[kind]
  const wrap = el('span', `dw-appicon${className ? ` ${className}` : ''}`)
  const node = typeof def?.icon === 'string' ? safe(`symbol ${kind}`, () => icon(def.icon)) : null
  if (node) wrap.appendChild(node)
  return wrap
}

/* --------------------------------------------------------- fenster */

/** Öffnet ein Fenster – gibt es die Art schon, kommt sie nach vorne (auch aus der Taskleiste). */
export function openWindow (kind) {
  if (!WIDGETS[kind] || !areaNode) return null
  // Noch nicht geladen: nach dem Laden öffnen – sonst überschriebe das Laden das neue Fenster.
  if (!desktop.loaded) {
    if (!pendingOpen.includes(kind)) pendingOpen.push(kind)
    load()
    return null
  }
  const existing = windowByKind(kind)
  if (existing) {
    const wasMin = existing.min
    activateWindow(existing)
    if (!wasMin) pulse(existing)
    return existing
  }
  // Frei: leicht versetzt in die Mitte. Automatisch: die Kachel ergibt sich aus der Reihenfolge.
  const offset = (desktop.windows.filter((w) => !w.min).length % 6) * 0.03
  const win = {
    id: `${kind}-${Date.now().toString(36)}`,
    kind,
    x: 0.16 + offset,
    y: 0.07 + offset,
    w: 0.5,
    h: 0.7,
    snap: null,
    min: false,
    max: false,
    order: nextOrder(),
    prev: null,
    extra: {}
  }
  desktop.windows.push(win)
  desktop.activeId = win.id
  if (desktop.layout === 'auto') relayout(true) // setzt die Kachel, bevor das Fenster erscheint
  mount(win)
  restack()
  renderEmpty()
  changed()
  save()
  return win
}

function pulse (win) {
  const node = mounted.get(win.id)?.node
  if (typeof node?.animate !== 'function') return
  node.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.012)' }, { transform: 'scale(1)' }], { duration: 240, easing: 'ease-out' })
}

/** Nach vorne holen (minimierte Fenster erscheinen wieder) und aktiv setzen. */
export function activateWindow (win) {
  if (!desktop.windows.includes(win)) return
  const wasMin = win.min
  if (wasMin) unminimize(win)
  const i = desktop.windows.indexOf(win)
  const moved = i !== desktop.windows.length - 1
  if (moved) {
    desktop.windows.splice(i, 1)
    desktop.windows.push(win)
  }
  if (!moved && !wasMin && desktop.activeId === win.id) return
  desktop.activeId = win.id
  restack()
  changed()
  if (moved || wasMin) save()
}

export function closeWindow (win, { quiet = false } = {}) {
  if (!desktop.windows.includes(win)) return
  const m = mounted.get(win.id)
  desktop.windows = desktop.windows.filter((w) => w !== win)
  peeked = peeked.filter((id) => id !== win.id)
  mounted.delete(win.id)
  if (m) {
    clearTimeout(m.animTimer)
    m.fly?.cancel()
    safe(`schliessen ${win.kind}`, () => m.widget?.destroy?.())
    m.node.classList.add('closing')
    m.node.addEventListener('animationend', () => m.node.remove(), { once: true })
    setTimeout(() => m.node.remove(), 320)
  }
  if (desktop.activeId === win.id) pickActive()
  if (quiet) return
  restack()
  if (desktop.layout === 'auto') relayout(true)
  renderEmpty()
  changed()
  save()
}

export function closeAll () {
  if (!desktop.windows.length) return
  for (const win of [...desktop.windows]) closeWindow(win, { quiet: true })
  desktop.activeId = null
  plan = null
  renderSplitters()
  renderEmpty()
  changed()
  save()
}

/** Fliegt zur Taskleiste (oder von dort zurück) – wie bei Windows. */
function fly (m, kind, toTaskbar, done = () => {}) {
  if (m.fly) {
    const old = m.fly
    m.fly = null
    old.cancel()
  }
  let called = false
  const finish = () => {
    if (called) return
    called = true
    done()
  }
  const btn = areaNode?.parentElement?.querySelector(`.tb-app[data-kind="${CSS.escape(kind)}"]`)
  const from = m.node.getBoundingClientRect()
  const to = btn?.getBoundingClientRect()
  if (!to?.width || !from.width || typeof m.node.animate !== 'function') {
    finish()
    return
  }
  const dx = to.left + to.width / 2 - (from.left + from.width / 2)
  const dy = to.top + to.height / 2 - (from.top + from.height / 2)
  const scale = clamp(to.width / from.width, 0.05, 0.3)
  const frames = [{ transform: 'none', opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(${scale})`, opacity: 0 }]
  const duration = toTaskbar ? 220 : 260
  const anim = m.node.animate(toTaskbar ? frames : frames.reverse(), {
    duration,
    easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
    fill: toTaskbar ? 'forwards' : 'none'
  })
  m.fly = anim
  // Läuft die Animation nicht (Fenster im Hintergrund gedrosselt), trotzdem rechtzeitig fertig werden.
  setTimeout(finish, duration + 160)
  anim.onfinish = () => {
    finish()
    if (m.fly === anim) m.fly = null
    // Endzustand loslassen – das Fenster ist jetzt ausgeblendet.
    if (toTaskbar) anim.cancel()
  }
  anim.oncancel = finish
}

export function minimizeWindow (win) {
  if (!desktop.windows.includes(win) || win.min) return
  win.min = true
  // Im Stapel unter das nächste sichtbare Fenster – so stimmt „zuletzt benutzt“ für Alt+Tab.
  desktop.windows.splice(desktop.windows.indexOf(win), 1)
  const next = [...desktop.windows].reverse().find((w) => !w.min)
  desktop.windows.splice(next ? desktop.windows.indexOf(next) : desktop.windows.length, 0, win)
  if (desktop.activeId === win.id) desktop.activeId = next ? next.id : null
  const m = mounted.get(win.id)
  if (m) fly(m, win.kind, true, () => { if (win.min) m.node.classList.add('min') })
  restack()
  if (desktop.layout === 'auto') relayout(true)
  changed()
  save()
}

/** Minimiertes Fenster wieder zeigen (ohne Fokus – das macht activateWindow). */
function unminimize (win) {
  win.min = false
  peeked = peeked.filter((id) => id !== win.id)
  const m = mounted.get(win.id)
  if (desktop.layout === 'auto') relayout(true, { fresh: win })
  else place(win)
  if (!m) return
  m.node.classList.remove('min')
  fly(m, win.kind, false)
  if (m.widget?.show) safe(`show ${win.kind}`, () => m.widget.show())
}

export function toggleMaximize (win) {
  if (!desktop.windows.includes(win)) return
  if (win.min) unminimize(win)
  win.max = !win.max
  place(win, true)
  activateWindow(win)
  renderSplitters()
  changed()
  save()
}

/** In eine Einrast-Stelle legen (verlässt die automatische Anordnung). */
export function snapWindow (win, snapId) {
  const s = SNAPS.find((x) => x.id === snapId)
  if (!s || !desktop.windows.includes(win)) return
  if (desktop.layout === 'auto') setLayout('free')
  if (win.min) unminimize(win)
  if (!win.snap) win.prev = { x: win.x, y: win.y, w: win.w, h: win.h }
  win.max = false
  ;[win.x, win.y, win.w, win.h] = s.r
  win.snap = s.id
  place(win, true)
  activateWindow(win)
  changed()
  save()
}

/** Aus dem Einrasten lösen: frühere freie Lage, sonst etwas kleiner versetzt. */
export function floatWindow (win) {
  if (!desktop.windows.includes(win)) return
  if (desktop.layout === 'auto') setLayout('free')
  if (win.min) unminimize(win)
  const p = win.prev
  win.max = false
  win.snap = null
  if (p) Object.assign(win, { x: p.x, y: p.y, w: p.w, h: p.h })
  else Object.assign(win, { x: Math.min(win.x + 0.04, 0.5), y: Math.min(win.y + 0.04, 0.4), w: Math.min(win.w, 0.5), h: Math.min(win.h, 0.7) })
  win.prev = null
  place(win, true)
  activateWindow(win)
  changed()
  save()
}

/** Alle minimierten Fenster wieder zeigen (Fokus-Modus beendet – ohne Taskleiste kein Weg zurück). */
function restoreMinimized () {
  const hidden = desktop.windows.filter((w) => w.min)
  if (!hidden.length) return
  peeked = []
  for (const win of hidden) unminimize(win)
  pickActive()
  restack()
  changed()
  save()
}

/** „Desktop anzeigen“: alles minimieren – beim zweiten Klick kommen dieselben Fenster zurück. */
export function toggleShowDesktop () {
  const visible = desktop.windows.filter((w) => !w.min)
  if (visible.length) {
    for (const win of visible) minimizeWindow(win)
    peeked = visible.map((w) => w.id)
    return
  }
  const ids = peeked.length ? peeked : desktop.windows.map((w) => w.id)
  peeked = []
  for (const id of ids) {
    const win = desktop.windows.find((w) => w.id === id)
    if (win?.min) activateWindow(win)
  }
}

/* ------------------------------------------------ automatisch anordnen */

export function setLayout (mode) {
  const next = mode === 'auto' ? 'auto' : 'free'
  if (desktop.layout === next) return
  desktop.layout = next
  areaNode?.classList.toggle('auto', next === 'auto')
  if (next === 'auto') {
    // Damit man die Anordnung sieht: Maximierte kommen in ihre Kachel.
    for (const win of desktop.windows) win.max = false
    relayout(true)
  } else {
    // Die Kacheln bleiben, wo sie sind – jetzt als eingerastete Fenster, die sich frei ziehen lassen.
    plan = null
    renderSplitters()
  }
  syncHeads()
  changed()
  save()
}

export const toggleLayout = () => setLayout(desktop.layout === 'auto' ? 'free' : 'auto')

/** Einmal alle sichtbaren Fenster nebeneinander legen, ohne den freien Modus zu verlassen. */
export function arrangeNow () {
  relayout(true, { force: true })
  changed()
  save()
}

/**
 * Spalten für n Fenster: Anzahl Fenster je Spalte, links die grösseren.
 * 1 = ganze Fläche, 2 = nebeneinander, 3 = Haupt links + 2 rechts, 4 = 2×2,
 * 5–6 = 3 Spalten, mehr = ausgewogenes Raster nach Seitenverhältnis.
 * Nie schmalere Spalten als COL_MIN – dann eben mehr Zeilen.
 */
function tilePlan (n, W, H) {
  if (!n) return []
  const maxCols = Math.max(1, Math.floor((W - GAP) / (COL_MIN + GAP)))
  let cols
  if (n <= 2) cols = n
  else if (n <= 4) cols = 2
  else if (n <= 6) cols = 3
  else cols = Math.round(Math.sqrt((n * W) / (Math.max(H, 1) * 1.2)))
  cols = clamp(cols, 1, Math.min(n, maxCols))
  const base = Math.floor(n / cols)
  const extra = n % cols
  // Die Restfenster kommen in die rechten Spalten – das zuerst geöffnete bleibt am grössten.
  return Array.from({ length: cols }, (_, i) => base + (i >= cols - extra ? 1 : 0))
}

/** Standard-Anteile: gleich breit; steht links ein Fenster allein, ist es das Hauptfenster. */
function defaultShares (counts) {
  const c = counts.length
  let cols = Array(c).fill(1 / c)
  if (c > 1 && counts[0] === 1 && counts.slice(1).every((k) => k > 1)) {
    const main = c === 2 ? 0.58 : 0.4
    cols = [main, ...Array(c - 1).fill((1 - main) / (c - 1))]
  }
  return { cols, rows: counts.map((k) => Array(k).fill(1 / k)) }
}

const okShare = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0.02 && v < 1.0001

function validShares (s, counts) {
  return !!s && Array.isArray(s.cols) && Array.isArray(s.rows) &&
    s.cols.length === counts.length && s.cols.every(okShare) && Math.abs(sum(s.cols) - 1) < 0.01 &&
    s.rows.length === counts.length &&
    s.rows.every((r, i) => Array.isArray(r) && r.length === counts[i] && r.every(okShare) && Math.abs(sum(r) - 1) < 0.01)
}

function sharesFor (counts) {
  const saved = desktop.splits[counts.join('-')]
  return validShares(saved, counts) ? saved : defaultShares(counts)
}

const copyShares = (s) => ({ cols: [...s.cols], rows: s.rows.map((r) => [...r]) })

/**
 * Alle sichtbaren Fenster lückenlos kacheln (Reihenfolge des Öffnens).
 * fresh: Fenster, das ohne Gleiten an seinen Platz kommt (neu oder wiederhergestellt).
 * force: auch im freien Modus (einmaliges „nebeneinander anordnen“).
 */
function relayout (animate = false, { fresh = null, force = false } = {}) {
  const auto = desktop.layout === 'auto'
  if (!auto && !force) return
  const dims = size()
  // Noch unsichtbar (Reiter zu): mit einer üblichen Grösse rechnen, beim Zeigen folgt die echte.
  const W = dims.W || 1280
  const H = dims.H || 720
  const wins = tiledWindows()
  const counts = tilePlan(wins.length, W, H)
  const shares = sharesFor(counts)
  let k = 0
  let x = 0
  counts.forEach((count, i) => {
    const w = i === counts.length - 1 ? 1 - x : shares.cols[i]
    let y = 0
    for (let j = 0; j < count; j++) {
      const h = j === count - 1 ? 1 - y : shares.rows[i][j]
      const win = wins[k++]
      if (!win.snap) win.prev = { x: win.x, y: win.y, w: win.w, h: win.h }
      Object.assign(win, { x, y, w, h, snap: TILE })
      if (force) win.max = false
      place(win, animate && win !== fresh)
      y += h
    }
    x += w
  })
  plan = auto ? { counts, key: counts.join('-'), wins } : null
  renderSplitters()
}

/** Ziehbare Trennlinien zwischen den Kacheln (nur automatisch, nicht beim Ziehen eines Fensters). */
function renderSplitters () {
  if (!areaNode) return
  for (const node of areaNode.querySelectorAll('.dw-split')) node.remove()
  if (desktop.layout !== 'auto' || !plan || dragging) return
  if (plan.wins.some((w) => w.max)) return
  const { W, H } = size()
  if (!W || !H) return
  const shares = sharesFor(plan.counts)
  let x = 0
  plan.counts.forEach((count, i) => {
    const w = i === plan.counts.length - 1 ? 1 - x : shares.cols[i]
    const left = x * W + (x < EPS ? GAP : GAP / 2)
    const right = (x + w) * W - (x + w > 1 - EPS ? GAP : GAP / 2)
    let y = 0
    for (let j = 0; j < count - 1; j++) {
      y += shares.rows[i][j]
      const node = splitter('h', { col: i, row: j })
      Object.assign(node.style, { left: `${left}px`, width: `${Math.max(0, right - left)}px`, top: `${y * H - SPLIT / 2}px`, height: `${SPLIT}px` })
    }
    x += w
    if (i < plan.counts.length - 1) {
      const node = splitter('v', { col: i })
      Object.assign(node.style, { left: `${x * W - SPLIT / 2}px`, width: `${SPLIT}px`, top: `${GAP}px`, height: `${Math.max(0, H - 2 * GAP)}px` })
    }
  })
}

function splitter (kind, data) {
  const node = el('div', `dw-split ${kind}`)
  const a = activeSplit
  if (a && a.kind === kind && a.col === data.col && (kind === 'v' || a.row === data.row)) node.classList.add('active')
  node.title = t('Ziehen: Grösse anpassen · Doppelklick: zurücksetzen')
  node.addEventListener('pointerdown', (e) => startSplitDrag(e, kind, data, node))
  areaNode.appendChild(node)
  return node
}

let lastSplitDown = null // { id, t } – für den Doppelklick auf eine Trennlinie

function startSplitDrag (e, kind, data, node) {
  if (e.button !== 0 || !plan) return
  e.preventDefault()
  e.stopPropagation()
  closePopover()
  const { W, H } = size()
  if (!W || !H) return
  // Doppelklick setzt die Anteile dieser Aufteilung zurück. Erkannt über zwei schnelle
  // pointerdown – ein dblclick käme nicht an, weil die Trennlinien neu gezeichnet werden.
  const key = plan.key
  const id = `${key}|${kind}|${data.col}|${data.row ?? ''}`
  const now = performance.now()
  if (lastSplitDown && lastSplitDown.id === id && now - lastSplitDown.t < 450) {
    lastSplitDown = null
    delete desktop.splits[key]
    relayout(true)
    save()
    return
  }
  lastSplitDown = { id, t: now }
  const base = copyShares(sharesFor(plan.counts))
  let live = null
  activeSplit = { kind, col: data.col, row: data.row }
  node.classList.add('active')
  setBusy(true, kind === 'v' ? 'col-resize' : 'row-resize', false)
  track((ev) => {
    if (!live) {
      if (Math.abs(ev.clientX - e.clientX) + Math.abs(ev.clientY - e.clientY) < 2) return
      // Ab jetzt gilt für diese Aufteilung ein eigener Anteil – er wird gemerkt.
      live = copyShares(base)
      desktop.splits[key] = live
      lastSplitDown = null // gezogen, nicht geklickt – kein Doppelklick
    }
    if (kind === 'v') {
      const i = data.col
      const total = base.cols[i] + base.cols[i + 1]
      const min = Math.min(TILE_MIN_W / W, total / 2)
      const a = clamp(base.cols[i] + (ev.clientX - e.clientX) / W, min, total - min)
      live.cols[i] = a
      live.cols[i + 1] = total - a
    } else {
      const { col, row } = data
      const total = base.rows[col][row] + base.rows[col][row + 1]
      const min = Math.min(TILE_MIN_H / H, total / 2)
      const a = clamp(base.rows[col][row] + (ev.clientY - e.clientY) / H, min, total - min)
      live.rows[col][row] = a
      live.rows[col][row + 1] = total - a
    }
    relayout(false)
  }, () => {
    activeSplit = null
    setBusy(false)
    renderSplitters()
    if (live) save()
  })
}

/** Zwei Fenster tauschen ihre Kachel. */
function swapWindows (a, b) {
  if (!desktop.windows.includes(a) || !desktop.windows.includes(b)) return
  const order = a.order
  a.order = b.order
  b.order = order
  relayout(true)
  activateWindow(a)
  changed()
  save()
}

/** An die erste Stelle: die grösste Kachel links. */
export function makeMain (win) {
  if (!desktop.windows.includes(win)) return
  win.order = Math.min(...desktop.windows.map((w) => w.order)) - 1
  if (!win.min) relayout(true)
  activateWindow(win)
  changed()
  save()
}

/* ------------------------------------------------------------- aufbau */

function mount (win) {
  const def = WIDGETS[win.kind]
  if (!def || mounted.has(win.id) || !areaNode) return
  const node = el('section', 'dw')
  node.dataset.kind = win.kind
  node.setAttribute('aria-label', def.title)
  if (win.min) node.classList.add('min')

  const head = el('header', 'dw-head')
  const title = el('div', 'dw-title')
  const titleText = el('span', 'dw-title-text', def.title)
  title.append(appIconOf(win.kind, 'dw-head-icon'), titleText)
  const tools = el('div', 'dw-tools')
  const button = (cls, label, markup, onClick) => {
    const btn = el('button', `dw-ctl ${cls}`)
    btn.type = 'button'
    btn.title = label
    btn.setAttribute('aria-label', label)
    btn.appendChild(icon(markup))
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      onClick(btn)
    })
    return btn
  }
  const snapBtn = button('dw-ctl-snap', t('Anordnen: Hälfte, Drittel, Viertel …'), GRID_ICON, (btn) => openSnapMenu(win, btn))
  const minBtn = button('dw-ctl-min', t('Minimieren'), MIN_ICON, () => minimizeWindow(win))
  const maxBtn = button('dw-ctl-max', t('Maximieren'), ICONS.maximize, () => toggleMaximize(win))
  const closeBtn = button('dw-ctl-close', t('Schliessen'), CLOSE_ICON, () => closeWindow(win))
  tools.append(snapBtn, minBtn, maxBtn, closeBtn)
  head.append(title, tools)

  const body = el('div', 'dw-body')
  node.append(head, body)
  for (const edge of ['n', 'e', 's', 'w', 'ne', 'nw', 'se', 'sw']) {
    const grip = el('span', `dw-resize ${edge}`)
    grip.addEventListener('pointerdown', (e) => startResize(e, win, edge))
    node.appendChild(grip)
  }

  node.addEventListener('pointerdown', () => activateWindow(win), true)
  head.addEventListener('pointerdown', (e) => startMove(e, win))
  head.addEventListener('dblclick', (e) => {
    if (!e.target.closest('button')) toggleMaximize(win)
  })
  head.addEventListener('contextmenu', (e) => {
    e.preventDefault()
    e.stopPropagation()
    openSnapMenu(win, null, e.clientX, e.clientY)
  })
  // Einflug nur einmal – nicht bei jedem Wechsel auf den Reiter.
  node.addEventListener('animationend', (e) => {
    if (e.target === node && e.animationName === 'dw-in') node.classList.add('settled')
  })

  areaNode.appendChild(node)
  const m = { id: win.id, node, head, titleText, maxBtn, widget: {}, title: def.title, maxState: null, animTimer: 0, fly: null }
  mounted.set(win.id, m)
  syncHead(m)

  const ctx = {
    setTitle: (text) => setWindowTitle(win, text),
    focus: () => activateWindow(win)
  }
  try {
    m.widget = def.create(body, ctx) || {}
  } catch (err) {
    logError(`fenster ${win.kind}`, err)
    body.replaceChildren(el('p', 'dw-muted', t('Dieses Fenster konnte nicht geladen werden: {error}', { error: err.message })))
    m.widget = {}
  }
  const initial = typeof m.widget.title === 'function' ? safe('titel', () => m.widget.title()) : m.widget.title
  if (typeof initial === 'string' && initial.trim()) setWindowTitle(win, initial, true)
  place(win)
}

/** Kurzhilfe am Fensterkopf – je nach Anordnung. */
function syncHead (m) {
  m.head.title = desktop.layout === 'auto'
    ? t('Ziehen: auf ein anderes Fenster ziehen tauscht die beiden · Doppelklick: maximieren · Rechtsklick: Menü')
    : t('Ziehen: verschieben, an den Rand ziehen rastet ein · Doppelklick: maximieren · Rechtsklick: einrasten')
}

const syncHeads = () => { for (const m of mounted.values()) syncHead(m) }

/* ------------------------------------------------------- einrast-menü */

function snapPreview (s) {
  const box = el('span', 'snap-preview')
  const fill = el('span', 'snap-fill')
  const [x, y, w, h] = s.r
  Object.assign(fill.style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` })
  box.appendChild(fill)
  return box
}

/** Raster der Einrast-Stellen wie bei Windows 11 – auch für das Menü in der Taskleiste. */
export function snapGrid (win) {
  const box = el('div', 'snap-grid')
  let group = null
  let row = null
  for (const s of SNAPS) {
    if (s.group !== group) {
      group = s.group
      box.appendChild(menuHead(group))
      row = el('div', 'snap-row')
      box.appendChild(row)
    }
    const btn = el('button', `snap-btn${win.snap === s.id && !win.max ? ' on' : ''}`)
    btn.type = 'button'
    btn.title = s.label
    btn.setAttribute('aria-label', s.label)
    btn.appendChild(snapPreview(s))
    btn.addEventListener('click', () => {
      closePopover()
      snapWindow(win, s.id)
    })
    row.appendChild(btn)
  }
  return box
}

export function openSnapMenu (win, anchor, x, y) {
  const menu = el('div', 'snap-menu')
  if (desktop.layout === 'auto') {
    const tiles = tiledWindows()
    menu.appendChild(menuHead(t('Automatisch angeordnet')))
    menu.appendChild(menuItem(t('Als Hauptfenster'), () => makeMain(win), { disabled: tiles[0] === win }))
    for (const other of tiles.filter((w) => w !== win)) {
      menu.appendChild(menuItem(t('Tauschen mit „{title}“', { title: windowTitle(other) }), () => swapWindows(win, other)))
    }
    menu.appendChild(el('div', 'menu-sep'))
    menu.appendChild(menuItem(win.max ? t('Verkleinern') : t('Maximieren'), () => toggleMaximize(win)))
    if (isFocus()) menu.appendChild(menuItem(t('Minimieren'), () => minimizeWindow(win)))
    menu.appendChild(menuItem(t('Frei anordnen'), () => setLayout('free'), { hint: t('Kacheln lösen') }))
  } else {
    menu.appendChild(snapGrid(win))
    menu.appendChild(el('div', 'menu-sep'))
    menu.appendChild(menuItem(win.max ? t('Verkleinern') : t('Maximieren'), () => toggleMaximize(win)))
    if (win.snap || win.max) menu.appendChild(menuItem(t('Frei schweben lassen'), () => floatWindow(win)))
    menu.appendChild(menuItem(t('Alle automatisch anordnen'), () => setLayout('auto')))
  }
  openPopover(menu, anchor ? { anchor, align: 'right', className: 'snap-pop' } : { x, y, className: 'snap-pop' })
}

/* ------------------------------------------------------ ziehen & grösse */

/** Zeigerbewegung bis zum Loslassen verfolgen – auch Abbruch und Fensterwechsel beenden den Zug. */
function track (onMove, onEnd) {
  let done = false
  const end = (ev) => {
    if (done) return
    done = true
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', end)
    window.removeEventListener('pointercancel', end)
    window.removeEventListener('blur', end)
    onEnd(ev)
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', end)
  window.addEventListener('pointercancel', end)
  window.addEventListener('blur', end)
}

/** Während eines Zugs: Zeiger überall gleich, keine Textauswahl, Inhalte reagieren nicht. */
function setBusy (on, cursor = '', hideSplits = true) {
  dragging = on && hideSplits
  document.body.classList.toggle('dw-busy', on)
  document.body.style.cursor = on ? cursor : ''
  areaNode?.classList.toggle('busy', on && hideSplits)
}

/** Wohin rastet ein Fenster ein, wenn es hier losgelassen wird? Wie bei Windows: Ränder und Ecken, oben = maximieren. */
function edgeSnap (px, py) {
  const r = areaNode.getBoundingClientRect()
  const nearL = px - r.left < EDGE
  const nearR = r.right - px < EDGE
  const nearT = py - r.top < EDGE
  const nearB = r.bottom - py < EDGE
  const inTop = py - r.top < CORNER
  const inBottom = r.bottom - py < CORNER
  const inLeft = px - r.left < CORNER
  const inRight = r.right - px < CORNER
  if ((nearL && inTop) || (nearT && inLeft)) return 'q-tl'
  if ((nearR && inTop) || (nearT && inRight)) return 'q-tr'
  if ((nearL && inBottom) || (nearB && inLeft)) return 'q-bl'
  if ((nearR && inBottom) || (nearB && inRight)) return 'q-br'
  if (nearL) return 'left'
  if (nearR) return 'right'
  if (nearT) return 'max'
  return null
}

function showGhost (target) {
  let ghost = areaNode.querySelector('.dw-ghost')
  if (!target) {
    ghost?.remove()
    return
  }
  if (!ghost) {
    ghost = el('div', 'dw-ghost')
    areaNode.appendChild(ghost)
  }
  // Unter dem gezogenen (obersten) Fenster, über allen anderen.
  ghost.style.zIndex = String(8 + desktop.windows.length)
  let r
  if (target === 'max') {
    r = rectOf({ max: true })
  } else {
    const s = SNAPS.find((x) => x.id === target)
    r = rectOf({ x: s.r[0], y: s.r[1], w: s.r[2], h: s.r[3], snap: s.id })
  }
  Object.assign(ghost.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` })
}

function startMove (e, win) {
  if (e.button !== 0 || e.target.closest('button, input, select, textarea, a')) return
  if (desktop.layout === 'auto') {
    startSwap(e, win)
    return
  }
  const m = mounted.get(win.id)
  const { W, H } = size()
  if (!m || !W || !H) return
  // preventDefault unterdrückt mousedown – offene Menüs schliessen sich sonst nicht.
  e.preventDefault()
  closePopover()
  const box = areaNode.getBoundingClientRect()
  const start = rectOf(win)
  // Eingerastet oder maximiert: beim Herausziehen wieder die frühere freie Grösse.
  // (Maximieren ist nur ein Schalter – x, y, w, h eines freien Fensters bleiben dabei stehen.)
  const fromSnap = !!win.snap || !!win.max
  let free = { w: win.w, h: win.h }
  if (win.snap) free = win.prev ? { w: win.prev.w, h: win.prev.h } : { w: Math.min(win.w, 0.5), h: Math.min(win.h, 0.7) }
  let grabX = e.clientX - box.left - start.left
  const grabY = e.clientY - box.top - start.top
  if (fromSnap) grabX = clamp(free.w * W, Math.min(MIN_W, W), W) * (grabX / Math.max(1, start.width))
  let moved = false
  let target = null
  track((ev) => {
    if (!moved) {
      if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return
      moved = true
      if (fromSnap) {
        win.snap = null
        win.max = false
        win.w = free.w
        win.h = free.h
      }
      m.node.classList.remove('animating')
      m.node.classList.add('dragging')
      setBusy(true, 'grabbing')
    }
    const r = areaNode.getBoundingClientRect()
    win.x = (ev.clientX - r.left - grabX) / W
    win.y = (ev.clientY - r.top - grabY) / H
    place(win)
    target = edgeSnap(ev.clientX, ev.clientY)
    showGhost(target)
  }, () => {
    if (!moved) return
    m.node.classList.remove('dragging')
    setBusy(false)
    showGhost(null)
    // Was zu sehen ist, gilt: Lage auf die sichtbare (greifbare) Stelle setzen.
    const r = rectOf(win)
    win.x = r.left / W
    win.y = r.top / H
    if (target === 'max') {
      win.max = true
      place(win, true)
    } else if (target) {
      snapWindow(win, target)
      return
    }
    changed()
    save()
  })
}

/** Oberstes sichtbares Fenster unter dem Zeiger (ohne except). */
function windowAt (px, py, except) {
  for (let i = desktop.windows.length - 1; i >= 0; i--) {
    const w = desktop.windows[i]
    if (w === except || w.min) continue
    const node = mounted.get(w.id)?.node
    if (!node) continue
    const r = node.getBoundingClientRect()
    if (px >= r.left && px <= r.right && py >= r.top && py <= r.bottom) return w
  }
  return null
}

/** Automatisch: Fenster anheben und auf ein anderes ziehen – beim Loslassen tauschen die beiden. */
function startSwap (e, win) {
  const m = mounted.get(win.id)
  if (!m || !areaNode) return
  e.preventDefault()
  closePopover()
  const r0 = m.node.getBoundingClientRect()
  let grabX = e.clientX - r0.left
  const grabY = e.clientY - r0.top
  let moved = false
  let target = null
  const mark = (next) => {
    if (next === target) return
    if (target) mounted.get(target.id)?.node.classList.remove('drop-target')
    target = next
    if (target) mounted.get(target.id)?.node.classList.add('drop-target')
  }
  track((ev) => {
    if (!moved) {
      if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 6) return
      moved = true
      m.node.classList.remove('animating')
      if (win.max) {
        // Maximiert: zuerst zurück in die eigene Kachel, Griff anteilig mitnehmen.
        win.max = false
        place(win)
        const r1 = m.node.getBoundingClientRect()
        grabX = grabX * (r1.width / Math.max(1, r0.width))
        renderSplitters()
      }
      m.node.style.transformOrigin = `${grabX}px ${grabY}px`
      m.node.classList.add('swap-drag')
      setBusy(true, 'grabbing')
    }
    const box = areaNode.getBoundingClientRect()
    m.node.style.left = `${ev.clientX - box.left - grabX}px`
    m.node.style.top = `${ev.clientY - box.top - grabY}px`
    mark(windowAt(ev.clientX, ev.clientY, win))
  }, () => {
    if (!moved) return
    const other = target
    mark(null)
    m.node.classList.remove('swap-drag')
    setBusy(false)
    if (other) {
      const order = win.order
      win.order = other.order
      other.order = order
    }
    relayout(true)
    setTimeout(() => {
      if (!m.node.classList.contains('swap-drag')) m.node.style.transformOrigin = ''
    }, ANIM_MS + 60)
    activateWindow(win)
    changed()
    save()
  })
}

function startResize (e, win, edge) {
  if (e.button !== 0 || desktop.layout === 'auto' || win.max) return
  const m = mounted.get(win.id)
  const { W, H } = size()
  if (!m || !W || !H) return
  e.preventDefault()
  e.stopPropagation()
  closePopover()
  const start = rectOf(win)
  const cursor = getComputedStyle(e.currentTarget).cursor
  let moved = false
  track((ev) => {
    const dx = ev.clientX - e.clientX
    const dy = ev.clientY - e.clientY
    if (!moved) {
      if (Math.abs(dx) + Math.abs(dy) < 2) return
      moved = true
      // Ab jetzt frei – die sichtbare Lage wird zur freien Lage, ohne Sprung.
      win.snap = null
      win.prev = null
      m.node.classList.remove('animating')
      m.node.classList.add('resizing')
      setBusy(true, cursor)
    }
    let { left, top, width, height } = start
    if (edge.includes('e')) width = clamp(start.width + dx, Math.min(MIN_W, W), W - start.left)
    if (edge.includes('s')) height = clamp(start.height + dy, Math.min(MIN_H, H), H - start.top)
    if (edge.includes('w')) {
      const right = start.left + start.width
      left = clamp(start.left + dx, Math.min(0, start.left), right - Math.min(MIN_W, W))
      width = right - left
    }
    if (edge.includes('n')) {
      const bottom = start.top + start.height
      top = clamp(start.top + dy, 0, bottom - Math.min(MIN_H, H))
      height = bottom - top
    }
    win.x = left / W
    win.y = top / H
    win.w = width / W
    win.h = height / H
    place(win)
  }, () => {
    if (!moved) return
    m.node.classList.remove('resizing')
    setBusy(false)
    queueResize(win.id)
    changed()
    save()
  })
}

/* ----------------------------------------------------- rechtsklick */

export function openDesktopMenu (x, y) {
  const auto = desktop.layout === 'auto'
  const menu = el('div', 'dw-menu')
  menu.appendChild(menuHead(t('Fenster öffnen')))
  for (const [kind, def] of Object.entries(WIDGETS)) {
    const open = !!windowByKind(kind)
    const label = el('span', 'dw-menu-app')
    label.append(appIconOf(kind, 'dw-menu-icon'), el('span', null, def.title))
    menu.appendChild(menuItem(label, () => openWindow(kind), { mark: open ? '✓' : '', hint: def.hint || '' }))
  }
  menu.appendChild(el('div', 'menu-sep'))
  menu.appendChild(menuItem(t('Automatisch anordnen'), toggleLayout, { mark: auto ? '✓' : '', hint: t('kacheln') }))
  const visible = desktop.windows.filter((w) => !w.min)
  if (!auto && visible.length > 1) menu.appendChild(menuItem(t('Jetzt nebeneinander anordnen'), arrangeNow))
  // Minimieren nur mit Taskleiste, also im Fokus-Modus.
  if (desktop.windows.length && isFocus()) {
    menu.appendChild(menuItem(visible.length ? t('Alle minimieren') : t('Alle wiederherstellen'), toggleShowDesktop))
  }
  menu.appendChild(menuItem(t('Fokus-Modus'), toggleFocus, { mark: isFocus() ? '✓' : '', hint: t('Strg+Umschalt+F') }))
  if (desktop.windows.length) {
    menu.appendChild(el('div', 'menu-sep'))
    menu.appendChild(menuItem(t('Alle Fenster schliessen'), closeAll))
  }
  openPopover(menu, { x, y })
}

/** Leerer Desktop: kurze Hilfe und die Fenster zum direkten Öffnen. */
function renderEmpty () {
  if (!areaNode) return
  let hint = areaNode.querySelector('.dw-empty')
  if (desktop.windows.length || !desktop.loaded) {
    hint?.remove()
    return
  }
  if (hint) return
  hint = el('div', 'dw-empty')
  hint.append(
    el('strong', null, t('Dein Desktop')),
    el('span', null, t('Öffne Fenster hier oder per Rechtsklick – im Fokus-Modus (Strg+Umschalt+F) auch über die Taskleiste. Ziehen verschiebt, an den Rand ziehen rastet ein – oder lass alles automatisch nebeneinander anordnen.'))
  )
  const apps = el('div', 'dw-empty-apps')
  for (const [kind, def] of Object.entries(WIDGETS)) {
    const btn = el('button', 'dw-empty-app')
    btn.type = 'button'
    btn.title = def.hint ? `${def.title} – ${def.hint}` : def.title
    btn.append(appIconOf(kind, 'dw-empty-icon'), el('span', null, def.title))
    btn.addEventListener('click', () => openWindow(kind))
    apps.appendChild(btn)
  }
  hint.appendChild(apps)
  areaNode.appendChild(hint)
}

/* ------------------------------------------------------------ start */

const num = (v, fallback, lo, hi) => {
  const n = Number(v)
  return Number.isFinite(n) ? clamp(n, lo, hi) : fallback
}

function validPrev (p) {
  if (!p || typeof p !== 'object') return null
  const r = { x: Number(p.x), y: Number(p.y), w: Number(p.w), h: Number(p.h) }
  if (!Object.values(r).every(Number.isFinite) || r.w <= 0 || r.h <= 0) return null
  return { x: clamp(r.x, -0.9, 0.95), y: clamp(r.y, 0, 0.95), w: clamp(r.w, 0.05, 1), h: clamp(r.h, 0.05, 1) }
}

/** Gemerkte Anteile: nur, was als Aufteilung ('1-2', '2-2' …) passt. */
function cleanSplits (raw) {
  const out = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [key, value] of Object.entries(raw)) {
    if (!/^\d+(-\d+)*$/.test(key)) continue
    const counts = key.split('-').map(Number)
    if (validShares(value, counts)) out[key] = copyShares(value)
  }
  return out
}

async function load () {
  if (loading || desktop.loaded) return
  loading = true
  try {
    const saved = await api.getDesktop()
    const data = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
    const { windows, layout, splits, ...extra } = data
    desktop.extra = extra
    desktop.layout = layout === 'auto' ? 'auto' : 'free'
    desktop.splits = cleanSplits(splits)
    const seen = new Set()
    const list = []
    // Alte desktop.json (nur x, y, w, h, snap) lädt genauso – fehlende Felder bekommen Standardwerte.
    ;(Array.isArray(windows) ? windows : []).forEach((item, i) => {
      if (!item || typeof item !== 'object' || !WIDGETS[item.kind] || seen.has(item.kind)) return
      seen.add(item.kind) // jede Art nur einmal
      const { id, kind, x, y, w, h, snap, min, max, order, prev, ...rest } = item
      list.push({
        id: String(id || `${kind}-${Math.random().toString(36).slice(2)}`),
        kind,
        x: num(x, 0.1, -0.9, 0.95),
        y: num(y, 0.1, 0, 0.95),
        w: num(w, 0.45, 0.05, 1),
        h: num(h, 0.6, 0.05, 1),
        snap: typeof snap === 'string' && snap ? snap : null,
        min: min === true,
        max: max === true,
        order: Number.isFinite(Number(order)) ? Number(order) : i,
        prev: validPrev(prev),
        extra: rest
      })
    })
    desktop.windows = list
  } catch (err) {
    logError('laden', err)
  }
  loading = false
  desktop.loaded = true
  // Ohne Fokus-Modus gibt es keine Taskleiste – minimiert Gespeichertes wäre dann unerreichbar.
  if (!isFocus()) for (const win of desktop.windows) win.min = false
  areaNode.classList.toggle('auto', desktop.layout === 'auto')
  pickActive()
  if (desktop.layout === 'auto') relayout(false) // Kacheln vor dem ersten Bild setzen
  for (const win of desktop.windows) mount(win)
  restack()
  renderSplitters()
  renderEmpty()
  changed()
  for (const kind of pendingOpen.splice(0)) openWindow(kind)
}

/** Fläche ändert die Grösse (Fenster, Fokus-Modus, Reiter): Fenster nachziehen – sie stehen als Anteile. */
function onAreaResize () {
  const { W, H } = size()
  if (!W || !H || !desktop.loaded) return
  if (desktop.layout === 'auto') {
    if (dragging) return // gezogenes Fenster nicht unter dem Zeiger wegschieben
    relayout(false)
  } else {
    for (const win of desktop.windows) place(win)
    renderSplitters()
  }
}

export function initDesktop () {
  const surface = $('hub-desktop')
  if (!surface || areaNode) return
  areaNode = el('div', 'dw-area')
  surface.appendChild(areaNode)

  // Klick auf die freie Fläche: kein Fenster mehr aktiv (wie unter Windows).
  areaNode.addEventListener('pointerdown', (e) => {
    if (e.target === areaNode || e.target.classList.contains('dw-empty')) deactivate()
  })
  areaNode.addEventListener('contextmenu', (e) => {
    if (e.target !== areaNode && !e.target.closest('.dw-empty')) return
    e.preventDefault()
    openDesktopMenu(e.clientX, e.clientY)
  })
  new ResizeObserver(() => onAreaResize()).observe(areaNode)

  safe('taskleiste', () => initTaskbar(surface))
  safe('fokus-modus', () => initFocus())
  // Die Taskleiste gibt es nur im Fokus-Modus: beim Verlassen kommen minimierte Fenster zurück.
  onFocusChange((on) => { if (!on) restoreMinimized() })

  const show = () => {
    if (!desktop.loaded) {
      load()
      return
    }
    onAreaResize()
    for (const [id, m] of mounted) {
      if (m.widget?.show) safe(`show ${id}`, () => m.widget.show())
    }
  }
  onTab((tab) => { if (tab === 'desktop') show() })
  if (currentTab() === 'desktop') show()
}
