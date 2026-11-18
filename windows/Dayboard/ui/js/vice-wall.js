// Theme „Vice“: Hintergrundbilder aus img/vice/, die jede Minute sanft wechseln.
// Zwei Ebenen: Das nächste Bild wird erst ganz geladen und dann über das alte
// geblendet (CSS-Übergang in themes.css). Läuft nur, solange „Vice“ gewählt ist,
// und wechselt nicht, während das Fenster verborgen ist.

const IMAGES = [1, 2, 3, 4, 5, 6, 7].map((n) => `img/vice/${n}.jpg`)
const EVERY_MS = 60_000
const KEY = 'dayboard.viceWall'

let wall = null
let layers = []
let front = 0
let index = -1
let timer = 0

export function setViceWall (on) {
  wall ??= document.getElementById('vice-wall')
  if (!wall) return
  clearInterval(timer)
  timer = 0
  if (!on) {
    layers.forEach((layer) => { layer.style.backgroundImage = ''; layer.classList.remove('on') })
    index = -1
    return
  }
  if (!layers.length) {
    layers = [document.createElement('div'), document.createElement('div')]
    wall.append(...layers)
  }
  // Beim nächsten Start mit dem Bild weitermachen, das zuletzt zu sehen war.
  if (index < 0) show(Number(read()) || 0, true)
  timer = setInterval(() => { if (!document.hidden) show(index + 1) }, EVERY_MS)
}

function show (next, instant = false) {
  const n = ((next % IMAGES.length) + IMAGES.length) % IMAGES.length
  const url = IMAGES[n]
  const img = new Image()
  img.onload = () => {
    const old = layers[front]
    const back = instant ? old : layers[1 - front]
    back.style.backgroundImage = `url("${url}")`
    // Das neue Bild liegt oben und blendet ein; das alte geht erst danach weg – kein dunkles Zwischenbild.
    back.style.zIndex = '1'
    back.classList.add('on')
    if (!instant) {
      old.style.zIndex = '0'
      setTimeout(() => { if (layers[front] !== old) old.classList.remove('on') }, 2800)
      front = 1 - front
    }
    index = n
    write(n)
  }
  img.src = url
}

function read () {
  try { return localStorage.getItem(KEY) } catch { return null }
}
function write (n) {
  try { localStorage.setItem(KEY, String(n)) } catch { /* nur ein Merker */ }
}
