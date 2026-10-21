// Doppelklick auf einen Panel-Kopf: Panel aufs ganze Fenster vergrössern und zurück.

import { layout, applyLayout, saveLayout, updateLayout, visiblePanels, panelEl, board, isStacked, reducedMotion } from './layout.js'

const EXPAND_MS = 420
const EXPAND_EASE = 'cubic-bezier(0.2, 0.85, 0.25, 1)'
let expanding = false

const boxOf = (p) => ({ left: p.offsetLeft, top: p.offsetTop, width: p.offsetWidth, height: p.offsetHeight })
const px = (b) => ({ left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` })

/** Panels für die Dauer der Animation an feste Stellen heften. */
function pin (panel, box, z = 1) {
  Object.assign(panel.style, { position: 'absolute', margin: '0', zIndex: String(z), ...px(box) })
}

function unpin (panels) {
  for (const p of panels) {
    for (const prop of ['position', 'margin', 'zIndex', 'left', 'top', 'width', 'height', 'opacity']) p.style[prop] = ''
  }
}

/**
 * Das Panel wächst fliessend von seinem Platz auf das ganze Fenster (und
 * zurück), die anderen blenden dabei aus bzw. ein. Grösse statt Skalierung
 * animiert – der Text bleibt scharf und bricht laufend sauber um.
 */
export function toggleExpanded (name) {
  if (expanding) return
  const panel = panelEl(name)
  const collapsing = layout.expanded === name
  const change = () => { layout.expanded = collapsing ? '' : name }

  if (reducedMotion() || isStacked()) return updateLayout(change, false)

  expanding = true
  const others = visiblePanels().filter((p) => p !== name).map(panelEl)
  const all = [panel, ...others]
  const finish = (animations) => Promise.all(animations.map((a) => a.finished)).catch(() => {}).then(() => {
    unpin(all)
    for (const a of animations) a.cancel()
    expanding = false
  })

  if (!collapsing) {
    // Ausgangslage merken, dann Zielgrösse (ganzes Board) bestimmen.
    const from = new Map(all.map((p) => [p, boxOf(p)]))
    change()
    applyLayout()
    const to = boxOf(panel)
    // Für die Animation den alten Zustand wiederherstellen: alle sichtbar, festgeheftet.
    board().classList.remove('has-expanded')
    for (const p of others) pin(p, from.get(p))
    pin(panel, from.get(panel), 5)

    const animations = [
      panel.animate([px(from.get(panel)), px(to)], { duration: EXPAND_MS, easing: EXPAND_EASE, fill: 'forwards' }),
      ...others.map((p) => p.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(0.97)' }],
        { duration: EXPAND_MS * 0.6, easing: 'ease-out', fill: 'forwards' }))
    ]
    finish(animations).then(() => { applyLayout(); saveLayout() })
    return
  }

  // Zurück: Zielplätze in der Aufteilung bestimmen, vom Vollbild dorthin schrumpfen.
  const from = boxOf(panel)
  change()
  applyLayout()
  const to = new Map(all.map((p) => [p, boxOf(p)]))
  for (const p of others) pin(p, to.get(p))
  pin(panel, from, 5)

  const animations = [
    panel.animate([px(from), px(to.get(panel))], { duration: EXPAND_MS, easing: EXPAND_EASE, fill: 'forwards' }),
    ...others.map((p) => p.animate([{ opacity: 0, transform: 'scale(0.97)' }, { opacity: 1, transform: 'none' }],
      { duration: EXPAND_MS, delay: EXPAND_MS * 0.25, easing: 'ease-out', fill: 'backwards' }))
  ]
  finish(animations).then(saveLayout)
}
