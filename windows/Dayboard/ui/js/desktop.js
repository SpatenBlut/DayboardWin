// Desktop: Reiter im HUB mit frei verschiebbaren Fenstern (Kalender, Tickets,
// Todos, Termine). Rechtsklick auf die freie Fläche öffnet Fenster; jedes
// Fenster lässt sich ziehen, in der Grösse ändern und wie bei Windows 11 in
// Hälften, Drittel, Viertel oder Vollbild einrasten – über das Raster-Menü im
// Fensterkopf oder indem man es an den Rand zieht.
//
// Lage und Grösse stehen als Anteile (0–1) der Desktop-Fläche in desktop.json,
// damit die Anordnung bei jeder Fenstergrösse passt.

import { api } from './api.js'
import { $, el, icon, ICONS } from './util.js'
import { openPopover, closePopover, menuItem, menuHead } from './popover.js'
import { onTab, currentTab } from './hub.js'
import { WIDGETS } from './desktop-widgets.js'

const GAP = 10 // Abstand eingerasteter Fenster zueinander und zum Rand (px)
const MIN_W = 260
const MIN_H = 180
const EDGE = 18 // so nah am Rand rastet ein Fenster beim Loslassen ein
const COL_MIN = 380 // schmaler wird eine automatisch angeordnete Spalte nicht (px)
const TILE = 'tile' // snap-Wert automatisch angeordneter Fenster

/** Einrast-Positionen als Anteile der Fläche; group: Zeile im Raster-Menü. */
const SNAPS = [
  { id: 'left', label: 'Linke Hälfte', group: 'Hälften', r: [0, 0, 1 / 2, 1] },
  { id: 'right', label: 'Rechte Hälfte', group: 'Hälften', r: [1 / 2, 0, 1 / 2, 1] },
  { id: 'top', label: 'Obere Hälfte', group: 'Hälften', r: [0, 0, 1, 1 / 2] },
  { id: 'bottom', label: 'Untere Hälfte', group: 'Hälften', r: [0, 1 / 2, 1, 1 / 2] },
  { id: 'third-1', label: 'Linkes Drittel', group: 'Drittel', r: [0, 0, 1 / 3, 1] },
  { id: 'third-2', label: 'Mittleres Drittel', group: 'Drittel', r: [1 / 3, 0, 1 / 3, 1] },
  { id: 'third-3', label: 'Rechtes Drittel', group: 'Drittel', r: [2 / 3, 0, 1 / 3, 1] },
  { id: 'two-left', label: 'Links zwei Drittel', group: 'Drittel', r: [0, 0, 2 / 3, 1] },
  { id: 'two-right', label: 'Rechts zwei Drittel', group: 'Drittel', r: [1 / 3, 0, 2 / 3, 1] },
  { id: 'q-tl', label: 'Oben links', group: 'Viertel', r: [0, 0, 1 / 2, 1 / 2] },
  { id: 'q-tr', label: 'Oben rechts', group: 'Viertel', r: [1 / 2, 0, 1 / 2, 1 / 2] },
  { id: 'q-bl', label: 'Unten links', group: 'Viertel', r: [0, 1 / 2, 1 / 2, 1 / 2] },
  { id: 'q-br', label: 'Unten rechts', group: 'Viertel', r: [1 / 2, 1 / 2, 1 / 2, 1 / 2] },
  { id: 'full', label: 'Ganze Fläche', group: 'Ganz', r: [0, 0, 1, 1] }
]

const GRID_ICON = '<svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.8" y="1.8" width="5.4" height="12.4" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="8.8" y="1.8" width="5.4" height="5.4" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="8.8" y="8.8" width="5.4" height="5.4" rx="1.4" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>'

const desktop = {
  windows: [], // { id, kind, x, y, w, h, snap } – Reihenfolge = Stapel (letztes oben)
  loaded: false
}

const mounted = new Map() // id → { node, body, widget }

/* ------------------------------------------------------------ sichern */

let saveTimer = null

function save () {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(persist, 400)
}

function persist () {
  clearTimeout(saveTimer)
  saveTimer = null
  const data = { windows: desktop.windows.map(({ id, kind, x, y, w, h, snap }) => ({ id, kind, x, y, w, h, snap: snap || null })) }
  api.setDesktop(data).catch((err) => api.log(`desktop speichern FEHLER: ${err.message}`))
}

/** Beim Schliessen der App: gebündeltes Sichern sofort schicken. */
export function flushDesktop () {
  if (saveTimer) persist()
}

/* ------------------------------------------------------------ fläche */

const area = () => $('hub-desktop')
const size = () => ({ W: area().clientWidth, H: area().clientHeight })

/** Anteile → Pixel; eingerastete Fenster halten GAP zueinander und zum Rand. */
function toPixels (win) {
  const { W, H } = size()
  const half = GAP / 2
  let left = win.x * W
  let top = win.y * H
  let width = win.w * W
  let height = win.h * H
  if (win.snap) {
    left += win.x === 0 ? GAP : half
    top += win.y === 0 ? GAP : half
    width -= (win.x === 0 ? GAP : half) + (win.x + win.w >= 0.999 ? GAP : half)
    height -= (win.y === 0 ? GAP : half) + (win.y + win.h >= 0.999 ? GAP : half)
  }
  return { left, top, width: Math.max(MIN_W, width), height: Math.max(MIN_H, height) }
}

function place (win) {
  const m = mounted.get(win.id)
  if (!m) return
  const { left, top, width, height } = toPixels(win)
  Object.assign(m.node.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` })
  m.node.classList.toggle('snapped', !!win.snap)
}

function restack () {
  desktop.windows.forEach((win, i) => {
    const m = mounted.get(win.id)
    if (m) {
      m.node.style.zIndex = String(10 + i)
      m.node.classList.toggle('front', i === desktop.windows.length - 1)
    }
  })
}

function focus (win) {
  const i = desktop.windows.indexOf(win)
  if (i < 0 || i === desktop.windows.length - 1) return
  desktop.windows.splice(i, 1)
  desktop.windows.push(win)
  restack()
  save()
}

function snapTo (win, snapId) {
  const s = SNAPS.find((x) => x.id === snapId)
  if (!s) return
  const m = mounted.get(win.id)
  m?.node.classList.add('animating')
  ;[win.x, win.y, win.w, win.h] = s.r
  win.snap = s.id
  place(win)
  setTimeout(() => m?.node.classList.remove('animating'), 320)
  focus(win)
  save()
}

/* ------------------------------------------------ automatisch anordnen */

// Eingerastete Fenster bilden Spalten. Zieht man ein Fenster an den Rand,
// wird es eine neue Spalte auf dieser Seite (in einer Ecke: oben/unten in die
// Randspalte) und die übrigen rücken zusammen, statt überdeckt zu werden.
// Über das Raster-Menü bleibt jede Position von Hand wählbar.

const isTiled = (win) => !!win.snap && win.snap !== 'full'

/** Wohin rutscht ein Fenster beim Ablegen am Rand: Seite und – in Ecken – oben/unten. */
const DROPS = {
  left: { side: 'left' },
  right: { side: 'right' },
  'q-tl': { side: 'left', pos: 'top' },
  'q-bl': { side: 'left', pos: 'bottom' },
  'q-tr': { side: 'right', pos: 'top' },
  'q-br': { side: 'right', pos: 'bottom' }
}

/** Eingerastete Fenster als Spalten: links nach rechts, darin oben nach unten. */
function columnsOf (wins) {
  const cols = []
  for (const win of [...wins].sort((a, b) => a.x - b.x || a.y - b.y)) {
    const col = cols.find((c) => Math.abs(c.x - win.x) < 0.02)
    if (col) {
      col.wins.push(win)
      col.w = Math.max(col.w, win.w)
    } else cols.push({ x: win.x, w: win.w, wins: [win] })
  }
  return cols
}

/** Spalten auf die ganze Breite verteilen; eine neue Spalte bekommt ihren gerechten Anteil. → Map Fenster → [x, y, w, h] */
function layoutColumns (cols) {
  const max = Math.max(2, Math.floor(size().W / COL_MIN))
  const fresh = cols.find((c) => c.fresh)
  // Zu viele Spalten: am anderen Ende der neuen Spalte rücken zwei zusammen.
  while (cols.length > max) {
    const i = fresh && cols[0] === fresh ? cols.length - 2 : 0
    const [a, b] = [cols[i], cols[i + 1]]
    cols.splice(i, 2, { w: a.w + b.w, wins: [...a.wins, ...b.wins] })
  }
  const share = fresh ? 1 / cols.length : 0
  const rest = cols.filter((c) => c !== fresh).reduce((sum, c) => sum + c.w, 0) || 1
  const rects = new Map()
  let x = 0
  cols.forEach((c, i) => {
    const w = i === cols.length - 1 ? 1 - x : c === fresh ? share : (c.w / rest) * (1 - share)
    c.wins.forEach((win, j) => rects.set(win, [x, j / c.wins.length, w, 1 / c.wins.length]))
    x += w
  })
  return rects
}

/** Anordnung, wenn win an dieser Einrast-Stelle abgelegt wird – null, wenn es nichts anzuordnen gibt. */
function dropPlan (win, snapId) {
  const drop = DROPS[snapId]
  const others = desktop.windows.filter((w) => w !== win && isTiled(w))
  if (!drop || !others.length) return null
  const cols = columnsOf(others)
  const left = drop.side === 'left'
  const edge = left ? cols[0] : cols[cols.length - 1]
  const touches = left ? edge.x < 0.02 : edge.x + edge.w > 0.98
  if (drop.pos && touches) {
    if (drop.pos === 'top') edge.wins.unshift(win)
    else edge.wins.push(win)
  } else {
    const col = { w: 0, wins: [win], fresh: true }
    if (left) cols.unshift(col)
    else cols.push(col)
  }
  return layoutColumns(cols)
}

function applyLayout (rects) {
  for (const [win, [x, y, w, h]] of rects) {
    const m = mounted.get(win.id)
    m?.node.classList.add('animating')
    Object.assign(win, { x, y, w, h, snap: TILE })
    place(win)
    setTimeout(() => m?.node.classList.remove('animating'), 320)
  }
  save()
}

/** Lücke schliessen: die eingerasteten Fenster füllen wieder die ganze Fläche. */
function retile () {
  const tiled = desktop.windows.filter(isTiled)
  if (tiled.length) applyLayout(layoutColumns(columnsOf(tiled)))
}

/* --------------------------------------------------------- fenster */

function openWindow (kind) {
  const existing = desktop.windows.find((w) => w.kind === kind)
  if (existing) {
    focus(existing)
    mounted.get(existing.id)?.node.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.015)' }, { transform: 'scale(1)' }], { duration: 260 })
    return
  }
  // Neues Fenster: sind alle anderen eingerastet, als Spalte rechts daneben – sonst leicht versetzt in die Mitte.
  const offset = (desktop.windows.length % 5) * 0.03
  const win = { id: `${kind}-${Date.now().toString(36)}`, kind, x: 0.18 + offset, y: 0.1 + offset, w: 0.42, h: 0.62, snap: null }
  const tileIn = desktop.windows.length && desktop.windows.every(isTiled)
  desktop.windows.push(win)
  mount(win)
  restack()
  if (tileIn) applyLayout(dropPlan(win, 'right'))
  else save()
}

function closeWindow (win) {
  const m = mounted.get(win.id)
  desktop.windows = desktop.windows.filter((w) => w !== win)
  mounted.delete(win.id)
  m?.widget.destroy?.()
  if (m) {
    m.node.classList.add('closing')
    m.node.addEventListener('animationend', () => m.node.remove(), { once: true })
    setTimeout(() => m.node.remove(), 300)
  }
  renderEmpty()
  if (isTiled(win)) retile()
  else save()
}

function mount (win) {
  const def = WIDGETS[win.kind]
  if (!def) return
  const node = el('section', 'dw')
  node.dataset.kind = win.kind
  node.setAttribute('aria-label', def.title)

  const head = el('header', 'dw-head')
  head.title = 'Ziehen: verschieben · Doppelklick: ganze Fläche · Rechtsklick: einrasten'
  const title = el('div', 'dw-title')
  title.append(icon(def.icon), el('span', null, def.title))
  const tools = el('div', 'dw-tools')
  const snapBtn = el('button', 'dw-btn')
  snapBtn.type = 'button'
  snapBtn.title = 'Einrasten: Hälfte, Drittel, Viertel …'
  snapBtn.setAttribute('aria-label', 'Einrasten')
  snapBtn.appendChild(icon(GRID_ICON))
  snapBtn.addEventListener('click', () => openSnapMenu(win, snapBtn))
  const close = el('button', 'dw-btn dw-close')
  close.type = 'button'
  close.title = 'Fenster schliessen'
  close.setAttribute('aria-label', 'Schliessen')
  close.appendChild(icon(ICONS.x))
  close.addEventListener('click', () => closeWindow(win))
  tools.append(snapBtn, close)
  head.append(title, el('div', 'dw-head-extra'), tools)

  const body = el('div', 'dw-body')
  node.append(head, body)
  for (const edge of ['e', 's', 'se', 'w', 'sw']) {
    const grip = el('span', `dw-resize ${edge}`)
    grip.addEventListener('pointerdown', (e) => startResize(e, win, edge))
    node.appendChild(grip)
  }

  node.addEventListener('pointerdown', () => focus(win), true)
  head.addEventListener('pointerdown', (e) => startMove(e, win))
  head.addEventListener('dblclick', (e) => {
    if (e.target.closest('button')) return
    if (win.snap === 'full' && win.prev) restore(win)
    else { win.prev = { x: win.x, y: win.y, w: win.w, h: win.h, snap: win.snap }; snapTo(win, 'full') }
  })
  head.addEventListener('contextmenu', (e) => {
    e.preventDefault()
    e.stopPropagation()
    openSnapMenu(win, null, e.clientX, e.clientY)
  })

  area().appendChild(node)
  const widget = def.create(body, head.querySelector('.dw-head-extra'))
  mounted.set(win.id, { node, body, widget })
  place(win)
  renderEmpty()
}

function restore (win) {
  const p = win.prev
  win.prev = null
  const m = mounted.get(win.id)
  m?.node.classList.add('animating')
  Object.assign(win, p)
  place(win)
  setTimeout(() => m?.node.classList.remove('animating'), 320)
  save()
}

/* ------------------------------------------------------- einrast-menü */

function snapPreview (s) {
  const box = el('span', 'snap-preview')
  const fill = el('span', 'snap-fill')
  const [x, y, w, h] = s.r
  Object.assign(fill.style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` })
  box.appendChild(fill)
  return box
}

function openSnapMenu (win, anchor, x, y) {
  const menu = el('div', 'snap-menu')
  let group = null
  let row = null
  for (const s of SNAPS) {
    if (s.group !== group) {
      group = s.group
      menu.appendChild(menuHead(group))
      row = el('div', 'snap-row')
      menu.appendChild(row)
    }
    const btn = el('button', `snap-btn${win.snap === s.id ? ' on' : ''}`)
    btn.type = 'button'
    btn.title = s.label
    btn.setAttribute('aria-label', s.label)
    btn.appendChild(snapPreview(s))
    btn.addEventListener('click', () => { closePopover(); snapTo(win, s.id) })
    row.appendChild(btn)
  }
  if (win.snap) {
    menu.appendChild(menuItem('Frei schweben lassen', () => {
      win.snap = null
      win.x = Math.min(win.x + 0.03, 0.6)
      win.y = Math.min(win.y + 0.03, 0.6)
      win.w = Math.min(win.w, 0.6)
      win.h = Math.min(win.h, 0.7)
      place(win)
      save()
    }))
  }
  openPopover(menu, anchor ? { anchor, align: 'right', className: 'snap-pop' } : { x, y, className: 'snap-pop' })
}

/* ------------------------------------------------------ ziehen & grösse */

/** Wohin rastet ein Fenster ein, wenn es hier losgelassen wird? Wie bei Windows: Ränder und Ecken. */
function edgeSnap (px, py) {
  const r = area().getBoundingClientRect()
  const left = px - r.left < EDGE
  const right = r.right - px < EDGE
  const top = py - r.top < EDGE
  const bottom = r.bottom - py < EDGE
  if (left && top) return 'q-tl'
  if (right && top) return 'q-tr'
  if (left && bottom) return 'q-bl'
  if (right && bottom) return 'q-br'
  if (left) return 'left'
  if (right) return 'right'
  if (top) return 'full'
  return null
}

function showGhost (snapId, win) {
  let ghost = area().querySelector('.dw-ghost')
  if (!snapId) {
    ghost?.remove()
    return
  }
  if (!ghost) {
    ghost = el('div', 'dw-ghost')
    area().appendChild(ghost)
  }
  const r = dropPlan(win, snapId)?.get(win) || SNAPS.find((x) => x.id === snapId).r
  const { left, top, width, height } = toPixels({ x: r[0], y: r[1], w: r[2], h: r[3], snap: snapId })
  Object.assign(ghost.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` })
}

function startMove (e, win) {
  if (e.button !== 0 || e.target.closest('button, input, select, textarea')) return
  e.preventDefault()
  const m = mounted.get(win.id)
  const { W, H } = size()
  const startPx = toPixels(win)
  // Ein eingerastetes Fenster löst sich beim Ziehen und nimmt seine frühere Grösse an.
  const fromSnap = !!win.snap
  const wasTiled = isTiled(win)
  const freeW = fromSnap ? (win.prev?.w && !win.prev.snap ? win.prev.w : Math.min(win.w, 0.45)) : win.w
  const freeH = fromSnap ? (win.prev?.h && !win.prev.snap ? win.prev.h : Math.min(win.h, 0.65)) : win.h
  const grabX = fromSnap ? (freeW * W) * ((e.clientX - startPx.left - area().getBoundingClientRect().left) / startPx.width) : e.clientX - area().getBoundingClientRect().left - startPx.left
  const grabY = e.clientY - area().getBoundingClientRect().top - startPx.top
  let target = null
  let moved = false

  const move = (ev) => {
    if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return
    if (!moved) {
      moved = true
      if (fromSnap) {
        win.snap = null
        win.w = freeW
        win.h = freeH
      }
      // Sobald es herausgezogen ist, rücken die übrigen eingerasteten Fenster nach.
      if (wasTiled) retile()
      m.node.classList.add('dragging')
    }
    const r = area().getBoundingClientRect()
    const x = Math.min(Math.max(ev.clientX - r.left - grabX, -win.w * W + 80), W - 80)
    const y = Math.min(Math.max(ev.clientY - r.top - grabY, 0), H - 40)
    win.x = x / W
    win.y = y / H
    place(win)
    target = edgeSnap(ev.clientX, ev.clientY)
    showGhost(target, win)
  }
  const up = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    m.node.classList.remove('dragging')
    showGhost(null)
    if (!moved) return
    if (target) {
      win.prev = { x: win.x, y: win.y, w: win.w, h: win.h, snap: null }
      const plan = dropPlan(win, target)
      if (plan) {
        applyLayout(plan)
        focus(win)
      } else snapTo(win, target)
    } else save()
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}

function startResize (e, win, edge) {
  if (e.button !== 0) return
  e.preventDefault()
  e.stopPropagation()
  const m = mounted.get(win.id)
  const { W, H } = size()
  const start = toPixels(win)
  win.snap = null
  m.node.classList.add('resizing')
  const move = (ev) => {
    const dx = ev.clientX - e.clientX
    const dy = ev.clientY - e.clientY
    let { left, top, width, height } = start
    if (edge.includes('e')) width = Math.max(MIN_W, start.width + dx)
    if (edge.includes('s')) height = Math.max(MIN_H, start.height + dy)
    if (edge.includes('w')) {
      width = Math.max(MIN_W, start.width - dx)
      left = start.left + start.width - width
    }
    win.x = left / W
    win.y = top / H
    win.w = width / W
    win.h = height / H
    place(win)
  }
  const up = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    m.node.classList.remove('resizing')
    save()
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}

/* ----------------------------------------------------- rechtsklick */

function openDesktopMenu (x, y) {
  const menu = el('div')
  menu.appendChild(menuHead('Fenster öffnen'))
  for (const [kind, def] of Object.entries(WIDGETS)) {
    const open = desktop.windows.some((w) => w.kind === kind)
    menu.appendChild(menuItem(def.title, () => openWindow(kind), { mark: open ? '✓' : '', hint: def.hint }))
  }
  if (desktop.windows.length > 1) {
    menu.appendChild(el('div', 'menu-sep'))
    menu.appendChild(menuItem('Alle nebeneinander anordnen', arrangeAll))
  }
  if (desktop.windows.length) {
    menu.appendChild(menuItem('Alle Fenster schliessen', () => [...desktop.windows].forEach(closeWindow)))
  }
  openPopover(menu, { x, y })
}

/** Alle offenen Fenster in Spalten nebeneinander (bis drei), sonst als Raster. */
function arrangeAll () {
  const n = desktop.windows.length
  const cols = n <= 3 ? n : Math.ceil(n / 2)
  const rows = n <= 3 ? 1 : 2
  desktop.windows.forEach((win, i) => {
    const m = mounted.get(win.id)
    m?.node.classList.add('animating')
    win.x = (i % cols) / cols
    win.y = Math.floor(i / cols) / rows
    win.w = 1 / cols
    win.h = 1 / rows
    win.snap = 'grid'
    place(win)
    setTimeout(() => m?.node.classList.remove('animating'), 320)
  })
  save()
}

function renderEmpty () {
  let hint = area().querySelector('.dw-empty')
  if (desktop.windows.length) {
    hint?.remove()
    return
  }
  if (hint) return
  hint = el('div', 'dw-empty')
  hint.append(el('strong', null, 'Dein Desktop'), el('span', null, 'Rechtsklick auf die freie Fläche öffnet Fenster: Kalender, Tickets, Todos, Termine, Deine Aufgaben. Ziehen verschiebt, an den Rand ziehen rastet ein.'))
  area().appendChild(hint)
}

/* ------------------------------------------------------------ start */

async function load () {
  try {
    const saved = await api.getDesktop()
    const list = Array.isArray(saved?.windows) ? saved.windows : []
    desktop.windows = list.filter((w) => WIDGETS[w.kind]).map((w) => ({
      id: String(w.id || `${w.kind}-${Math.random().toString(36).slice(2)}`),
      kind: w.kind,
      x: clamp01(w.x, 0.1),
      y: clamp01(w.y, 0.1),
      w: Math.min(1, Math.max(0.1, Number(w.w) || 0.4)),
      h: Math.min(1, Math.max(0.1, Number(w.h) || 0.6)),
      snap: typeof w.snap === 'string' ? w.snap : null
    }))
  } catch (err) {
    api.log(`desktop laden FEHLER: ${err.message}`)
  }
  desktop.loaded = true
  for (const win of desktop.windows) mount(win)
  restack()
  renderEmpty()
}

const clamp01 = (v, fallback) => Math.min(0.95, Math.max(-0.5, Number.isFinite(Number(v)) ? Number(v) : fallback))

export function initDesktop () {
  const surface = area()
  surface.addEventListener('contextmenu', (e) => {
    if (e.target !== surface && !e.target.classList.contains('dw-empty') && !e.target.closest('.dw-empty')) return
    e.preventDefault()
    openDesktopMenu(e.clientX, e.clientY)
  })
  // Fläche ändert die Grösse (Fenster, Maximieren): Fenster nachziehen – sie stehen als Anteile.
  new ResizeObserver(() => desktop.windows.forEach(place)).observe(surface)

  const show = () => {
    if (!desktop.loaded) load()
    for (const m of mounted.values()) m.widget.show?.()
  }
  onTab((tab) => { if (tab === 'desktop') show() })
  if (currentTab() === 'desktop') show()
}
