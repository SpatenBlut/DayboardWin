// Team-Sync: hält die eigenen Ticket-Einträge mit dem Sync-Server gleich und holt die der anderen.
// Alle 5 Sekunden ein Abgleich, es gehen nur Änderungen hin und her. Verschlüsselt, gesendet und
// zwischengespeichert wird im Host (Core/TeamSync.cs); was geteilt wird, steht in team-merge.js.
//
// Einträge sind Name → Wert. Neue Dinge zum Abgleichen bekommen einen neuen Namen, der Server bleibt gleich:
//   t:SUP-123   geteilter Teil des Ticket-Eintrags
//   profile     { name, fields, jira }: fields sind die Angaben, nach denen die Firma fragt, jira der eigene Benutzer dort
//   queue       { keys }: welche Tickets in der Queue stehen, nur die Nummern
//   defs        { statuses, pipelines }: Namen, Farben und Schritte – ohne Parameter und Automationen
//
// Die Notizen der KI laufen daneben im Host (Core/NoteSync.cs), verschlüsselt mit einem Schlüssel, den nur man selbst hat.

import { api } from './api.js'
import { state, saveTicketStatus, dataChanged } from './state.js'
import { shared, same, merge, applyShared } from './team-merge.js'

const INTERVAL = 5000
const MAX_WAIT = 60_000
const TICKET = 't:'

export const team = {
  connected: false,
  url: '',
  me: '',
  role: '',
  users: [], // [{ id, role }]
  people: new Map(), // Benutzer → Map(Name → Wert), auch ich selbst
  error: '',
  removed: false, // der Server kennt diesen PC nicht mehr
  jira: '', // wer ich in Jira bin (assigneeKey), damit die anderen meine Tickets erkennen
  company: null, // Stand des Firmenprofils auf dem Server (company.js); null: noch unbekannt oder Server zu alt
  notes: null, // Abgleich des Ordners AI: { state, count, error } (Core/NoteSync.cs)
  syncedAt: null
}

const listeners = new Set()
/** fn({ own, people }): eigene Tickets geändert; Einträge anderer, Mitglieder oder Verbindung geändert. Liefert die Abmeldung. */
export function onTeam (fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
const emit = (what) => { for (const fn of listeners) fn(what) }

const recordsOf = (user) => {
  if (!team.people.has(user)) team.people.set(user, new Map())
  return team.people.get(user)
}

/* ------------------------------------------------------------- eigenes */

const noIssues = state.issues // leer, bis Jira das erste Mal geantwortet hat
let sentOnce = {} // profile, queue, defs: was dieser PC zuletzt geschickt hat

const hasRemoteSites = (pipeline) => (pipeline.params || []).some((p) => p.type === 'sites' && (p.rows || []).some((r) => r.remote))

function ownDetails () {
  const cfg = state.config || {}
  const details = {
    profile: { name: String(cfg.userName || '').trim().slice(0, 40), fields: cfg.profileFields || {}, jira: team.jira },
    defs: {
      statuses: (cfg.ownStatuses || []).map((s) => ({ id: s.id, label: s.label || s.menu || '', color: s.color || '' })),
      pipelines: (cfg.pipelines || []).map((p) => ({
        id: p.id,
        name: p.name || '',
        remoteSites: hasRemoteSites(p),
        steps: (p.steps || []).map((s) => ({ id: s.id, label: s.label || '', ...(s.where ? { where: s.where } : {}) }))
      }))
    }
  }
  if (state.issues !== noIssues) details.queue = { keys: state.issues.map((i) => i.key).sort() }
  return details
}

function changes () {
  const known = recordsOf(team.me)
  const out = []
  const keys = new Set(Object.keys(state.ticketStatus))
  for (const name of known.keys()) if (name.startsWith(TICKET)) keys.add(name.slice(TICKET.length))
  for (const key of keys) {
    const value = shared(state.ticketStatus[key])
    if (!same(value, known.get(TICKET + key))) out.push({ name: TICKET + key, value })
  }
  // Einstellungen gehören dem PC: nur senden, was sich hier geändert hat – zwei PCs überschrieben sich sonst abwechselnd.
  for (const [name, value] of Object.entries(ownDetails())) {
    if (!same(value, sentOnce[name]) && !same(value, known.get(name))) out.push({ name, value })
    sentOnce[name] = value
  }
  return out
}

let identity = { access: '', retryAt: 0 }

/** Wer ich in Jira bin. Nebenher, damit ein langsames Jira den Abgleich nicht aufhält. */
async function whoAmI () {
  const { baseUrl = '', token = '' } = state.config?.jira || {}
  const access = token ? `${baseUrl}\n${token}` : ''
  if (!access || access === identity.access || Date.now() < identity.retryAt) return
  identity.retryAt = Date.now() + MAX_WAIT
  const res = await api.ticketsMe().catch(() => null)
  if (!res?.key) return
  identity = { access, retryAt: 0 }
  team.jira = res.key
}

/** Eintrag von mir ist gekommen: von einem anderen PC, oder meiner als Bestätigung. true, wenn sich lokal etwas änderte. */
function takeOwn (name, value) {
  const known = recordsOf(team.me)
  if (!name.startsWith(TICKET)) {
    known.set(name, value)
    return false
  }
  const key = name.slice(TICKET.length)
  const theirs = shared(value)
  const mine = shared(state.ticketStatus[key])
  const result = merge(known.get(name), mine, theirs)
  if (theirs) known.set(name, theirs)
  else known.delete(name)
  if (same(result, mine)) return false
  const entry = applyShared(state.ticketStatus[key], result)
  if (entry) state.ticketStatus[key] = entry
  else delete state.ticketStatus[key]
  return true
}

/* ------------------------------------------------------------ abgleich */

let timer = null
let running = false
let failures = 0
let session = 0 // steigt beim Verbinden und Trennen: Eine Antwort von vorher zählt nicht mehr

function schedule (ms = INTERVAL) {
  clearTimeout(timer)
  if (team.connected && !team.removed) timer = setTimeout(exchange, ms)
}

async function exchange () {
  if (running || !team.connected) return
  running = true
  whoAmI()
  const mine = session
  const wasSent = { ...sentOnce }
  const look = () => JSON.stringify([team.error, team.users, team.company, team.notes])
  const before = look()
  let own = false
  let people = false
  try {
    const res = await api.teamExchange(changes())
    if (mine !== session) return
    if (!res.ok) throw Object.assign(new Error(res.error), { removed: res.removed })
    if (res.reset) {
      team.people.clear()
      people = true
    }
    for (const { user, name, value } of res.records) {
      if (user === team.me) own = takeOwn(name, value) || own
      else {
        if (value === null) recordsOf(user).delete(name)
        else recordsOf(user).set(name, value)
        people = true
      }
    }
    team.users = res.users
    team.role = res.role
    team.company = res.company
    team.notes = res.notes
    const present = new Set(res.users.map((u) => u.id))
    for (const user of [...team.people.keys()]) if (!present.has(user)) team.people.delete(user)
    team.error = ''
    team.syncedAt = new Date()
    failures = 0
    if (own) await saveTicketStatus()
    if (own || people) dataChanged()
  } catch (err) {
    if (mine !== session) return
    sentOnce = wasSent
    failures++
    team.error = err.message
    team.removed = !!err.removed
  } finally {
    running = false
    // Server weg: in grösser werdenden Abständen weiter versuchen. Lokal geht alles normal weiter.
    schedule(Math.min(MAX_WAIT, INTERVAL * 2 ** Math.min(failures, 5)))
  }
  if (own || people || before !== look()) emit({ own, people })
}

/* ---------------------------------------------------------- verbindung */

async function open () {
  session++
  clearTimeout(timer)
  sentOnce = {}
  failures = 0
  team.people.clear()
  Object.assign(team, { connected: false, users: [], error: '', removed: false, company: null, notes: null, syncedAt: null })
  const res = await api.teamOpen()
  if (!res.ok) throw new Error(res.error)
  Object.assign(team, { connected: res.connected, url: res.url || '', me: res.user || '', role: res.role || '' })
  for (const { user, name, value } of res.records || []) {
    if (value !== null) recordsOf(user).set(name, user === team.me && name.startsWith(TICKET) ? shared(value) : value)
  }
  team.jira ||= recordsOf(team.me).get('profile')?.jira || ''
  // Lokale Datei leer, obwohl schon abgeglichen wurde: Sie ging verloren. Zurückholen statt überall löschen.
  const known = team.connected ? [...recordsOf(team.me)].filter(([name]) => name.startsWith(TICKET)) : []
  if (known.length > 2 && !Object.keys(state.ticketStatus).length) {
    for (const [name, value] of known) state.ticketStatus[name.slice(TICKET.length)] = applyShared(null, value)
    api.log(`team-sync: lokale Ticket-Einträge waren leer, ${known.length} zurückgeholt`)
    await saveTicketStatus()
    dataChanged()
  }
  schedule(0)
  emit({ own: false, people: true })
}

/** Beim Start (main.js), sobald die Ticket-Einträge geladen sind, und nach dem Beitritt (setup-wizard.js). */
export const initTeamSync = () => open().catch((err) => api.log(`team-sync starten FEHLER: ${err.message}`))

export async function leaveTeam () {
  const res = await api.teamLeave()
  if (!res.ok) throw new Error(res.error)
  await open()
}

/** kind: 'member' (neues Profil) oder 'device' (weiterer PC für mein Profil). Liefert { url, code, link }. */
export async function inviteToTeam (kind) {
  const res = await api.teamInvite(kind)
  if (!res.ok) throw new Error(res.error)
  return res
}

export async function removeFromTeam (user) {
  const res = await api.teamRemoveUser(user)
  if (!res.ok) throw new Error(res.error)
  schedule(0)
}
