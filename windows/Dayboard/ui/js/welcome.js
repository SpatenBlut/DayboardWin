// Begrüssung auf der HUB-Startseite: persönlich (userName in config.json, gefragt wird danach in
// setup-wizard.js) und je nach Tageszeit mit wechselnden Sprüchen.

import { state } from './state.js'
import { t } from './i18n.js'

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
