// Zeile unter dem Textfeld der KI-Chats: Denkstufe, belegter Kontext und Verbrauch.
// Dazu der Knopf, der die Seitenleiste ein- und ausklappt.

import { $, el } from './util.js'
import { select } from './settings-parts.js'
import { num } from './chat-render.js'

const CLAUDE_LEVELS = [['low', 'Niedrig'], ['medium', 'Mittel'], ['high', 'Hoch'], ['xhigh', 'Sehr hoch'], ['max', 'Max']]
const OTHER_LEVELS = [['1', 'An'], ['0', 'Aus']]

function read (key) {
  try { return localStorage.getItem(key) } catch { return null }
}

function write (key, value) {
  try { localStorage.setItem(key, value) } catch { /* nur Komfort */ }
}

/**
 * Auswahl der Denkstufe in hostId. Claude kennt fünf Stufen, die anderen Modelle nur
 * an oder aus. Beides bleibt je Chat-Werkzeug gespeichert (storeKey).
 */
export function thinkPicker (hostId, storeKey, defaultOn) {
  let on = (read(storeKey) ?? (defaultOn ? '1' : '0')) === '1'
  const savedEffort = read(`${storeKey}.effort`)
  let effort = CLAUDE_LEVELS.some(([v]) => v === savedEffort) ? savedEffort : 'medium'
  let shape = ''

  return {
    on: () => on,
    effort: () => effort,
    render (claude, busy) {
      const next = claude ? 'claude' : 'other'
      if (next !== shape) {
        shape = next
        const pick = select(`${hostId}-select`, claude ? CLAUDE_LEVELS : OTHER_LEVELS, claude ? effort : on ? '1' : '0')
        pick.querySelector('select').addEventListener('change', (e) => {
          if (claude) {
            effort = e.target.value
            write(`${storeKey}.effort`, effort)
          } else {
            on = e.target.value === '1'
            write(storeKey, on ? '1' : '0')
          }
        })
        const field = el('div', 'field ac-under-field')
        field.appendChild(pick)
        const host = $(hostId)
        host.title = claude
          ? 'Wie gründlich Claude überlegt: höher ist genauer, aber langsamer und braucht mehr von deinem Kontingent.'
          : 'Das Modell überlegt vor der Antwort (falls es das kann): genauer, aber langsamer.'
        host.replaceChildren(el('span', 'ac-under-label', claude ? 'Denkstufe' : 'Denken'), field)
      }
      const btn = $(hostId).querySelector('.select-btn')
      if (btn) btn.disabled = busy
    }
  }
}

const short = (n) => n >= 1000 ? `${num(n / 1000, n >= 100_000 ? 0 : 1)}k` : num(n)

const shapes = new Map()

/** Ring und Zahlen: wie voll der Kontext ist und wie viele Tokens dieser Chat bisher gebraucht hat. */
export function renderUsage (hostId, answers, used, size) {
  const sum = (key) => answers.reduce((total, m) => total + (Number(m.stats[key]) || 0), 0)
  const read = sum('promptTokens')
  const cached = sum('cachedTokens')
  const made = sum('genTokens')
  const cost = sum('costUsd')
  const shape = JSON.stringify([used, size, read, cached, made, cost])
  if (shapes.get(hostId) === shape) return
  shapes.set(hostId, shape)

  const share = size ? Math.min(1, used / size) : 0
  const ns = 'http://www.w3.org/2000/svg'
  const ring = document.createElementNS(ns, 'svg')
  ring.setAttribute('viewBox', '0 0 20 20')
  ring.setAttribute('class', `ac-ring${share > 0.85 ? ' full' : ''}`)
  ring.setAttribute('aria-hidden', 'true')
  for (const [cls, dash] of [['track', null], ['fill', share]]) {
    const circle = document.createElementNS(ns, 'circle')
    circle.setAttribute('cx', '10')
    circle.setAttribute('cy', '10')
    circle.setAttribute('r', '8')
    circle.setAttribute('pathLength', '100')
    circle.setAttribute('class', cls)
    if (dash != null) circle.setAttribute('stroke-dasharray', `${dash * 100} 100`)
    ring.appendChild(circle)
  }

  const context = el('span', 'ac-usage-item')
  context.title = size
    ? `Kontext: ${num(used)} von ${num(size)} Tokens belegt (${num(share * 100)} %). Ist er voll, hilft ein neuer Chat.`
    : `Kontext: ${num(used)} Tokens belegt. Die Grösse meldet das Modell erst mit der ersten Antwort.`
  context.append(ring, size ? `${short(used)} / ${short(size)}` : short(used))

  const total = el('span', 'ac-usage-item', `Gesamt ${short(read + cached + made)}`)
  const parts = [`Tokens in diesem Chat: ${num(read)} neu gelesen, ${num(cached)} aus dem Zwischenspeicher, ${num(made)} erzeugt.`]
  if (cost) parts.push(`Kosten laut Claude: ${cost.toLocaleString('de-CH', { maximumFractionDigits: 3 })} USD.`)
  total.title = parts.join(' ')
  $(hostId).replaceChildren(context, total)
}

/** Knopf, der die Seitenleiste ein- und ausklappt; der Zustand bleibt gespeichert. */
export function sideToggle (buttonId, side, storeKey) {
  const button = $(buttonId)
  const apply = (collapsed) => {
    side.hidden = collapsed
    button.classList.toggle('active', !collapsed)
    button.setAttribute('aria-expanded', String(!collapsed))
    button.title = collapsed ? 'Seitenleiste einblenden' : 'Seitenleiste ausblenden'
  }
  apply(read(storeKey) === '1')
  button.addEventListener('click', () => {
    const collapsed = !side.hidden
    apply(collapsed)
    write(storeKey, collapsed ? '1' : '0')
  })
}
