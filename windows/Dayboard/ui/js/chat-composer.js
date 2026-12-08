// Gemeinsame Teile der beiden KI-Chats: Zeile unter dem Textfeld (Denkstufe, belegter
// Kontext, Verbrauch), Knopf für die Seitenleiste, Textfeld und Liste der gespeicherten Chats.

import { $, el, relativeTime } from './util.js'
import { select } from './settings-parts.js'
import { num } from './chat-render.js'
import { t, locale } from './i18n.js'

export const CLAUDE_LEVELS = [['low', t('Niedrig')], ['medium', t('Mittel')], ['high', t('Hoch')], ['xhigh', t('Sehr hoch')], ['max', t('Max')]]
const OTHER_LEVELS = [['1', t('An')], ['0', t('Aus')]]

export function readLocal (key) {
  try { return localStorage.getItem(key) } catch { return null }
}

/** Merkt sich einen Wert im Browser; null entfernt ihn. */
export function writeLocal (key, value) {
  try {
    if (value == null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch { /* nur Komfort */ }
}

/**
 * Auswahl der Denkstufe in hostId. Claude kennt fünf Stufen, die anderen Modelle nur
 * an oder aus. Beides bleibt je Chat-Werkzeug gespeichert (storeKey).
 */
export function thinkPicker (hostId, storeKey, defaultOn) {
  let on = (readLocal(storeKey) ?? (defaultOn ? '1' : '0')) === '1'
  const savedEffort = readLocal(`${storeKey}.effort`)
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
            writeLocal(`${storeKey}.effort`, effort)
          } else {
            on = e.target.value === '1'
            writeLocal(storeKey, on ? '1' : '0')
          }
        })
        const field = el('div', 'field ac-under-field')
        field.appendChild(pick)
        const host = $(hostId)
        host.title = claude
          ? t('Wie gründlich Claude überlegt: höher ist genauer, aber langsamer und braucht mehr von deinem Kontingent.')
          : t('Das Modell überlegt vor der Antwort (falls es das kann): genauer, aber langsamer.')
        host.replaceChildren(el('span', 'ac-under-label', claude ? t('Denkstufe') : t('Denken')), field)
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
  const parts = [size
    ? t('Kontext: {used} von {size} Tokens belegt ({share} %). Ist er voll, hilft ein neuer Chat.', { used: num(used), size: num(size), share: num(share * 100) })
    : t('Kontext: {used} Tokens belegt. Die Grösse meldet das Modell erst mit der ersten Antwort.', { used: num(used) })]
  parts.push(t('Tokens in diesem Chat: {read} neu gelesen, {cached} aus dem Zwischenspeicher, {made} erzeugt.', { read: num(read), cached: num(cached), made: num(made) }))
  if (cost) parts.push(t('Kosten laut Claude: {cost} USD.', { cost: cost.toLocaleString(locale(), { maximumFractionDigits: 3 }) }))
  context.title = parts.join('\n')
  context.append(ring, size ? `${short(used)} / ${short(size)}` : short(used))
  $(hostId).replaceChildren(context)
}

/** Knopf, der die Seitenleiste ein- und ausklappt; der Zustand bleibt gespeichert. */
export function sideToggle (buttonId, side, storeKey) {
  const button = $(buttonId)
  const apply = (collapsed) => {
    side.hidden = collapsed
    button.classList.toggle('active', !collapsed)
    button.setAttribute('aria-expanded', String(!collapsed))
    button.title = collapsed ? t('Seitenleiste einblenden') : t('Seitenleiste ausblenden')
  }
  apply(readLocal(storeKey) === '1')
  button.addEventListener('click', () => {
    const collapsed = !side.hidden
    apply(collapsed)
    writeLocal(storeKey, collapsed ? '1' : '0')
  })
}

/** Das Textfeld wächst mit dem Text bis 220 px, danach scrollt es. */
export function fitChatInput (input) {
  input.style.height = 'auto'
  input.style.height = `${Math.min(input.scrollHeight, 220)}px`
}

/** Liest man gerade unten im Verlauf? Dann folgt die Anzeige neuen Tokens. */
export const nearBottom = (log) => log.scrollHeight - log.scrollTop - log.clientHeight < 80

export const newChatId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

/** Titel eines Chats: die erste Frage auf einer Zeile, höchstens 70 Zeichen. */
export function chatTitle (messages) {
  const first = messages.find((m) => m.role === 'user')
  const title = (first?.content || (first?.images?.length ? t('Bild') : first?.paths?.[0]?.name || '')).replace(/\s+/g, ' ').trim()
  return title.length > 70 ? `${title.slice(0, 68)}…` : title
}

/** Liste der gespeicherten Chats. Löschen fragt mit einem zweiten Klick nach. */
export function renderChatList (hostId, chats, activeId, { open, remove }) {
  const list = $(hostId)
  if (!chats.length) {
    list.replaceChildren(el('div', 'ac-chats-empty', t('Noch keine gespeicherten Chats.')))
    return
  }
  list.replaceChildren(...chats.map((c) => {
    const row = el('div', `ac-chat${c.id === activeId ? ' active' : ''}`)
    row.tabIndex = 0
    const text = el('div', 'ac-chat-text')
    const when = Date.parse(c.updated)
    text.append(el('span', 'ac-chat-title', c.title || t('Ohne Titel')), el('span', 'ac-chat-meta', when ? relativeTime(new Date(when)) : ''))
    const del = el('button', 'ac-chat-remove', '×')
    del.type = 'button'
    del.title = t('Chat löschen')
    del.addEventListener('click', (e) => {
      e.stopPropagation()
      if (!del.classList.contains('confirm')) {
        del.classList.add('confirm')
        del.textContent = t('Löschen?')
        return
      }
      remove(c.id)
    })
    del.addEventListener('blur', () => {
      del.classList.remove('confirm')
      del.textContent = '×'
    })
    row.append(text, del)
    row.addEventListener('click', () => open(c.id))
    row.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(c.id) })
    return row
  }))
}
