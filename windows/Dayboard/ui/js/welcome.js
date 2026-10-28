// Begrüssung: beim ersten Start einmal nach dem Namen fragen (steht als
// userName in config.json), danach grüsst die HUB-Startseite persönlich –
// je nach Tageszeit mit wechselnden Sprüchen.

import { api } from './api.js'
import { state, ensureDefaults } from './state.js'
import { $, el, icon } from './util.js'
import { BRAND_ICON } from './settings-info.js'

const GREETINGS = {
  morning: ['Guten Morgen, {n}', 'Moin, {n}', 'Hi, {n}', 'Frisch ans Werk, {n}', 'Morgen, {n} – Kaffee schon da?'],
  day: ['Guten Tag, {n}', 'Hi, {n}', 'Hallo, {n}', 'Schön, dass du da bist, {n}', 'Weiter geht’s, {n}'],
  evening: ['Guten Abend, {n}', 'Hi, {n}', 'Fast geschafft, {n}', 'Noch fleissig, {n}?'],
  night: ['Noch wach, {n}?', 'Nachtschicht, {n}?', 'Hi, {n} – nicht zu lange heute']
}

// Einmal pro Start gewählt, damit die Begrüssung nicht bei jedem Neuzeichnen springt.
const pick = Math.random()

export function greeting (date = new Date()) {
  const hour = date.getHours()
  const part = hour < 5 ? 'night' : hour < 11 ? 'morning' : hour < 17 ? 'day' : hour < 22 ? 'evening' : 'night'
  const name = (state.config?.userName || '').trim()
  if (!name) return { morning: 'Guten Morgen', day: 'Guten Tag', evening: 'Guten Abend', night: 'Hallo' }[part]
  const list = GREETINGS[part]
  return list[Math.floor(pick * list.length)].replace('{n}', name)
}

/** Fragt nach dem Namen, falls noch keiner gespeichert ist. Löst auf, sobald er gespeichert ist. */
export function askNameIfMissing () {
  if ((state.config.userName || '').trim()) return Promise.resolve()
  return new Promise((resolve) => {
    const overlay = $('welcome')
    const modal = el('form', 'modal welcome')
    modal.setAttribute('role', 'dialog')
    modal.setAttribute('aria-label', 'Willkommen')
    modal.autocomplete = 'off'

    const name = el('input')
    name.type = 'text'
    name.placeholder = 'Dein Name'
    name.maxLength = 40
    name.setAttribute('aria-label', 'Dein Name')
    const go = el('button', 'btn btn-primary', 'Los geht’s')
    go.type = 'submit'
    go.disabled = true
    name.addEventListener('input', () => { go.disabled = !name.value.trim() })

    modal.append(
      icon(BRAND_ICON),
      el('h2', null, 'Willkommen im HUB'),
      el('p', null, 'Wie dürfen wir dich nennen? Damit begrüsst dich der HUB – ändern kannst du es später unter Einstellungen → System.'),
      name,
      go)
    modal.addEventListener('submit', async (e) => {
      e.preventDefault()
      const value = name.value.trim()
      if (!value) return
      go.disabled = true
      try {
        state.config = ensureDefaults(await api.setConfig({ ...state.config, userName: value }))
      } catch (err) {
        api.log(`name nicht gespeichert: ${err.message}`)
        state.config.userName = value
      }
      overlay.hidden = true
      overlay.replaceChildren()
      resolve()
    })

    overlay.replaceChildren(modal)
    overlay.hidden = false
    name.focus()
  })
}
