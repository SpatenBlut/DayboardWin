// Einstellungen → Team-Sync: verbinden, einladen, Mitglieder, trennen. Alles wirkt sofort und
// gehört nicht zum „Speichern“ der übrigen Einstellungen – darum haben die Felder keine id.

import { api } from './api.js'
import { team, onTeam, setupTeam, joinTeam, leaveTeam, inviteToTeam, removeFromTeam } from './team-sync.js'
import { personName } from './team-view.js'
import { hint, card, field } from './settings-parts.js'
import { el, fmtTime } from './util.js'
import { t } from './i18n.js'

let root = null
let shown = ''

function textField (placeholder, type = 'text') {
  const node = el('input')
  node.type = type
  node.placeholder = placeholder
  node.autocomplete = 'off'
  node.spellcheck = false
  return node
}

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
  const invite = textField('HUB1-…', 'password')
  const url = textField('https://sync.example.com')
  const code = textField(t('Steht im Protokoll des Servers'), 'password')
  return [
    el('div', 'look-label', t('Einladung annehmen')),
    card(
      field(t('Einladungscode'), invite),
      actionRow(t('Beitreten'), 'btn-primary', () => joinTeam(invite.value))),
    hint(t('Den Code erstellt jemand aus deinem Team unter „Einladen“. Er gilt einmal und 24 Stunden lang.')),
    el('div', 'look-label', t('Eigenen Server einrichten')),
    card(
      field(t('Adresse des Servers'), url),
      field(t('Einrichtungscode'), code),
      actionRow(t('Einrichten'), 'btn-ghost', () => setupTeam(url.value, code.value))),
    hint(t('Nur für das erste Mitglied. Die Vorlage für den Server samt Anleitung liegt im Ordner „server“ des Projekts auf GitHub.'))
  ]
}

/* ------------------------------------------------------------ verbunden */

function statusText () {
  if (team.error) return team.error
  return team.syncedAt ? t('Zuletzt abgeglichen {time}', { time: fmtTime(team.syncedAt) }) : t('Verbinde …')
}

const inviteRow = (label, kind) => actionRow(label, 'btn-ghost', async () => {
  await api.copy(await inviteToTeam(kind))
  return t('Code kopiert ✓ – gilt einmal und 24 Stunden lang')
})

function memberRow (user) {
  const row = el('div', 'team-member')
  const own = user.id === team.me
  const name = el('span', 'team-name', personName(user.id))
  name.title = user.id // für „make-admin“ auf dem Server
  row.appendChild(name)
  if (own) row.appendChild(el('span', 'tt-muted', t('du')))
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
    card(info, confirmButton(t('Diesen PC trennen'), t('Wirklich trennen? Deine Tickets und Notizen bleiben auf diesem PC.'), leaveTeam))
  ]
  if (team.removed) return cards
  return [
    ...cards,
    el('div', 'look-label', t('Mitglieder')),
    card(...team.users.map(memberRow)),
    el('div', 'look-label', t('Einladen')),
    card(...(team.role === 'admin' ? [inviteRow(t('Teammitglied einladen'), 'member')] : []), inviteRow(t('Weiteren PC verbinden'), 'device')),
    hint(t('„Weiteren PC verbinden“ ist für dein eigenes Profil auf einem zweiten PC. Der Code landet in der Zwischenablage. Er enthält den Schlüssel des Teams, also nur vertraulich weitergeben.'))
  ]
}

function paint () {
  // Nur bei echten Änderungen neu aufbauen: Eingetipptes und offene Rückfragen bleiben stehen.
  const now = JSON.stringify([team.connected, team.url, team.role, team.removed, team.users.map((u) => [u.id, u.role, personName(u.id)])])
  if (now !== shown) {
    shown = now
    root.replaceChildren(
      ...(team.connected ? connectedCards() : joinCards()),
      hint(t('Abgeglichen werden Ticketnummern, dein Status, deine Notizen und der Fortschritt der Pipelines, dazu dein Name und die Namen deiner Stati und Schritte. Alles wird verschlüsselt, bevor es diesen PC verlässt; der Server kann es nicht lesen. AI Chat, Zugänge und Tickettexte bleiben hier.')))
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
