// Firmenprofil: Name, Logo und Standardeinstellungen, die ein Admin über den Team-Sync freigibt.
// Beim Beitritt gelten die Vorgaben (setup-wizard.js); ändert sie der Admin später, zieht nach, was hier
// niemand selbst geändert hat. Die Regeln dazu stehen in company-merge.js. Tickets, Stati und Notizen
// der eigenen Tickets berührt das Firmenprofil nie.

import { api } from './api.js'
import { state, saveConfig, saveTicketStatus, markPipelines, dataChanged } from './state.js'
import { team } from './team-sync.js'
import { cleanProfile, settingsFrom, joinSettings, updateSettings, keepTokenHome, same } from './company-merge.js'
import { $, el } from './util.js'

/** Zuletzt übernommener Stand; profile null = kein Firmenprofil. */
export const company = { rev: 0, profile: null }

/** Antwort des Hosts; ein Fehler darin wird zur Ausnahme. */
export async function must (call) {
  const res = await call
  if (!res.ok) throw new Error(res.error)
  return res
}

/* --------------------------------------------------------------- marke */

let originalBrand = null

/** Logo und Name der Firma oben links und in der Taskleiste; ohne Firma wie immer. */
function showBrand () {
  const brand = $('go-hub')
  originalBrand ??= [...brand.childNodes]
  const { name = '', logo = '', icon = '' } = company.profile || {}
  const [mark, text] = originalBrand
  let picture = mark
  if (logo) {
    picture = el('img', 'brand-logo')
    picture.src = logo
    picture.alt = ''
  }
  brand.replaceChildren(picture, name ? document.createTextNode(name) : text)
  api.setBrand(name, icon).catch(() => {})
}

/** Prompts, die vom Standard des HUB abweichen: { id: Text }. Sie stehen nicht in config.json, darum eigens geholt. */
let prompts = {}
let own = {}

export async function loadPrompts () {
  const list = (await must(api.aiPrompts())).prompts
  prompts = Object.fromEntries(list.filter((p) => p.text !== p.hub).map((p) => [p.id, p.text]))
  own = Object.fromEntries(list.filter((p) => p.custom).map((p) => [p.id, p.text]))
}

/** Eigene Fassungen, ohne die der Firma (my-profile.js). */
export const ownPrompts = () => own

/** Was ich freigeben könnte: meine Einstellungen samt Prompts. */
const mySettings = (sections) => settingsFrom({ ...state.config, prompts }, sections)

async function remember (rev, profile) {
  Object.assign(company, { rev, profile })
  showBrand()
  await must(api.companyRemember({ rev, profile }))
}

/** Beim Start: den zuletzt übernommenen Stand laden. Ohne Verbindung zum Server bleibt er gültig. */
export async function loadCompany () {
  const { applied } = await must(api.companyApplied())
  Object.assign(company, { rev: applied.rev || 0, profile: cleanProfile(applied.profile) })
  showBrand()
  await loadPrompts()
}

/** Verbindung getrennt: Der Host hat seine Kopie schon gelöscht. Die Einstellungen bleiben, wie sie sind. */
export function forgetCompany () {
  Object.assign(company, { rev: 0, profile: null })
  showBrand()
}

/* ---------------------------------------------------------- übernehmen */

export async function fetchCompany () {
  const { rev, profile } = await must(api.company())
  return { rev, profile: cleanProfile(profile) }
}

export async function applySettings (changes) {
  if (!Object.keys(changes).length) return
  await saveConfig(keepTokenHome(state.config, changes))
  // Neue Pipelines gleich auf die Tickets anwenden, Kurzanzeigen nachziehen.
  if (!markPipelines(state.issues)) saveTicketStatus()
  dataChanged()
  window.dispatchEvent(new Event('hub:company'))
}

export const usedStatuses = () => new Set(Object.values(state.ticketStatus).map((e) => e.status).filter(Boolean))

/** Beitritt: Es gelten die Vorgaben. Vorher wandert eine Kopie der eigenen Einstellungen nach backup\. */
export async function joinCompany ({ rev, profile }, fresh) {
  await must(api.backupConfig())
  // Die Eintritts-Pipeline legt der HUB sonst einmal von selbst an – ob es sie gibt, bestimmt hier die Firma.
  await applySettings({ ...joinSettings(state.config, profile.settings, { used: usedStatuses(), fresh }), onboardingAdded: true })
  await remember(rev, profile)
  await usePrompts()
}

/** Weiterer PC: Meine Einstellungen kommen aus dem eigenen Profil, von der Firma nur Name, Logo und die Grundlage zum Vergleichen. */
export async function followCompany ({ rev, profile }) {
  await saveConfig({ onboardingAdded: true })
  await remember(rev, profile)
  await loadPrompts()
}

/** Prompts der Firma gelten, sobald ihr Profil gespeichert ist. Eigene Fassungen davon fallen weg (Kopie in backup\). */
async function usePrompts (all = false) {
  await must(api.companyPrompts(all))
  await loadPrompts()
}

/** Alles wieder wie von der Firma vorgegeben; eigene Reiter, Pipelines und Prompts fallen weg (Kopie in backup\). */
export async function resetToCompany () {
  await must(api.backupConfig())
  const bare = { ...state.config, ownStatuses: state.config.ownStatuses.filter((s) => usedStatuses().has(s.id)), pipelines: [], ticketTabs: [] }
  await applySettings(joinSettings(bare, company.profile.settings, { used: usedStatuses() }))
  await usePrompts(true)
}

/* ------------------------------------------------------- neuer stand */

let checking = false
let retryAt = 0
let options = { busy: () => false, adopt: () => {} }

/**
 * busy(): gerade nicht übernehmen (Ungespeichertes in den Einstellungen).
 * adopt(found): Das Team hat zum ersten Mal ein Firmenprofil – der Assistent zeigt es, bevor es gilt.
 */
export function watchCompany (handlers) {
  options = handlers
  setInterval(check, 3000)
}

async function check () {
  const changed = team.connected && !team.error && team.company != null && team.company !== company.rev
  if (!changed || checking || Date.now() < retryAt || options.busy()) return
  checking = true
  try {
    const found = await fetchCompany()
    if (found.profile && !company.profile) await options.adopt(found)
    else {
      if (found.profile) await applySettings(updateSettings(state.config, company.profile.settings, found.profile.settings))
      await remember(found.rev, found.profile)
      await loadPrompts()
      api.log(`firmenprofil: Stand ${found.rev} übernommen`)
    }
  } catch (err) {
    retryAt = Date.now() + 60_000
    api.log(`firmenprofil FEHLER: ${err.message}`)
  } finally {
    checking = false
  }
}

/* ----------------------------------------------------------- freigeben */

/** Meine gespeicherten Einstellungen als Standard für alle veröffentlichen (nur Admins). */
export async function publishCompany ({ name, logo, icon, ask, sections }) {
  await loadPrompts()
  const profile = cleanProfile({ name, logo, icon, ask, sections, settings: mySettings(sections) })
  const { rev } = await must(api.companyPublish(company.rev, profile))
  await remember(rev, profile)
  await usePrompts() // gleicher Text, aber ab jetzt der der Firma: Ändert ihn ein anderer Admin, zieht er hier nach
}

/** Weichen meine Einstellungen von dem ab, was ich für alle freigegeben habe? */
export const differsFromCompany = () => !!company.profile && !same(mySettings(company.profile.sections), company.profile.settings)

/* ---------------------------------------------------------------- logo */

function draw (image, width, height) {
  const canvas = el('canvas')
  canvas.width = width
  canvas.height = height
  const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight)
  const [w, h] = [image.naturalWidth * scale, image.naturalHeight * scale]
  const ctx = canvas.getContext('2d')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h)
  return canvas.toDataURL('image/png')
}

/** Bilddatei → { logo, icon } als PNG: das Logo höchstens 96 px hoch, das Symbol quadratisch für die Taskleiste. */
export async function readLogo (file) {
  const url = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
  const image = new Image()
  image.src = url
  await image.decode()
  // SVG ohne eigene Grösse melden 0: dann quadratisch.
  const ratio = image.naturalWidth && image.naturalHeight ? image.naturalWidth / image.naturalHeight : 1
  const height = Math.round(Math.min(96, 400 / ratio))
  return { logo: draw(image, Math.round(height * ratio), height), icon: draw(image, 64, 64) }
}
