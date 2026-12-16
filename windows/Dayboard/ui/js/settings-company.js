// Einstellungen → Team-Sync, Abschnitt „Firmenprofil“. Admins geben hier ihre eigenen Einstellungen als Standard
// frei; alle anderen sehen, zu welcher Firma sie gehören, und kommen zum Standard zurück.

import { company, publishCompany, resetToCompany, differsFromCompany, readLogo } from './company.js'
import { SECTIONS } from './company-merge.js'
import { team } from './team-sync.js'
import { hint, card, field, addButton, smallButton } from './settings-parts.js'
import { el, ICONS } from './util.js'
import { t } from './i18n.js'

const SECTION_LABELS = {
  jira: [t('Jira'), t('Adresse und Queue, ohne Zugang')],
  confluence: ['Confluence', t('Adresse und Bereiche, ohne Zugang')],
  statuses: [t('Ticket-Stati'), t('Namen, Farben und Reihenfolge')],
  pipelines: [t('Pipelines'), t('Schritte und Parameter. Automationen kommen ausgeschaltet an.')],
  tabs: [t('Eigene Reiter'), t('Die Reiter oben in „Tickets“')],
  prompts: [t('Prompts der KI'), t('Was du unter KI → Prompts angepasst hast')],
  look: [t('Darstellung'), t('Theme, Stil und Sprache, nur für neue Installationen')]
}

function textInput (value, placeholder = '') {
  const node = el('input')
  Object.assign(node, { type: 'text', value, placeholder, autocomplete: 'off', spellcheck: false })
  return node
}

function switchLine (label, description, checked) {
  const wrap = el('label', 'switch-row')
  const text = el('span', 'switch-text')
  text.append(el('span', 'switch-label', label), el('span', 'switch-desc', description))
  const box = el('input', 'switch')
  box.type = 'checkbox'
  box.checked = checked
  wrap.append(text, box)
  return { wrap, box }
}

function brandRow () {
  const row = el('div', 'company-brand')
  if (company.profile.logo) {
    const img = el('img')
    img.src = company.profile.logo
    img.alt = ''
    row.appendChild(img)
  }
  row.appendChild(el('strong', null, company.profile.name || t('Ohne Namen')))
  return row
}

/** Für alle ohne Adminrechte. actionRow und confirmButton kommen aus settings-team.js. */
function memberCard ({ confirmButton }) {
  return [
    card(brandRow(), confirmButton(t('Auf Firmenstandard zurücksetzen'), t('Wirklich zurücksetzen? Eigene Reiter, Pipelines und Prompts fallen weg, der Stand deiner Tickets bleibt.'), resetToCompany)),
    hint(t('Reiter, Pipelines, Stati, Prompts und Adressen gibt deine Firma vor. Du kannst alles ändern oder entfernen; was du geändert hast, überschreibt ein neues Firmenprofil nicht.'))
  ]
}

/** Logo wählen, ansehen, entfernen – hier und im Assistenten (setup-wizard.js). value() liefert { logo, icon }, changed meldet jede Änderung. */
export function logoPicker (picture = { logo: '', icon: '' }, changed = () => {}) {
  const preview = el('img', 'company-logo')
  preview.alt = t('Logo')
  const pick = el('input')
  pick.type = 'file'
  pick.accept = 'image/*'
  pick.hidden = true
  const choose = el('button', 'btn btn-ghost', t('Bild wählen'))
  choose.type = 'button'
  const remove = el('button', 'link-btn', t('Entfernen'))
  remove.type = 'button'
  const note = el('span', 'test-result')
  const showLogo = () => {
    changed(picture)
    preview.hidden = remove.hidden = !picture.logo
    if (picture.logo) preview.src = picture.logo
  }
  choose.addEventListener('click', () => pick.click())
  remove.addEventListener('click', () => { picture = { logo: '', icon: '' }; showLogo() })
  pick.addEventListener('change', async () => {
    note.textContent = ''
    try {
      if (pick.files[0]) picture = await readLogo(pick.files[0])
    } catch {
      note.textContent = t('Das Bild lässt sich nicht lesen.')
      note.className = 'test-result problem'
    }
    pick.value = ''
    showLogo()
  })
  showLogo()
  const logoRow = el('div', 'company-logo-row')
  logoRow.append(preview, choose, remove, note, pick)
  return { node: logoRow, value: () => picture }
}

// Was der Admin gerade ausfüllt. Die Seite baut sich neu auf, sobald vom Team etwas ankommt – der Entwurf bleibt.
let draft = null
let publishedAt = null

function currentDraft () {
  if (draft?.rev === company.rev && draft.url === team.url) return draft
  const { name, logo, icon, ask, sections } = company.profile || { name: '', logo: '', icon: '', ask: [], sections: Object.keys(SECTIONS) }
  draft = { rev: company.rev, url: team.url, name, picture: { logo, icon }, ask: ask.map((f) => ({ ...f })), sections: new Set(sections) }
  return draft
}

function adminCard ({ actionRow }) {
  const now = currentDraft()
  const name = textInput(now.name, t('z. B. HUB Muster AG'))
  name.addEventListener('input', () => { now.name = name.value })

  const logo = logoPicker(now.picture, (picture) => { now.picture = picture })
  const switches = Object.entries(SECTION_LABELS).map(([id, [label, text]]) => {
    const { wrap, box } = switchLine(label, text, now.sections.has(id))
    box.addEventListener('change', () => { box.checked ? now.sections.add(id) : now.sections.delete(id) })
    return wrap
  })

  // Was neue Leute ausser dem Namen angeben.
  const { ask } = now
  const askList = el('div', 'company-ask')
  const paintAsk = () => askList.replaceChildren(...ask.map((f, i) => {
    const row = el('div', 'company-ask-row')
    const label = textInput(f.label, t('z. B. Kürzel'))
    label.addEventListener('input', () => { f.label = label.value })
    const need = el('label', 'company-need')
    const box = el('input')
    box.type = 'checkbox'
    box.checked = f.required
    box.addEventListener('change', () => { f.required = box.checked })
    need.append(box, document.createTextNode(t('Pflicht')))
    row.append(label, need, smallButton(ICONS.x, t('Entfernen'), () => { ask.splice(i, 1); paintAsk() }, { danger: true }))
    return row
  }))
  paintAsk()

  const differs = company.profile && differsFromCompany()
  const publish = actionRow(company.profile ? t('Für alle aktualisieren') : t('Firmenprofil anlegen'), differs || !company.profile ? 'btn-primary' : 'btn-ghost', async () => {
    if (!now.name.trim()) throw new Error(t('Bitte einen Namen eintragen.'))
    await publishCompany({ name: now.name, ...now.picture, ask, sections: [...now.sections] })
    publishedAt = new Date()
    return t('Veröffentlicht ✓')
  })
  // Nach dem Veröffentlichen baut sich die Seite neu auf; die Bestätigung bleibt eine Weile stehen.
  if (!differs && publishedAt && Date.now() - publishedAt < 60_000) Object.assign(publish.querySelector('.test-result'), { textContent: t('Veröffentlicht ✓'), className: 'test-result ok' })
  return [
    card(field(t('Name, der oben links steht'), name), el('div', 'field-label company-logo-label', t('Logo')), logo.node),
    el('div', 'look-label', t('Deine Einstellungen als Standard')),
    card(...switches),
    el('div', 'look-label', t('Beim Beitritt ausser dem Namen fragen')),
    card(askList, addButton(t('Angabe hinzufügen'), () => { ask.push({ id: `f-${Date.now().toString(36)}`, label: '', required: false }); paintAsk(); askList.lastChild.querySelector('input').focus() })),
    card(...(differs ? [el('p', 'company-differs', t('Deine Einstellungen haben sich geändert, seit du sie freigegeben hast.'))] : []), publish),
    hint(t('Freigegeben wird, was du in den Einstellungen gespeichert hast. Bei den anderen zieht nach, was sie nicht selbst geändert haben. Zugänge, Notizen und der Stand der Tickets gehören nie dazu.'))
  ]
}

/** Abschnitt für settings-team.js, leer ohne Firmenprofil und ohne Adminrechte. */
export function companySection (tools) {
  if (team.role !== 'admin' && !company.profile) return []
  if (team.company == null && team.syncedAt) return [el('div', 'look-label', t('Firmenprofil')), hint(t('Der Sync-Server ist zu alt für Firmenprofile. Nach dem Aktualisieren des Servers erscheint es hier.'))]
  return [el('div', 'look-label', t('Firmenprofil')), ...(team.role === 'admin' ? adminCard(tools) : memberCard(tools))]
}
