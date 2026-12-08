// Bewegter Hintergrund für den Stil „Apple Glass“: Licht in den Theme-Farben,
// das wie das Wallpaper hinter dem Acryl liegt – stark verwischt und gedämpft.
//
// Gezeichnet wird in ein kleines Canvas (ein Fünftel der Fenstergrösse) und
// dort weichgezeichnet; das Hochskalieren macht es von selbst weich. So kostet
// ein Bild fast nichts. 30 Bilder pro Sekunde reichen für langsame Bewegung.
// Still, solange das Fenster verborgen oder ein Dialog offen ist.

import { t } from './i18n.js'

export const BACKDROPS = [
  { id: 'aurora', label: t('Nordlicht'), desc: t('Lichtvorhänge, die langsam wehen und schimmern.') },
  { id: 'waves', label: t('Wellen'), desc: t('Weiche Farbwellen, die übereinander gleiten.') },
  { id: 'embers', label: t('Glühwürmchen'), desc: t('Leuchtende Punkte, die aufsteigen und pulsieren.') },
  { id: 'off', label: t('Aus'), desc: t('Nur das Glas – ruhig, ohne Bewegung.') }
]

export const backdropOf = (cfg) => (BACKDROPS.some((b) => b.id === cfg?.backdrop) ? cfg.backdrop : 'aurora')

const SCALE = 5
const FRAME_MS = 1000 / 30

let canvas = null
let sharp = null // Szene scharf gezeichnet, danach weichgezeichnet aufs sichtbare Canvas
let kind = 'off'
let colors = null
let frame = 0
let last = 0
const start = performance.now()
let embers = []

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
// Wird „Bewegung reduzieren“ in Windows umgestellt, sofort anhalten bzw. weiterlaufen.
reducedMotion.addEventListener('change', () => {
  if (kind !== 'off' && !frame) draw(performance.now())
})

/** kind: eine id aus BACKDROPS; 'off' oder ein anderer Stil als Glas räumt ab. */
export function setBackdrop (next) {
  canvas ??= document.getElementById('backdrop')
  if (!canvas) return
  kind = next
  readColors()
  cancelAnimationFrame(frame)
  frame = 0
  last = 0
  canvas.hidden = kind === 'off'
  if (kind === 'off') return
  sharp ??= document.createElement('canvas')
  resize()
  embers = []
  draw(performance.now())
}

function readColors () {
  const css = getComputedStyle(document.documentElement)
  const a = rgb(css.getPropertyValue('--accent'))
  const b = rgb(css.getPropertyValue('--accent-2'))
  colors = { a, b, m: a.map((v, i) => Math.round((v + b[i]) / 2)) }
}

function rgb (hex) {
  const h = hex.trim().replace('#', '')
  const n = parseInt(h.length === 3 ? h.replace(/./g, '$&$&') : h, 16)
  return Number.isNaN(n) ? [128, 128, 160] : [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

const rgba = (c, a) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`

function resize () {
  const w = Math.max(40, Math.ceil(window.innerWidth / SCALE))
  const h = Math.max(30, Math.ceil(window.innerHeight / SCALE))
  if (canvas.width === w && canvas.height === h) return
  canvas.width = sharp.width = w
  canvas.height = sharp.height = h
}

window.addEventListener('resize', () => {
  if (kind === 'off' || !canvas) return
  resize()
  embers = []
  if (!frame) draw(performance.now())
})
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && kind !== 'off' && !frame) draw(performance.now())
})

function draw (now) {
  frame = 0
  if (kind === 'off') return
  const moving = !reducedMotion.matches
  const paused = document.hidden || document.querySelector('.overlay:not([hidden])')
  if (!paused && (now - last >= FRAME_MS || !last)) {
    last = now
    render((now - start) / 1000)
  }
  if (moving && !document.hidden) frame = requestAnimationFrame(draw)
}

function render (t) {
  const w = sharp.width
  const h = sharp.height
  const g = sharp.getContext('2d')
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.globalCompositeOperation = 'source-over'
  g.globalAlpha = 1
  g.clearRect(0, 0, w, h)
  g.globalCompositeOperation = 'lighter'
  if (kind === 'aurora') aurora(g, w, h, t)
  else if (kind === 'waves') waves(g, w, h, t)
  else if (kind === 'embers') fireflies(g, w, h, t)

  const out = canvas.getContext('2d')
  out.clearRect(0, 0, w, h)
  // Etwa so weich wie das Acryl von Windows das Wallpaper verwischt
  out.filter = `blur(${Math.max(4, Math.round(w / 45))}px)`
  out.drawImage(sharp, 0, 0)
  out.filter = 'none'
}

/* ---------------------------------------------------------------- szenen */

/**
 * Langsames „Rauschen“ zwischen −1 und 1: drei Sinus mit irrationalem
 * Verhältnis wiederholen sich praktisch nie – so sieht keine Form zweimal
 * gleich aus.
 */
const drift = (t, seed) =>
  (Math.sin(t * 0.021 + seed) + Math.sin(t * 0.021 * 1.618 + seed * 2.3) * 0.6 + Math.sin(t * 0.021 * 2.718 + seed * 3.7) * 0.4) / 2

/**
 * Nordlicht: drei Vorhänge aus senkrechten Lichtstreifen. Lage, Höhe,
 * Wellenform und Helligkeit jedes Vorhangs wandern ständig – Vorhänge
 * ziehen auf, verblassen und verbiegen sich immer wieder anders.
 */
function aurora (g, w, h, t) {
  const bands = [
    { c: colors.a, y: 0.52, amp: 0.12, len: 0.38, speed: 0.11, phase: 0 },
    { c: colors.b, y: 0.7, amp: 0.1, len: 0.32, speed: -0.08, phase: 2.1 },
    { c: colors.m, y: 0.4, amp: 0.08, len: 0.26, speed: 0.06, phase: 4.2 }
  ]
  const step = 1
  for (const band of bands) {
    const p = band.phase
    const y = band.y + 0.1 * drift(t, p)
    const amp = band.amp * (0.75 + 0.6 * drift(t * 1.3, p + 1))
    const f1 = 5.2 * (1 + 0.45 * drift(t * 0.8, p + 2))
    const f2 = 11.3 * (1 + 0.35 * drift(t * 0.9, p + 3))
    const glow = Math.max(0, 0.7 + 0.5 * drift(t * 1.6, p + 4)) // zieht auf und verblasst
    if (glow < 0.02) continue
    const grad = g.createLinearGradient(0, 0, 0, -1)
    grad.addColorStop(0, rgba(band.c, 0))
    grad.addColorStop(0.06, rgba(band.c, 0.9))
    grad.addColorStop(0.3, rgba(band.c, 0.55))
    grad.addColorStop(0.65, rgba(band.c, 0.18))
    grad.addColorStop(1, rgba(band.c, 0))
    g.fillStyle = grad
    const s = t * band.speed
    for (let x = 0; x < w; x += step) {
      const u = x / w
      const edge = y +
        amp * Math.sin(u * f1 + s * 6 + p) +
        amp * 0.5 * Math.sin(u * f2 - s * 9 + p * 1.7)
      // Helligkeit wandert wie Falten durch den Vorhang
      const shimmer = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(u * 23 + t * 0.9 + p + Math.sin(u * 7 - t * 0.4) * 2), 2)
      const len = h * band.len * (0.75 + 0.35 * drift(t * 2 + u * 40, p + 5))
      g.globalAlpha = Math.min(1, shimmer * glow)
      g.setTransform(1, 0, 0, len, x, edge * h)
      g.fillRect(0, -1, step + 0.5, 1.12)
    }
  }
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.globalAlpha = 1
}

/** Wellen: vier gefüllte Wellenzüge von unten, jeder mit eigenem Tempo. */
function waves (g, w, h, t) {
  const layers = [
    { c: colors.b, y: 0.5, amp: 0.09, f: 1.4, speed: 0.22, a: 0.95 },
    { c: colors.a, y: 0.62, amp: 0.08, f: 1.9, speed: -0.17, a: 1 },
    { c: colors.m, y: 0.74, amp: 0.07, f: 2.6, speed: 0.13, a: 0.85 },
    { c: colors.a, y: 0.86, amp: 0.05, f: 3.3, speed: -0.26, a: 0.8 }
  ]
  for (const [i, base] of layers.entries()) {
    // Höhe, Ausschlag und Wellenlänge wandern ständig
    const l = {
      ...base,
      y: base.y + 0.06 * drift(t, i * 1.9),
      amp: base.amp * (0.7 + 0.6 * drift(t * 1.4, i * 1.9 + 1)),
      f: base.f * (1 + 0.4 * drift(t * 0.9, i * 1.9 + 2))
    }
    g.beginPath()
    g.moveTo(0, h)
    for (let x = 0; x <= w; x += 2) {
      const u = x / w
      const y = l.y +
        l.amp * Math.sin(u * Math.PI * l.f + t * l.speed + i) +
        l.amp * 0.4 * Math.sin(u * Math.PI * l.f * 2.3 - t * l.speed * 1.7 + i * 2)
      g.lineTo(x, y * h)
    }
    g.lineTo(w, h)
    g.closePath()
    const top = (l.y - l.amp * 1.4) * h
    const grad = g.createLinearGradient(0, top, 0, h)
    grad.addColorStop(0, rgba(l.c, l.a))
    grad.addColorStop(0.3, rgba(l.c, l.a * 0.55))
    grad.addColorStop(1, rgba(l.c, 0))
    g.fillStyle = grad
    g.fill()
  }
}

/** Glühwürmchen: Lichtpunkte steigen auf, schwanken und pulsieren. */
function fireflies (g, w, h, t) {
  const count = Math.round(Math.min(60, (w * h) / 900))
  while (embers.length < count) embers.push(newEmber(w, h, true))
  // Schwacher Schein von unten, damit die Punkte nicht im Leeren hängen
  const base = g.createRadialGradient(w * 0.5, h * 1.1, 0, w * 0.5, h * 1.1, h * 0.9)
  base.addColorStop(0, rgba(colors.m, 0.55))
  base.addColorStop(1, rgba(colors.m, 0))
  g.fillStyle = base
  g.fillRect(0, 0, w, h)
  for (let i = 0; i < embers.length; i++) {
    const e = embers[i]
    e.y -= e.vy
    const x = e.x + Math.sin(t * e.wobble + e.phase) * e.sway
    if (e.y < -e.r * 2) { embers[i] = newEmber(w, h, false); continue }
    const pulse = 0.45 + 0.55 * Math.pow(0.5 + 0.5 * Math.sin(t * e.blink + e.phase), 3)
    const fade = Math.min(1, (h - e.y) / (h * 0.15), e.y / (h * 0.25) + 0.2)
    const glow = g.createRadialGradient(x, e.y, 0, x, e.y, e.r)
    glow.addColorStop(0, rgba(e.c, pulse * fade))
    glow.addColorStop(0.35, rgba(e.c, 0.55 * pulse * fade))
    glow.addColorStop(1, rgba(e.c, 0))
    g.fillStyle = glow
    g.fillRect(x - e.r, e.y - e.r, e.r * 2, e.r * 2)
  }
}

function newEmber (w, h, anywhere) {
  const palette = [colors.a, colors.b, colors.m]
  return {
    x: Math.random() * w,
    y: anywhere ? Math.random() * h : h + 6,
    r: 4 + Math.random() * 9,
    vy: 0.04 + Math.random() * 0.12,
    sway: 2 + Math.random() * 6,
    wobble: 0.2 + Math.random() * 0.5,
    blink: 0.4 + Math.random() * 1.4,
    phase: Math.random() * Math.PI * 2,
    c: palette[Math.floor(Math.random() * 3)]
  }
}
