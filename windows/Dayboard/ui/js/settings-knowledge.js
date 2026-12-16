// Einstellungen → Wissensdatenbank: ein Ordner mit Notizen, den die KI lesen darf. Aus, bis man sie einschaltet.
// Die Felder gehören zum „Speichern“ der Einstellungen (settings.js); lesen und schreiben tut der Host
// (Core/TicketVault.cs), ins eigene Profil auf dem Sync-Server bringt sie Core/NoteSync.cs.

import { api, on } from './api.js'
import { team, onTeam } from './team-sync.js'
import { hint, card, field, input, select, switchRow } from './settings-parts.js'
import { $, el } from './util.js'
import { t, tn, locale } from './i18n.js'

let root = null
let allowed = null // erlaubte Ordner laut config.json, null = alle
let saved = {} // Einstellungen, wie sie beim Aufbau der Seite waren
let loading = 0

/** Seite füllen (settings.js ruft das bei jedem Aufbau der Einstellungen). */
export function renderKnowledgePage (page, cfg) {
  saved = cfg
  allowed = Array.isArray(cfg.ticketVaultFolders) ? cfg.ticketVaultFolders : null
  const path = input('cfg-ticket-vault-path', cfg.ticketVaultPath || '', { placeholder: t('leer = eigener Ordner des HUB') })
  path.addEventListener('change', loadFolders)

  const pick = el('button', 'btn btn-ghost', t('Ordner wählen'))
  pick.type = 'button'
  pick.addEventListener('click', async () => {
    const folder = await api.pickFolder()
    if (!folder) return
    path.value = folder
    path.dispatchEvent(new Event('change', { bubbles: true }))
  })
  const open = el('button', 'btn btn-ghost', t('Ordner öffnen'))
  open.type = 'button'
  const info = el('span', 'test-result')
  info.id = 'cfg-vault-info'
  open.addEventListener('click', async () => {
    const res = await api.ticketAiVaultOpen().catch((err) => ({ ok: false, error: err.message }))
    if (res?.ok === false) showInfo(res.error, true)
  })
  const row = el('div', 'test-row')
  row.append(pick, open, info)

  const scope = select('cfg-vault-scope', [['all', t('Alle Ordner, auch neue')], ['some', t('Nur ausgewählte Ordner')]], allowed ? 'some' : 'all')
  const folders = el('div', 'vault-folders')
  folders.id = 'vault-folders'
  scope.querySelector('select').addEventListener('change', paintScope)

  const status = el('p', 'vault-sync')
  status.id = 'vault-sync'

  root = el('div')
  root.append(
    card(switchRow('cfg-ticket-vault', t('Wissensdatenbank nutzen'), t('Der AI Chat sucht in den Notizen eines Ordners auf deinem PC, zum Beispiel in einem Obsidian-Vault. Im Ordner AI darin führt er sein Gedächtnis, und der HUB legt dort die Verläufe deiner Tickets ab. Ist Claude oder ein anderer Cloud-Anbieter gewählt, gehen passende Stellen dorthin.'), cfg.ticketVault === true)),
    el('div', 'look-label', t('Ordner')),
    card(field(t('Wo deine Notizen liegen'), path), row),
    el('div', 'look-label', t('Was die KI lesen darf')),
    card(field(t('Freigegeben'), scope), folders),
    hint(t('Deine Ordner liest die KI nur, schreiben kann sie dort nie. Was du nicht freigibst, sieht sie nicht, auch nicht den Namen. Der Ordner AI gehört ihr; in der README darin steht, was sie lesen darf.')),
    el('div', 'look-label', t('Dein Profil')),
    card(switchRow('cfg-vault-sync', t('Ins Profil übernehmen'), t('Der Ordner AI mit den Ticket-Verläufen, deine freigegebenen Ordner und die gelösten Tickets mit deinen Antworten gehen komprimiert und verschlüsselt auf den Sync-Server und auf deine anderen PCs. Lesen kannst nur du: Den Schlüssel haben nur deine PCs, nicht dein Team, kein Admin und nicht der Server.'), cfg.ticketVaultSync ?? cfg.ticketVault !== true), status),
    hint(t('Ändert die Notiz ein anderer deiner PCs, trägt der HUB das hier nach. Löschst du eine, liegt sie auf den anderen im Papierkorb „.trash“. Was du nicht mehr freigibst, verschwindet vom Server, die Dateien bleiben.')))
  page.appendChild(root)
  paintScope()
  paintSync()
  loadFolders()
  api.ticketAiKnowledge().then(showVaultInfo).catch(() => {})
}

/** Für „Speichern“. */
export function knowledgeSettings () {
  const some = $('cfg-vault-scope').value === 'some'
  const on = $('cfg-ticket-vault').checked
  const sync = $('cfg-vault-sync').checked
  return {
    ticketVault: on,
    ticketVaultPath: $('cfg-ticket-vault-path').value.trim(),
    ticketVaultFolders: some ? [...$('vault-folders').querySelectorAll('input:checked')].map((box) => box.dataset.folder) : null,
    // Noch nie entschieden und hier nichts eingeschaltet: Danach fragt der Assistent (setup-wizard.js).
    ticketVaultSync: !on || (saved.ticketVaultSync == null && saved.ticketVault === true && !sync) ? saved.ticketVaultSync ?? null : sync
  }
}

/* ------------------------------------------------------------- ordner */

function paintScope () {
  root.querySelector('.vault-folders').hidden = root.querySelector('#cfg-vault-scope').value !== 'some'
}

/** Ankreuzliste mit den obersten Ordnern. Erlaubte, die es gerade nicht gibt (Laufwerk fehlt), bleiben stehen. */
async function loadFolders () {
  const mine = ++loading
  const path = root.querySelector('#cfg-ticket-vault-path').value
  const res = await api.ticketAiVaultFolders(path).catch((err) => ({ ok: false, error: err.message }))
  if (mine !== loading) return
  const box = root.querySelector('.vault-folders')
  if (res.ok === false) {
    box.replaceChildren(el('p', 'test-result problem', res.error))
    return
  }
  // Was schon angekreuzt ist, gilt weiter, auch wenn es noch nicht gespeichert ist.
  const ticked = new Set([...(allowed || []), ...[...box.querySelectorAll('input:checked')].map((x) => x.dataset.folder)])
  const counts = new Map([...res.folders.map((f) => [f.name, f.notes]), ['', res.loose]])
  const names = [...new Set([...res.folders.map((f) => f.name), ...(allowed || []).filter(Boolean)])]
  box.replaceChildren(...[...names, ''].map((name, i) => {
    const line = el('label', 'vault-folder')
    const tick = el('input')
    tick.type = 'checkbox'
    tick.id = `cfg-vault-folder-${i}`
    tick.dataset.folder = name
    tick.checked = ticked.has(name)
    line.append(tick, el('span', null, name || t('Notizen ohne Ordner')))
    line.appendChild(el('span', 'tt-muted', counts.has(name) ? counts.get(name).toLocaleString(locale()) : t('nicht gefunden')))
    return line
  }))
  root.dispatchEvent(new CustomEvent('hub:folders', { bubbles: true }))
}

/* ------------------------------------------------------------- anzeige */

function showInfo (text, problem = false) {
  const info = $('cfg-vault-info')
  if (!info) return
  info.textContent = text
  info.className = problem ? 'test-result problem' : 'test-result'
}

/** Wo die Wissensdatenbank liegt und wie viele Notizen die KI darin sieht. */
export function showVaultInfo (k) {
  const count = k.vaultPages || 0
  const stand = k.vaultEnabled ? tn(count, '{n} Notiz für die KI lesbar', '{n} Notizen für die KI lesbar', { n: count.toLocaleString(locale()) }) : t('ausgeschaltet')
  showInfo(k.vaultError || `${k.vaultPath} · ${stand}`, !!k.vaultError)
}

function syncText () {
  if (!team.connected) return [t('Dieser PC ist mit keinem Sync-Server verbunden (Einstellungen → Team-Sync).')]
  const { state = '', count = 0, solved = 0, skipped = 0, error = '' } = team.notes || {}
  if (state === 'ok') {
    const parts = [tn(count, '{n} Notiz', '{n} Notizen', { n: count.toLocaleString(locale()) }), tn(solved, '{n} gelöstes Ticket', '{n} gelöste Tickets', { n: solved.toLocaleString(locale()) })]
    if (skipped) parts.push(tn(skipped, '{n} zu grosse Notiz bleibt hier', '{n} zu grosse Notizen bleiben hier', { n: skipped.toLocaleString(locale()) }))
    return [t('Im Profil: {what} ✓', { what: parts.join(', ') }), 'ok']
  }
  if (state === 'ask') return [t('Noch nicht übernommen. Schalte es hier ein, oder der HUB fragt dich beim nächsten Start.')]
  if (state === 'key') return [t('Dieser PC hat den Schlüssel für deine Notizen noch nicht. Trenne ihn unter Team-Sync und verbinde ihn neu, mit „Weiteren PC verbinden“ von dem PC aus, auf dem der Abgleich läuft.'), 'problem']
  if (state === 'old') return [t('Der Sync-Server ist zu alt dafür. Nach dem Aktualisieren des Servers geht es von selbst.'), 'problem']
  if (state === 'error') return [error, 'problem']
  return [state === 'off' ? t('ausgeschaltet') : '']
}

function paintSync () {
  const node = root.querySelector('.vault-sync')
  const [text, kind = ''] = syncText()
  if (node.textContent !== text) node.textContent = text
  node.className = `vault-sync test-result ${kind}`
}

onTeam(() => { if (root?.isConnected) paintSync() })
on('ticketai.knowledge', (k) => { if (root?.isConnected) showVaultInfo(k) }) // im Hintergrund neu gelesen
