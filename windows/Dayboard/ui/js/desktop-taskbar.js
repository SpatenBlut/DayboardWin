// Taskleiste des Desktops (desktop.js) wie bei Windows 11: unten über die ganze
// Breite, Milchglas, die Symbole in der Mitte. Vorne in der Mitte der Start-Knopf
// (alle Fenster als Raster, Anordnung, Fokus-Modus, alle schliessen), links der
// Schalter „Automatisch anordnen“, rechts Fokus-Modus, Uhrzeit und Datum und ganz
// aussen der schmale Streifen „Desktop anzeigen“.
//
// Jede Fensterart ist angeheftet (Reihenfolge wie in WIDGETS). Klick: geschlossen →
// öffnen, vorne → minimieren, sonst → nach vorne holen. Rechtsklick: Menü mit
// Minimieren, Maximieren, Einrasten und Schliessen. Strich unter offenen Fenstern,
// breiter Akzentstrich unter dem aktiven, gedimmter Punkt unter minimierten.

import { el, icon, fmtTime } from './util.js'
import { t, locale } from './i18n.js'
import { openPopover, closePopover, menuItem, menuHead } from './popover.js'
import { WIDGETS } from './desktop-widgets.js'
import {
  windowsList, activeWindow, windowByKind, openWindow, closeWindow, closeAll, minimizeWindow,
  activateWindow, toggleMaximize, snapGrid, floatWindow, makeMain, layoutMode, toggleLayout,
  toggleShowDesktop, onDesktopChange, appIconOf, windowTitle, openDesktopMenu
} from './desktop.js'
import { toggleFocus, isFocus, onFocusChange } from './desktop-focus.js'

const START_ICON = '<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" fill="currentColor"><rect x="1.5" y="1.5" width="7.6" height="7.6" rx="2"/><rect x="10.9" y="1.5" width="7.6" height="7.6" rx="2" opacity=".78"/><rect x="1.5" y="10.9" width="7.6" height="7.6" rx="2" opacity=".78"/><rect x="10.9" y="10.9" width="7.6" height="7.6" rx="2" opacity=".56"/></svg>'
const TILES_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><rect x="1.8" y="2.2" width="6.6" height="11.6" rx="1.6"/><rect x="10" y="2.2" width="4.2" height="5.2" rx="1.3"/><rect x="10" y="8.6" width="4.2" height="5.2" rx="1.3"/></svg>'
const FOCUS_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2 5.6V3.3C2 2.6 2.6 2 3.3 2h2.3M10.4 2h2.3c.7 0 1.3.6 1.3 1.3v2.3M14 10.4v2.3c0 .7-.6 1.3-1.3 1.3h-2.3M5.6 14H3.3C2.6 14 2 13.4 2 12.7v-2.3"/><circle cx="8" cy="8" r="1.9"/></svg>'
const CLOSE_ALL_ICON = '<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>'

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi))

let bar = null
let center = null
let layoutBtn = null
let focusBtn = null
let clockBtn = null
let clockTime = null
let clockDate = null
const apps = new Map() // Fensterart → Knopf
let tip = null
let tipTimer = 0

export function initTaskbar (surface) {
  if (bar || !surface) return
  bar = el('div', 'tb-bar')
  bar.setAttribute('role', 'toolbar')
  bar.setAttribute('aria-label', t('Taskleiste'))

  // Links: automatische Anordnung als Schalter
  const side = el('div', 'tb-side')
  layoutBtn = el('button', 'tb-layout')
  layoutBtn.type = 'button'
  layoutBtn.setAttribute('role', 'switch')
  layoutBtn.append(icon(TILES_ICON), el('span', 'tb-layout-text', t('Automatisch anordnen')), el('span', 'tb-switch'))
  layoutBtn.addEventListener('click', () => toggleLayout())
  side.appendChild(layoutBtn)

  // Mitte: Start und die Fenster
  center = el('div', 'tb-center')
  const start = el('button', 'tb-start')
  start.type = 'button'
  start.title = t('Start – alle Fenster')
  start.setAttribute('aria-label', 'Start')
  start.appendChild(icon(START_ICON))
  start.addEventListener('click', () => openStart(start))
  const list = el('div', 'tb-apps')
  for (const [kind, def] of Object.entries(WIDGETS)) {
    const btn = el('button', 'tb-app')
    btn.type = 'button'
    btn.dataset.kind = kind
    btn.setAttribute('aria-label', def.title)
    btn.append(appIconOf(kind, 'tb-icon'), el('span', 'tb-ind'))
    btn.addEventListener('click', () => {
      hideTip()
      onAppClick(kind)
    })
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      e.stopPropagation()
      openAppMenu(kind, btn)
    })
    btn.addEventListener('pointerenter', () => showTip(btn, kind))
    btn.addEventListener('pointerleave', hideTip)
    btn.addEventListener('pointerdown', hideTip)
    apps.set(kind, btn)
    list.appendChild(btn)
  }
  center.append(start, list)

  // Rechts: Fokus-Modus, Uhr, Desktop anzeigen
  const tray = el('div', 'tb-tray')
  focusBtn = el('button', 'tb-tray-btn tb-focus')
  focusBtn.type = 'button'
  focusBtn.append(icon(FOCUS_ICON), el('span', 'tb-focus-text', t('Fokus')))
  focusBtn.addEventListener('click', () => toggleFocus())
  clockBtn = el('button', 'tb-clock')
  clockBtn.type = 'button'
  clockTime = el('span', 'tb-time')
  clockDate = el('span', 'tb-date')
  clockBtn.append(clockTime, clockDate)
  clockBtn.addEventListener('click', () => { if (WIDGETS.calendar) openWindow('calendar') })
  const peek = el('button', 'tb-peek')
  peek.type = 'button'
  peek.title = t('Desktop anzeigen')
  peek.setAttribute('aria-label', t('Desktop anzeigen'))
  peek.addEventListener('click', () => toggleShowDesktop())
  tray.append(focusBtn, clockBtn, peek)

  bar.append(side, center, tray)
  surface.appendChild(bar)

  // Rechtsklick auf die freie Leiste: dasselbe Menü wie auf dem Desktop.
  bar.addEventListener('contextmenu', (e) => {
    if (e.target.closest('.tb-app')) return
    e.preventDefault()
    openDesktopMenu(e.clientX, e.clientY)
  })

  onDesktopChange(render)
  onFocusChange(render)
  render()
  tickClock()
  setInterval(tickClock, 10_000)
}

/** Klick auf ein Symbol: öffnen, nach vorne holen oder – wenn schon vorne – minimieren. */
function onAppClick (kind) {
  const win = windowByKind(kind)
  if (!win) openWindow(kind)
  else if (!win.min && win === activeWindow()) minimizeWindow(win)
  else activateWindow(win)
}

function render () {
  if (!bar) return
  const active = activeWindow()
  for (const [kind, btn] of apps) {
    const win = windowByKind(kind)
    const isActive = !!win && win === active
    btn.classList.toggle('open', !!win)
    btn.classList.toggle('active', isActive)
    btn.classList.toggle('min', !!win?.min)
    btn.setAttribute('aria-pressed', String(isActive))
    const title = win ? windowTitle(win) : WIDGETS[kind]?.title || kind
    btn.setAttribute('aria-label', win ? (win.min ? t('{title} (minimiert)', { title }) : title) : t('{title} öffnen', { title }))
  }
  const auto = layoutMode() === 'auto'
  layoutBtn.classList.toggle('on', auto)
  layoutBtn.setAttribute('aria-checked', String(auto))
  layoutBtn.title = auto
    ? t('Fenster werden automatisch nebeneinander angeordnet – klicken zum freien Anordnen')
    : t('Alle Fenster automatisch nebeneinander anordnen')
  const focus = isFocus()
  focusBtn.classList.toggle('on', focus)
  focusBtn.setAttribute('aria-pressed', String(focus))
  focusBtn.title = focus
    ? t('Fokus-Modus beenden (Strg+Umschalt+F)')
    : t('Fokus-Modus: ganzer Bildschirm, Alt+Tab wechselt zwischen den Fenstern (Strg+Umschalt+F)')
}

function tickClock () {
  if (!clockBtn) return
  const now = new Date()
  clockTime.textContent = fmtTime(now)
  clockDate.textContent = now.toLocaleDateString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric' })
  const long = now.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  clockBtn.title = WIDGETS.calendar ? t('{date} · Klick öffnet den Kalender', { date: long }) : long
}

/* --------------------------------------------------------------- tooltip */

function showTip (btn, kind) {
  clearTimeout(tipTimer)
  tipTimer = setTimeout(() => {
    if (!btn.isConnected || !btn.matches(':hover')) return
    const def = WIDGETS[kind]
    if (!def) return
    const win = windowByKind(kind)
    hideTip()
    let sub = def.hint ? t('{hint} · öffnen', { hint: def.hint }) : t('Öffnen')
    if (win) sub = win.min ? t('Minimiert · Klick holt es zurück') : win === activeWindow() ? t('Aktiv · Klick minimiert') : t('Geöffnet')
    tip = el('div', 'tb-tip')
    tip.append(el('strong', null, win ? windowTitle(win) : def.title), el('span', null, sub))
    document.body.appendChild(tip)
    const r = btn.getBoundingClientRect()
    tip.style.left = `${clamp(r.left + r.width / 2 - tip.offsetWidth / 2, 6, window.innerWidth - tip.offsetWidth - 6)}px`
    tip.style.top = `${Math.max(6, r.top - tip.offsetHeight - 8)}px`
  }, 380)
}

function hideTip () {
  clearTimeout(tipTimer)
  tip?.remove()
  tip = null
}

/* ------------------------------------------------------------ menüs */

function openAppMenu (kind, anchor) {
  hideTip()
  const def = WIDGETS[kind]
  if (!def) return
  const win = windowByKind(kind)
  const menu = el('div', 'tb-menu')
  menu.appendChild(menuHead(win ? windowTitle(win) : def.title))
  if (!win) {
    menu.appendChild(menuItem(t('Öffnen'), () => openWindow(kind), { hint: def.hint || '' }))
  } else {
    menu.appendChild(menuItem(win.min ? t('Wiederherstellen') : t('In den Vordergrund'), () => activateWindow(win)))
    if (!win.min) menu.appendChild(menuItem(t('Minimieren'), () => minimizeWindow(win)))
    menu.appendChild(menuItem(win.max ? t('Verkleinern') : t('Maximieren'), () => toggleMaximize(win)))
    if (layoutMode() === 'auto') {
      menu.appendChild(menuItem(t('Als Hauptfenster'), () => makeMain(win)))
    } else {
      menu.appendChild(snapGrid(win))
      if (win.snap || win.max) menu.appendChild(menuItem(t('Frei schweben lassen'), () => floatWindow(win)))
    }
    menu.appendChild(el('div', 'menu-sep'))
    menu.appendChild(menuItem(t('Schliessen'), () => closeWindow(win)))
  }
  // popover.js nimmt dem Anker beim Schliessen die Klasse „active“ weg – die zeigt hier
  // aber das aktive Fenster an. Darum danach neu zeichnen.
  openPopover(menu, { anchor, className: 'tb-menu-pop snap-pop', onClose: render })
}

function startAction (markup, label, on, onClick, { toggle = true, disabled = false } = {}) {
  const btn = el('button', `tb-start-act${on ? ' on' : ''}`)
  btn.type = 'button'
  btn.disabled = disabled
  if (toggle) btn.setAttribute('aria-pressed', String(on))
  btn.append(icon(markup), el('span', null, label))
  btn.addEventListener('click', () => {
    closePopover()
    onClick()
  })
  return btn
}

/** Startmenü: alle Fenster als Raster, darunter Anordnung, Fokus-Modus, alle schliessen. */
function openStart (anchor) {
  hideTip()
  const open = windowsList()
  const box = el('div', 'tb-start-menu')
  const head = el('div', 'tb-start-head')
  head.append(el('strong', null, t('Alle Fenster')), el('span', null, open.length ? t('{n} offen', { n: open.length }) : t('keines offen')))

  const grid = el('div', 'tb-start-grid')
  for (const [kind, def] of Object.entries(WIDGETS)) {
    const win = windowByKind(kind)
    const tile = el('button', `tb-start-app${win ? ' open' : ''}`)
    tile.type = 'button'
    tile.title = def.hint ? `${def.title} – ${def.hint}` : def.title
    tile.append(appIconOf(kind, 'tb-start-icon'), el('span', 'tb-start-title', def.title))
    tile.addEventListener('click', () => {
      closePopover()
      const current = windowByKind(kind)
      if (current) activateWindow(current)
      else openWindow(kind)
    })
    grid.appendChild(tile)
  }

  const foot = el('div', 'tb-start-foot')
  foot.append(
    startAction(TILES_ICON, t('Automatisch anordnen'), layoutMode() === 'auto', toggleLayout),
    startAction(FOCUS_ICON, t('Fokus-Modus'), isFocus(), toggleFocus),
    startAction(CLOSE_ALL_ICON, t('Alle schliessen'), false, closeAll, { toggle: false, disabled: !open.length })
  )
  box.append(head, grid, foot)

  const pop = openPopover(box, { anchor, className: 'tb-start-pop' })
  // Wie bei Windows 11: mittig über der Taskleiste statt unter dem Knopf.
  const barBox = bar.getBoundingClientRect()
  const mid = center.getBoundingClientRect()
  pop.style.left = `${clamp(mid.left + mid.width / 2 - pop.offsetWidth / 2, 8, window.innerWidth - pop.offsetWidth - 8)}px`
  pop.style.top = `${Math.max(8, barBox.top - pop.offsetHeight - 10)}px`
  pop.style.setProperty('--origin', 'center bottom')
}
