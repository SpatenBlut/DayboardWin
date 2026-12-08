// Kleine Helfer für DOM, Datum und Format.

import { t, locale } from './i18n.js'

export const $ = (id) => document.getElementById(id)

export function el (tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  return node
}

/**
 * SVG-Symbol aus einem Literal dieses Projekts. Die einzige innerHTML-Stelle
 * der Oberfläche – darum NIE mit Text aus Jira, Kalender oder Eingaben aufrufen.
 * Die Prüfung fängt den offensichtlichsten Fehlgebrauch ab.
 */
export function icon (markup) {
  if (typeof markup !== 'string' || !markup.trimStart().startsWith('<svg')) throw new Error('icon(): nur SVG-Literale erlaubt')
  const wrap = document.createElement('span')
  wrap.innerHTML = markup
  return wrap.firstElementChild
}

export const ICONS = {
  plus: '<svg width="9" height="9" viewBox="0 0 9 9" aria-hidden="true"><path d="M4.5 .8v7.4M.8 4.5h7.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" fill="none"/></svg>',
  x: '<svg width="9" height="9" viewBox="0 0 9 9" aria-hidden="true"><path d="M1.2 1.2l6.6 6.6M7.8 1.2L1.2 7.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" fill="none"/></svg>',
  check: '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M1.8 5.2l2.2 2.2 4.2-4.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>',
  user: '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="3.2" r="2" stroke="currentColor" stroke-width="1.2" fill="none"/><path d="M1.2 9.2c.5-1.9 2-2.9 3.8-2.9s3.3 1 3.8 2.9" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" fill="none"/></svg>',
  bubble: '<svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 2.5h8a1 1 0 0 1 1 1v4.2a1 1 0 0 1-1 1H6l-2.6 2V8.7H2a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1z" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linejoin="round"/></svg>',
  bang: '<svg width="8" height="9" viewBox="0 0 8 9" aria-hidden="true"><path d="M4 1v4.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="4" cy="7.8" r="0.95" fill="currentColor"/></svg>',
  hourglass: '<svg width="9" height="10" viewBox="0 0 9 10" aria-hidden="true"><path d="M1.5 1h6M1.5 9h6M2.2 1c0 2.4 4.6 2.6 4.6 4s-4.6 1.6-4.6 4M6.8 1c0 2.4-4.6 2.6-4.6 4s4.6 1.6 4.6 4" stroke="currentColor" stroke-width="1.2" fill="none" stroke-linecap="round"/></svg>',
  lock: '<svg width="10" height="12" viewBox="0 0 10 12" aria-hidden="true"><rect x="1" y="5" width="8" height="6" rx="1.5" fill="currentColor"/><path d="M3 5V3.5a2 2 0 0 1 4 0V5" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>',
  grip: '<svg width="8" height="12" viewBox="0 0 8 12" aria-hidden="true"><g fill="currentColor"><circle cx="2" cy="2" r="1.1"/><circle cx="6" cy="2" r="1.1"/><circle cx="2" cy="6" r="1.1"/><circle cx="6" cy="6" r="1.1"/><circle cx="2" cy="10" r="1.1"/><circle cx="6" cy="10" r="1.1"/></g></svg>',
  up: '<svg width="9" height="9" viewBox="0 0 9 9" aria-hidden="true"><path d="M1.5 6l3-3 3 3" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  down: '<svg width="9" height="9" viewBox="0 0 9 9" aria-hidden="true"><path d="M1.5 3l3 3 3-3" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  restore: '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="0.5" y="2.5" width="7" height="7" rx="1" fill="none" stroke="currentColor" stroke-width="1"/><path d="M2.5 2.5V1.5a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-1" fill="none" stroke="currentColor" stroke-width="1"/></svg>',
  maximize: '<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="0.5" y="0.5" width="9" height="9" rx="1" fill="none" stroke="currentColor" stroke-width="1"/></svg>'
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i
export const validColor = (value, fallback = '#8b909b') => (HEX_COLOR.test(value || '') ? value : fallback)

export const fmtTime = (d) => d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })
export const fmtShortDate = (d) => d.toLocaleDateString(locale(), { day: '2-digit', month: '2-digit' })

export function startOfDay (d) {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}

/** Gleiche Uhrzeit n Tage später. Nicht mit 24 h rechnen: Bei der Zeitumstellung hat ein Tag 23 oder 25 Stunden. */
export function addDays (date, days) {
  const d = new Date(date)
  d.setDate(d.getDate() + days)
  return d
}

/** Montag 00:00 der Woche, in der date liegt. */
export function mondayOf (date) {
  const d = startOfDay(date)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return d
}

export function dayLabel (date) {
  const diff = Math.round((startOfDay(date) - startOfDay(new Date())) / 864e5)
  const name = date.toLocaleDateString(locale(), { weekday: 'long', day: '2-digit', month: 'short' })
  if (diff === 0) return t('Heute · {name}', { name })
  if (diff === 1) return t('Morgen · {name}', { name })
  return name
}

const relativeFmt = new Intl.RelativeTimeFormat(locale(), { numeric: 'always', style: 'short' })
const RELATIVE_UNITS = [
  ['year', 31_536_000], ['month', 2_592_000], ['week', 604_800],
  ['day', 86_400], ['hour', 3600], ['minute', 60]
]

/** „vor 3 Std.“, „vor 5 Tg.“ */
export function relativeTime (date) {
  const seconds = (date.getTime() - Date.now()) / 1000
  const abs = Math.abs(seconds)
  if (abs < 60) return t('gerade eben')
  for (const [unit, size] of RELATIVE_UNITS) {
    if (abs >= size) return relativeFmt.format(Math.round(seconds / size), unit)
  }
  return ''
}

export const clamp = (value, min, max, fallback) => {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.min(Math.max(Math.round(n), min), max) : fallback
}

/**
 * Box an die richtige Stelle ziehen: sie hängt am Mauszeiger, die anderen
 * gleiten zur Seite. Beim Loslassen erhält onDrop die Boxen in neuer Reihenfolge.
 * Gezogen wird nur ausserhalb von Knöpfen und Eingabefeldern.
 */
let dragBusy = false

export function startRowDrag (e, row, container, onDrop) {
  if (e.button !== 0 || e.target.closest('button, input, select, textarea, label')) return
  // Noch ein Zug unterwegs (Loslassen läuft aus)? Dann nicht doppelt starten.
  if (dragBusy) return
  dragBusy = true
  e.preventDefault()
  const pointerId = e.pointerId
  const startY = e.clientY
  const homeTop = row.offsetTop
  let active = false
  let frame = 0
  let lastY = startY
  let done = false

  const follow = (y) => {
    row.style.transform = `translateY(${homeTop + (y - startY) - row.offsetTop}px) scale(1.02)`
  }

  const update = () => {
    frame = 0
    follow(lastY)

    // Neue Stelle = Anzahl anderer Boxen, deren Mitte über der gezogenen liegt.
    const rows = [...container.children]
    const others = rows.filter((r) => r !== row)
    const center = homeTop + (lastY - startY) + row.offsetHeight / 2
    const index = others.filter((r) => r.offsetTop + r.offsetHeight / 2 < center).length
    if (index === rows.indexOf(row)) return

    const before = new Map(others.map((r) => [r, r.getBoundingClientRect().top]))
    container.insertBefore(row, others[index] || null)
    for (const r of others) {
      const shift = before.get(r) - r.getBoundingClientRect().top
      if (!shift) continue
      r.style.transition = 'none'
      r.style.transform = `translateY(${shift}px)`
      r.getBoundingClientRect()
      r.style.transition = 'transform 0.3s var(--spring)'
      r.style.transform = ''
    }
    follow(lastY)
  }

  const onMove = (ev) => {
    if (ev.pointerId !== pointerId) return
    lastY = ev.clientY
    if (!active) {
      if (Math.abs(lastY - startY) < 4) return
      active = true
      row.classList.add('dragging')
    }
    // Pro Bild einmal rechnen, auch wenn die Maus schneller Ereignisse schickt.
    if (!frame) frame = requestAnimationFrame(update)
  }

  // Loslassen, Abbruch, verlorener Zeiger oder Fensterwechsel beenden den Zug – egal wo.
  const finish = () => {
    window.removeEventListener('pointermove', onMove, true)
    window.removeEventListener('pointerup', onUp, true)
    window.removeEventListener('pointercancel', onUp, true)
    window.removeEventListener('blur', onUp)
    container.removeEventListener('lostpointercapture', onUp)
    cancelAnimationFrame(frame)
    try { container.releasePointerCapture(pointerId) } catch { /* war nicht gesetzt */ }
  }

  function onUp () {
    if (done) return
    done = true
    finish()
    if (!active) { dragBusy = false; return }
    update()
    row.classList.remove('dragging')
    row.classList.add('settling')
    row.style.transform = ''
    setTimeout(() => {
      dragBusy = false
      onDrop([...container.children])
    }, 280)
  }

  // Der Zeiger hängt am Container, nicht an der Zeile: Beim Umsortieren wandert die
  // Zeile im DOM, und der Zeiger würde sonst mitten im Zug losgelassen.
  try { container.setPointerCapture(pointerId) } catch { /* ohne Capture geht es auch */ }
  window.addEventListener('pointermove', onMove, true)
  window.addEventListener('pointerup', onUp, true)
  window.addEventListener('pointercancel', onUp, true)
  window.addEventListener('blur', onUp)
  container.addEventListener('lostpointercapture', onUp)
}

/**
 * Textfeld wächst mit dem Text bis zur doppelten Grundhöhe (rows), danach scrollt es.
 * Gibt die Messung zurück, für Text, der per Code ins Feld kommt.
 */
export function growToDouble (area) {
  const fit = () => {
    if (!area.isConnected) return
    area.style.height = 'auto'
    const base = area.offsetHeight
    if (!base) return
    const needed = area.scrollHeight + base - area.clientHeight
    area.style.height = `${Math.min(needed, base * 2)}px`
    area.style.overflowY = needed > base * 2 ? 'auto' : 'hidden'
  }
  area.addEventListener('input', fit)
  requestAnimationFrame(fit)
  return fit
}
