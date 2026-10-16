// Liquid Glass für den Stil „Apple Glass“. Jede Glasfläche bekommt einen
// eigenen SVG-Filter als backdrop-filter: Eine Verschiebungskarte in genau
// ihrer Grösse und Rundung biegt den Hintergrund zum Rand hin wie eine Linse,
// danach kommen etwas Unschärfe und Sättigung. Die Karte gilt nur innerhalb
// der Form – darum gibt es an den runden Ecken keine eckigen Ränder.
//
// SVG-Filter als backdrop-filter kann nur Chromium – also WebView2. Bis die
// Karte steht, greift im CSS ein gewöhnlicher Unschärfe-Filter.
//
// Nur wo etwas darunter durchläuft, lohnt die Linse: Panel-Köpfe (die Liste
// scrollt darunter) und Menüs. Grosse Flächen wie die Panels wären bei jedem
// Scrollbild teuer und zeigen über dem ruhigen Hintergrund keinen Unterschied.

const NS = 'http://www.w3.org/2000/svg'

/** bezel: Breite des gebogenen Rands, scale: stärkste Verschiebung (×½ in px). */
const KINDS = [
  { sel: '.panel-head', bezel: 16, scale: 26, blur: 5, saturate: 1.8 },
  { sel: '.popover', bezel: 18, scale: 30, blur: 12, saturate: 1.8 }
]
const SELECTOR = KINDS.map((k) => k.sel).join(', ')

let enabled = false
let seq = 0
const glass = new Map() // Element → { kind, filter, image, displace, key, timer }
const maps = new Map() // „w×h×r×bezel“ → data-URL der Verschiebungskarte
let sizes = null
let added = null

export function setLiquidGlass (on) {
  if (on === enabled) return
  enabled = on
  if (on) start()
  else stop()
}

function start () {
  sizes = new ResizeObserver((entries) => {
    for (const entry of entries) resized(entry.target)
  })
  added = new MutationObserver(sync)
  // Menüs hängen direkt an <body>; Änderungen tiefer drin (Ticketliste) sind egal.
  added.observe(document.body, { childList: true })
  sync()
}

function stop () {
  sizes?.disconnect()
  added?.disconnect()
  sizes = added = null
  for (const el of [...glass.keys()]) detach(el)
  maps.clear()
}

/** Neue Glasflächen (z. B. ein geöffnetes Menü) anmelden, entfernte abräumen. */
function sync () {
  for (const el of document.querySelectorAll(SELECTOR)) if (!glass.has(el)) attach(el)
  for (const el of [...glass.keys()]) if (!el.isConnected) detach(el)
}

function attach (el) {
  const kind = KINDS.find((k) => el.matches(k.sel))
  const filter = document.createElementNS(NS, 'filter')
  filter.id = `lg-${++seq}`
  filter.setAttribute('filterUnits', 'userSpaceOnUse')
  filter.setAttribute('primitiveUnits', 'userSpaceOnUse')
  filter.setAttribute('color-interpolation-filters', 'sRGB')
  filter.setAttribute('x', '0')
  filter.setAttribute('y', '0')

  const image = document.createElementNS(NS, 'feImage')
  image.setAttribute('x', '0')
  image.setAttribute('y', '0')
  image.setAttribute('preserveAspectRatio', 'none')
  image.setAttribute('result', 'map')

  const displace = document.createElementNS(NS, 'feDisplacementMap')
  displace.setAttribute('in', 'SourceGraphic')
  displace.setAttribute('in2', 'map')
  displace.setAttribute('scale', String(kind.scale))
  displace.setAttribute('xChannelSelector', 'R')
  displace.setAttribute('yChannelSelector', 'G')
  displace.setAttribute('result', 'bent')

  const blur = document.createElementNS(NS, 'feGaussianBlur')
  blur.setAttribute('in', 'bent')
  blur.setAttribute('stdDeviation', String(kind.blur))
  blur.setAttribute('result', 'soft')

  const saturate = document.createElementNS(NS, 'feColorMatrix')
  saturate.setAttribute('in', 'soft')
  saturate.setAttribute('type', 'saturate')
  saturate.setAttribute('values', String(kind.saturate))

  filter.append(image, displace, blur, saturate)
  document.getElementById('lg-defs').appendChild(filter)
  glass.set(el, { kind, filter, image, key: '', timer: 0 })
  render(el)
  sizes.observe(el)
}

function detach (el) {
  const g = glass.get(el)
  clearTimeout(g.timer)
  sizes?.unobserve(el)
  g.filter.remove()
  el.style.removeProperty('--lg-filter')
  glass.delete(el)
}

/** Beim Ziehen der Fenstergrösse: Karte sofort strecken, sauber neu rechnen erst in der Pause. */
function resized (el) {
  const g = glass.get(el)
  if (!g) return
  const w = el.offsetWidth
  const h = el.offsetHeight
  setSize(g, w, h)
  clearTimeout(g.timer)
  g.timer = setTimeout(() => render(el), 120)
}

function setSize (g, w, h) {
  for (const node of [g.filter, g.image]) {
    node.setAttribute('width', String(w))
    node.setAttribute('height', String(h))
  }
}

function render (el) {
  const g = glass.get(el)
  if (!g || !el.isConnected) return
  const w = Math.round(el.offsetWidth)
  const h = Math.round(el.offsetHeight)
  if (!w || !h) return
  const radius = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, w / 2, h / 2)
  const bezel = Math.max(2, Math.min(g.kind.bezel, w / 2, h / 2))
  const key = `${w}×${h}×${radius.toFixed(1)}×${bezel}`
  setSize(g, w, h)
  if (key !== g.key) {
    if (!maps.has(key)) {
      if (maps.size > 40) maps.clear()
      maps.set(key, displacementMap(w, h, radius, bezel))
    }
    g.image.setAttribute('href', maps.get(key))
    g.key = key
  }
  el.style.setProperty('--lg-filter', `url(#${g.filter.id})`)
}

/**
 * Rot = waagrechte, Grün = senkrechte Verschiebung, 128 = keine. Innerhalb
 * des Rands (bezel) zeigt jeder Punkt etwas weiter innen Liegendes – wie eine
 * gewölbte Glaskante. Zur Kante hin nimmt die Biegung stark zu.
 */
function displacementMap (w, h, r, bezel) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  const img = ctx.createImageData(w, h)
  const data = img.data
  new Uint32Array(data.buffer).fill(0xff008080) // R 128, G 128, B 0, A 255

  const cx = w / 2
  const cy = h / 2
  const bx = cx - r
  const by = cy - r
  const inner = Math.max(bezel, r) // weiter innen ist nichts gebogen

  for (let y = 0; y < h; y++) {
    const rowInside = y >= inner && y < h - inner
    for (let x = 0; x < w; x++) {
      if (rowInside && x === Math.ceil(inner)) x = Math.max(x, Math.floor(w - inner))
      const px = x + 0.5 - cx
      const py = y + 0.5 - cy
      const qx = Math.abs(px) - bx
      const qy = Math.abs(py) - by
      const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r
      const depth = -outside
      if (depth < 0 || depth >= bezel) continue

      let nx = 0
      let ny = 0
      if (qx > 0 && qy > 0) {
        const len = Math.hypot(qx, qy) || 1
        nx = (qx / len) * Math.sign(px)
        ny = (qy / len) * Math.sign(py)
      } else if (qx > qy) nx = Math.sign(px)
      else ny = Math.sign(py)

      const t = 1 - depth / bezel
      const bend = t * t
      const i = (y * w + x) * 4
      data[i] = Math.round(128 - nx * bend * 127)
      data[i + 1] = Math.round(128 - ny * bend * 127)
    }
  }
  ctx.putImageData(img, 0, 0)
  return canvas.toDataURL()
}
