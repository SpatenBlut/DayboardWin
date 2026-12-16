// Einstellungen → Team-Sync: verbinden, einladen, Mitglieder, trennen. Alles wirkt sofort und
// gehört nicht zum „Speichern“ der übrigen Einstellungen – darum haben die Felder keine id.

import { api } from './api.js'
import { team, onTeam, leaveTeam, inviteToTeam, removeFromTeam } from './team-sync.js'
import { personName, personFields } from './team-view.js'
import { company, forgetCompany } from './company.js'
import { companySection } from './settings-company.js'
import { joinFromSettings } from './setup-wizard.js'
import { hint, card } from './settings-parts.js'
import { el, fmtTime } from './util.js'
import { t } from './i18n.js'

let root = null
let shown = ''

/** Knopf mit Ergebnis daneben; solange run läuft, ist er gesperrt. */
function actionRow (label, className, run) {
  const wrap = el('div', 'test-row')
  const result = el('span', 'test-result')
  const show = (text, kind = '') => {
    result.textContent = text
    result.className = `test-result ${kind}`
  }
  const btn = el('button', `btn ${className}`, label)
  btn.type = 'button'
  btn.addEventListener('click', async () => {
    btn.disabled = true
    show(t('Einen Moment …'))
    try {
      show(await run() || '', 'ok')
    } catch (err) {
      show(err.message, 'problem')
    }
    btn.disabled = false
  })
  wrap.append(btn, result)
  return wrap
}

/** Zweiter Klick bestätigt, wie beim Löschen einer Notiz. */
function confirmButton (label, question, run) {
  const btn = el('button', 'link-btn', label)
  btn.type = 'button'
  btn.addEventListener('click', async () => {
    if (!btn.classList.contains('confirm')) {
      btn.classList.add('confirm')
      btn.textContent = question
      return
    }
    btn.disabled = true
    try {
      await run()
    } catch (err) {
      btn.textContent = err.message
    }
    btn.disabled = false
  })
  btn.addEventListener('blur', () => {
    if (btn.disabled) return
    btn.classList.remove('confirm')
    btn.textContent = label
  })
  return btn
}

/* ------------------------------------------------------- nicht verbunden */

function joinCards () {
  const join = el('button', 'btn btn-primary', t('Beitreten …'))
  join.type = 'button'
  join.addEventListener('click', () => joinFromSettings().catch((err) => api.log(`beitreten FEHLER: ${err.message}`)))
  return [
    card(el('p', 'team-intro', t('Tritt deiner Firma oder deinem Team bei: Du bekommst deren Einstellungen, und ihr seht gegenseitig den Stand eurer Tickets. Du brauchst die Adresse des Servers und einen Code.')), join),
    hint(t('Noch kein Server? Die Vorlage samt Anleitung liegt im Ordner „server“ des Projekts auf GitHub. Wer ihn einrichtet, tritt mit dem Einrichtungscode bei und wird Admin.'))
  ]
}

/* ------------------------------------------------------------ verbunden */

function statusText () {
  if (team.error) return team.error
  return team.syncedAt ? t('Zuletzt abgeglichen {time}', { time: fmtTime(team.syncedAt) }) : t('Verbinde …')
}

/** Einladung erstellen; Adresse und Code stehen danach da, der Link liegt in der Zwischenablage. */
function inviteRow (label, kind) {
  const wrap = el('div', 'team-invite')
  const shown = el('dl', 'team-code')
  shown.hidden = true
  wrap.append(actionRow(label, 'btn-ghost', async () => {
    const { url, code, link } = await inviteToTeam(kind)
    shown.replaceChildren(el('dt', null, t('Adresse')), el('dd', null, url), el('dt', null, t('Code')), el('dd', null, code))
    shown.hidden = false
    await api.copy(link)
    return t('Als Link kopiert ✓')
  }), shown)
  return wrap
}

function memberRow (user) {
  const row = el('div', 'team-member')
  const own = user.id === team.me
  const name = el('span', 'team-name', personName(user.id))
  name.title = user.id // für „make-admin“ auf dem Server
  row.appendChild(name)
  if (own) row.appendChild(el('span', 'tt-muted', t('du')))
  if (personFields(user.id)) row.appendChild(el('span', 'tt-muted', personFields(user.id)))
  if (user.role === 'admin') row.appendChild(el('span', 'tt-badge', 'Admin'))
  if (!own && team.role === 'admin') {
    row.appendChild(confirmButton(t('Entfernen'), t('Wirklich entfernen? Was diese Person abgeglichen hat, wird auf dem Server gelöscht.'), () => removeFromTeam(user.id)))
  }
  return row
}

function connectedCards () {
  const info = el('div', 'team-state')
  info.append(el('strong', null, team.url.replace(/^https?:\/\//, '')), el('span', 'test-result team-status'))
  const cards = [
    el('div', 'look-label', t('Verbindung')),
    card(info, confirmButton(t('Diesen PC trennen'), t('Wirklich trennen? Deine Tickets und Notizen bleiben auf diesem PC.'), async () => { await leaveTeam(); forgetCompany() }))
  ]
  if (team.removed) return cards
  return [
    ...cards,
    ...(team.role === 'admin' ? [] : companySection({ actionRow, confirmButton })),
    el('div', 'look-label', t('Mitglieder')),
    card(...team.users.map(memberRow)),
    el('div', 'look-label', t('Einladen')),
    card(...(team.role === 'admin' ? [inviteRow(t('Teammitglied einladen'), 'member')] : []), inviteRow(t('Weiteren PC verbinden'), 'device')),
    hint(t('Eine Einladung gilt einmal und 24 Stunden lang. Gib sie nur vertraulich weiter: Wer sie hat, kann beitreten. „Weiteren PC verbinden“ ist für dein eigenes Profil auf einem zweiten PC.')),
    ...(team.role === 'admin' ? companySection({ actionRow, confirmButton }) : [])
  ]
}

function paint () {
  // Wird gerade etwas eingetippt, wartet der Neuaufbau bis zum nächsten Mal.
  if (shown && root.contains(document.activeElement) && document.activeElement.matches('input[type="text"]')) return
  // Nur bei echten Änderungen neu aufbauen: Eingetipptes und offene Rückfragen bleiben stehen.
  const now = JSON.stringify([team.connected, team.url, team.role, team.removed, team.company == null, company.rev, team.users.map((u) => [u.id, u.role, personName(u.id), personFields(u.id)])])
  if (now !== shown) {
    shown = now
    root.replaceChildren(
      ...(team.connected ? connectedCards() : joinCards()),
      hint(t('Dein Team sieht Ticketnummern, deinen Status, deine Notizen und den Fortschritt der Pipelines, dazu dein Profil (Name, Angaben für die Firma, Jira-Benutzer) und die Namen deiner Stati und Schritte. Nur für dich selbst kommt dein Profil dazu: deine Einstellungen und, wenn du sie nutzt, die Wissensdatenbank. Alles wird verschlüsselt, bevor es diesen PC verlässt; der Server kann es nicht lesen. AI Chat und Zugänge bleiben hier.')))
  }
  const info = root.querySelector('.team-status')
  if (info && info.textContent !== statusText()) {
    info.textContent = statusText()
    info.className = `test-result team-status ${team.error ? 'problem' : 'ok'}`
  }
}

/** Seite füllen (settings.js ruft das bei jedem Aufbau der Einstellungen). */
export function renderTeamPage (page) {
  root = el('div')
  page.appendChild(root)
  shown = ''
  paint()
}

onTeam(() => { if (root?.isConnected) paint() })
// „Zuletzt abgeglichen“ läuft mit, auch wenn sich nichts geändert hat.
setInterval(() => { if (root?.isConnected && team.connected) paint() }, 5000)
