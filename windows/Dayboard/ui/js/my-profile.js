// Mein privates Profil: die eigenen Einstellungen liegen verschlüsselt auf dem Sync-Server und sind auf allen eigenen
// PCs gleich. Nach dem Beitritt geht hinauf, was auf diesem PC steht; ein weiterer PC bekommt es von dort.
// Was dazugehört und wie zusammengeführt wird, steht in company-merge.js (personal…), gesendet und verschlüsselt
// wird im Host (Core/NoteSync.cs). Tokens und der Link zum Kalender gehören nie dazu.

import { api } from './api.js'
import { state } from './state.js'
import { team } from './team-sync.js'
import { must, applySettings, loadPrompts, ownPrompts } from './company.js'
import { personalFrom, joinPersonal, updatePersonal, same } from './company-merge.js'
import { applyAppearance } from './appearance.js'

/** Zuletzt gemeinsamer Stand: { rev, settings, held }. held: Adressen, die hier wegen eines Tokens nicht gelten. */
let applied = { rev: 0, settings: null }
let loadedFor = null
let seen = 0

/** Beim Trennen löscht der Host seine Kopie, ein neues Profil fängt also leer an. */
async function loadApplied () {
  if (loadedFor === team.me) return
  applied = { rev: 0, settings: null, ...(await must(api.mineApplied())).applied }
  loadedFor = team.me
  seen = 0
}

async function remember (rev, settings, held = {}) {
  applied = { rev, settings, held }
  await must(api.mineRemember(applied))
}

function mine () {
  const now = personalFrom(state.config, ownPrompts())
  // Eine Adresse, die dieser PC nicht übernehmen darf (dein Token gehört zu einer anderen), bleibt im Profil stehen.
  for (const [kind, { here, there }] of Object.entries(applied.held || {})) {
    if (now[kind]?.baseUrl === here) now[kind] = { ...now[kind], baseUrl: there }
  }
  if (applied.settings?.notes) now.notes = true // auch wenn dieser PC die Wissensdatenbank nicht nutzt
  return now
}

/** Meine Einstellungen aus dem Profil: { rev, settings }; settings null, wenn es noch keine gibt. */
export const fetchMine = () => must(api.mine())

async function apply (changes, prompts, settings, rev) {
  for (const [id, text] of Object.entries(prompts)) await must(api.aiPromptSet(id, text))
  await loadPrompts()
  await applySettings(changes)
  applyAppearance(state.config)
  const held = {}
  for (const kind of ['jira', 'confluence']) {
    const [here, there] = [state.config[kind]?.baseUrl || '', settings[kind]?.baseUrl || '']
    if (there && here && here !== there && changes[kind]?.baseUrl === there) held[kind] = { here, there }
  }
  await remember(rev, settings, held)
}

/** Erster Kontakt dieses PCs mit einem vorhandenen Profil: Es gilt das Profil, was es nicht kennt, bleibt dahinter stehen. */
export async function takeMine ({ rev, settings }, used) {
  await must(api.backupConfig())
  const { changes, prompts } = joinPersonal(state.config, settings, used)
  await apply(changes, prompts, settings, rev)
}

async function merge ({ rev, settings }) {
  const before = mine()
  const unchanged = same(before, applied.settings)
  const { changes, prompts } = updatePersonal(state.config, ownPrompts(), applied.settings, settings)
  await apply(changes, prompts, settings, rev)
  api.log(`eigenes profil: Stand ${rev} übernommen`)
  // Hier war nichts geändert: Was jetzt noch abweicht, liegt an diesem PC und soll nicht zwischen den PCs hin und her gehen.
  if (unchanged && !same(mine(), settings)) await remember(rev, mine(), applied.held)
}

async function exchange (notesRev, used) {
  await loadApplied()
  const now = mine()
  if (!applied.settings) {
    const found = await fetchMine()
    if (found.settings) return takeMine(found, used())
    const res = await must(api.mineSave(found.rev, now))
    if (res.saved) await remember(res.rev, now)
    return
  }
  if (!same(now, applied.settings)) {
    const res = await must(api.mineSave(applied.rev, now))
    if (res.saved) return remember(res.rev, now, applied.held)
    return merge(await fetchMine()) // ein anderer PC war schneller; der Rest geht beim nächsten Mal hinauf
  }
  if (notesRev > seen) {
    const found = await fetchMine()
    if (found.settings && found.rev > applied.rev) await merge(found)
    seen = notesRev
  }
}

/**
 * Läuft neben dem Abgleich der Tickets. busy(): gerade nicht (Ungespeichertes in den Einstellungen, Assistent offen).
 * used(): IDs der Stati, die an eigenen Tickets hängen.
 */
export function watchMine ({ busy, used }) {
  let running = false
  let retryAt = 0
  setInterval(async () => {
    const rev = team.notes?.rev
    if (running || !team.connected || team.error || rev == null || team.notes.state === 'key' || Date.now() < retryAt || busy()) return
    running = true
    try {
      await exchange(rev, used)
    } catch (err) {
      retryAt = Date.now() + 60_000
      api.log(`eigenes profil FEHLER: ${err.message}`)
    } finally {
      running = false
    }
  }, 3000)
}
