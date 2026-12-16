// Geräte bestellen: Wer das macht, steht im Parameter „Wer Geräte bestellt“ der Pipeline (Name oder
// Mail-Adresse). Der Knopf öffnet nur einen Entwurf im Mailprogramm – gesendet wird dort von Hand.

import { api } from './api.js'
import { paramOf, paramValue } from './pipeline-params.js'
import { el } from './util.js'
import { t } from './i18n.js'

const isMail = (text) => /^\S+@\S+\.\S+$/.test(text)
const words = (text) => String(text || '').toLowerCase().split(/[\s,.]+/).filter(Boolean)

/** Ist das die Person, die bestellt? Alle Wörter des Parameters müssen im Namen vorkommen, die Reihenfolge ist egal. */
export function isOrderContact (pipeline, name) {
  const wanted = paramValue(pipeline, 'order')
  if (!wanted || isMail(wanted)) return false
  const have = words(name)
  return words(wanted).every((w) => have.includes(w))
}

/** Nennt ein Text die Person beim Vor- oder Nachnamen? */
export function namesOrderContact (pipeline, text) {
  const wanted = paramValue(pipeline, 'order')
  if (!wanted || isMail(wanted)) return false
  const have = words(String(text || '').replace(/[^\p{L}\s]+/gu, ' '))
  return words(wanted).some((w) => w.length > 3 && have.includes(w))
}

async function recipient (issue, pipeline) {
  const wanted = paramValue(pipeline, 'order')
  if (isMail(wanted)) return wanted
  const here = (issue.participants || []).find((u) => isOrderContact(pipeline, u.display))?.email
  if (here) return here
  // Jira findet je nach Schreibweise nur den ganzen Namen oder nur ein Wort daraus.
  for (const query of [wanted, ...words(wanted).sort((a, b) => b.length - a.length)].slice(0, 4)) {
    try {
      const res = await api.ticketUsers(issue.key, query)
      // Zweitkonten (Admin) haben meist keine Adresse. Mehrere Adressen: nicht eindeutig, dann lieber leer.
      const mails = new Set(res.ok ? res.users.filter((u) => u.email && isOrderContact(pipeline, u.display)).map((u) => u.email) : [])
      if (mails.size === 1) return [...mails][0]
    } catch (err) {
      api.log(`besteller suchen FEHLER: ${err.message}`)
      break
    }
  }
  return ''
}

/**
 * Link „Bestell-Mail“ für einen Schritt, null ohne den Parameter. person: für wen das Gerät ist,
 * facts: [[beschriftung, wert]] – Leeres fällt weg.
 */
export function orderMailButton (issue, pipeline, { person, facts }) {
  const order = paramOf(pipeline, 'order')
  if (!order?.value) return null
  const button = el('button', 'link-btn tt-check-mail', t('Bestell-Mail an {name}', { name: order.value }))
  button.type = 'button'
  button.title = t('Öffnet einen Entwurf im Mailprogramm mit den Angaben aus dem Ticket – du sendest selbst')
  button.addEventListener('click', async (e) => {
    e.preventDefault() // die Zeile ist ein <label>, der Klick würde den Schritt abhaken
    button.disabled = true
    const to = await recipient(issue, pipeline)
    const lines = [order.greeting || 'Hallo', '', `Kannst du bitte für ${person || 'den Benutzer'} ein neues Notebook bestellen?`, '',
      ...[['Ticket', `${issue.key}${issue.url ? ` (${issue.url})` : ''}`], ...facts].filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`),
      '', 'Danke und Gruss']
    try {
      await api.composeMail(to, `Notebook-Bestellung ${issue.key} – ${person || ''}`.trim(), lines.join('\n'))
      button.textContent = to ? t('Entwurf geöffnet ✓') : t('Entwurf geöffnet – Empfänger nicht gefunden')
    } catch (err) {
      button.textContent = t('Mailprogramm liess sich nicht öffnen')
      api.log(`bestell-mail ${issue.key} FEHLER: ${err.message}`)
    }
    button.disabled = false
  })
  return button
}
