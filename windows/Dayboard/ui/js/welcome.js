// Begrüssung: beim ersten Start einmal nach dem Namen fragen (steht als
// userName in config.json), danach grüsst die HUB-Startseite persönlich –
// je nach Tageszeit mit wechselnden Sprüchen.

import { api } from './api.js'
import { state, saveConfig } from './state.js'
import { $, el, icon } from './util.js'
import { t } from './i18n.js'
import { BRAND_ICON } from './settings-info.js'

const GREETINGS = {
  morning: [t('Guten Morgen, {n}'), t('Moin, {n}'), t('Hi, {n}'), t('Frisch ans Werk, {n}'), t('Morgen, {n} – Kaffee schon da?')],
  day: [t('Guten Tag, {n}'), t('Hi, {n}'), t('Hallo, {n}'), t('Schön, dass du da bist, {n}'), t('Weiter geht’s, {n}')],
  evening: [t('Guten Abend, {n}'), t('Hi, {n}'), t('Fast geschafft, {n}'), t('Noch fleissig, {n}?')],
  night: [t('Noch wach, {n}?'), t('Nachtschicht, {n}?'), t('Hi, {n} – nicht zu lange heute')]
}

// Einmal pro Start gewählt, damit die Begrüssung nicht bei jedem Neuzeichnen springt.
const pick = Math.random()

export function greeting (date = new Date()) {
  const hour = date.getHours()
  const part = hour < 5 ? 'night' : hour < 11 ? 'morning' : hour < 17 ? 'day' : hour < 22 ? 'evening' : 'night'
  const name = (state.config?.userName || '').trim()
  if (!name) return { morning: t('Guten Morgen'), day: t('Guten Tag'), evening: t('Guten Abend'), night: t('Hallo') }[part]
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
    modal.setAttribute('aria-label', t('Willkommen'))
    modal.autocomplete = 'off'

    const name = el('input')
    name.type = 'text'
    name.placeholder = t('Dein Name')
    name.maxLength = 40
    name.setAttribute('aria-label', t('Dein Name'))
    const go = el('button', 'btn btn-primary', t('Los geht’s'))
    go.type = 'submit'
    go.disabled = true
    name.addEventListener('input', () => { go.disabled = !name.value.trim() })

    modal.append(
      icon(BRAND_ICON),
      el('h2', null, t('Willkommen im HUB')),
      el('p', null, t('Wie dürfen wir dich nennen? Damit begrüsst dich der HUB – ändern kannst du es später unter Einstellungen → System.')),
      name,
      go)
    modal.addEventListener('submit', async (e) => {
      e.preventDefault()
      const value = name.value.trim()
      if (!value) return
      go.disabled = true
      try {
        await saveConfig({ userName: value })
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
