// Assistent beim ersten Start: einer Firma beitreten (oder nicht), ihr Profil übernehmen, sich selbst vorstellen,
// dann Jira und Confluence verbinden und vorhandene Notizen ins eigene Profil übernehmen. Wer den HUB schon benutzt,
// wird nach dem Update einmal gefragt. Ein weiterer PC bekommt statt der Vorgaben der Firma das eigene Profil.
// Einstellungen → Team-Sync öffnet ihn beim Schritt „Beitreten“.
//
// config.setupStep merkt sich, wo es weitergeht, falls die App dazwischen zugeht oder die Sprache wechselt.
// config.companyAsked: schon gefragt. config.setupSkipped: { jira|confluence: Adresse }, bewusst übersprungen.

import { api } from './api.js'
import { state, saveConfig } from './state.js'
import { team, initTeamSync } from './team-sync.js'
import { company, must, fetchCompany, joinCompany, followCompany, publishCompany, usedStatuses } from './company.js'
import { fetchMine, takeMine } from './my-profile.js'
import { logoPicker } from './settings-company.js'
import { SECTIONS, addressWithoutToken } from './company-merge.js'
import { applyAppearance } from './appearance.js'
import { BRAND_ICON } from './settings-info.js'
import { $, el, icon } from './util.js'
import { language, locale, reloadInLanguage, t, tn } from './i18n.js'

let open = false
export const isSetupOpen = () => open

/* ------------------------------------------------------------- fenster */

/**
 * Ein Schritt. run() bei „Weiter“: sein Ergebnis ist das des Schritts, ein Fehler bleibt stehen und man kann es
 * noch einmal versuchen. other: zweiter Knopf (überspringen, zurück), liefert null.
 */
function step ({ heading, text, body = [], submit, run, other, error = '', picture = null }) {
  return new Promise((resolve) => {
    const overlay = $('welcome')
    const modal = el('form', 'modal welcome setup')
    modal.setAttribute('role', 'dialog')
    modal.setAttribute('aria-modal', 'true')
    modal.setAttribute('aria-label', heading)
    modal.autocomplete = 'off'

    const problem = el('p', 'setup-problem', error)
    problem.setAttribute('role', 'alert')
    const go = el('button', 'btn btn-primary', submit)
    go.type = 'submit'
    const skip = other ? el('button', 'btn btn-ghost', other) : null
    if (skip) {
      skip.type = 'button'
      skip.addEventListener('click', () => resolve(null))
    }
    modal.append(picture || brandPicture(), el('h2', null, heading), el('p', null, text), ...body, problem, go, ...(skip ? [skip] : []))
    modal.addEventListener('submit', async (e) => {
      e.preventDefault()
      if (go.disabled) return
      go.disabled = true
      if (skip) skip.disabled = true
      go.textContent = t('Einen Moment …')
      problem.textContent = ''
      try {
        resolve(await run())
      } catch (err) {
        problem.textContent = err.message
        go.textContent = submit
        go.disabled = false
        if (skip) skip.disabled = false
      }
    })
    overlay.replaceChildren(modal)
    overlay.hidden = false
    ;(modal.querySelector('input:not([type=file])') || go).focus()
  })
}

function brandPicture () {
  if (!company.profile?.logo) return icon(BRAND_ICON)
  const img = el('img', 'setup-logo')
  img.src = company.profile.logo
  img.alt = company.profile.name
  return img
}

function field (label, value = '', { placeholder = '', type = 'text' } = {}) {
  const wrap = el('label', 'setup-field')
  const input = el('input')
  Object.assign(input, { type, value, placeholder, spellcheck: false, autocomplete: 'off' })
  wrap.append(el('span', null, label), input)
  return { wrap, input, value: () => input.value.trim() }
}

/* ------------------------------------------------------------ schritte */

const askCompany = () => step({
  heading: t('Willkommen im HUB'),
  text: t('Möchtest du einer Firma oder einem Team beitreten? Dann übernimmt der HUB deren Einstellungen, und ihr seht gegenseitig den Stand eurer Tickets.'),
  submit: t('Firma beitreten'),
  run: () => 'join',
  other: t('Ohne Firma weiter')
})

function askCode () {
  const url = field(t('Adresse des Servers'), '', { placeholder: 'https://sync.example.com' })
  const code = field(t('Code'), '', { placeholder: 'XXXXX-XXXXX-XXXXX-XXXXX' })
  // Kopierte Einladung („https://…/#CODE“) gleich auf beide Felder verteilen.
  url.input.addEventListener('input', () => {
    const [, address, rest] = /^\s*(https?:\/\/[^#\s]+?)\/?#(\S+)\s*$/.exec(url.input.value) || []
    if (rest) [url.input.value, code.input.value] = [address, rest]
  })
  return step({
    heading: t('Firma beitreten'),
    text: t('Beides bekommst du von deiner Firma. Der Code gilt einmal. Wenn du den Server selbst aufgesetzt hast, nimm den Einrichtungscode aus seinem Protokoll.'),
    body: [url.wrap, code.wrap],
    submit: t('Beitreten'),
    run: () => must(api.teamJoin(url.value(), code.value())),
    other: t('Zurück')
  })
}

/** Erstes Mitglied: Die eigenen Einstellungen werden zum Standard der Firma. */
export function createCompany () {
  const name = field(t('Name, der oben links steht'), '', { placeholder: t('z. B. HUB Muster AG') })
  const logo = logoPicker()
  const logoField = el('div', 'setup-field')
  logoField.append(el('span', null, t('Logo (freiwillig)')), logo.node)
  return step({
    heading: t('Firma einrichten'),
    text: t('Du bist das erste Mitglied. Deine jetzigen Einstellungen werden zum Standard für alle, die beitreten: Reiter, Pipelines, Stati, Prompts der KI und Adressen. Zugänge und Notizen gehören nicht dazu.'),
    body: [name.wrap, logoField],
    submit: t('Firmenprofil anlegen'),
    run: async () => {
      if (!name.value()) throw new Error(t('Bitte einen Namen eintragen.'))
      await publishCompany({ name: name.value(), ...logo.value(), ask: [], sections: Object.keys(SECTIONS) })
      return true
    },
    other: t('Später')
  })
}

/** Firmenprofil zeigen und übernehmen. */
async function welcomeTo (found, fresh) {
  const img = found.profile.logo ? Object.assign(el('img', 'setup-logo'), { src: found.profile.logo, alt: found.profile.name }) : null
  const before = language()
  await step({
    heading: found.profile.name ? t('Willkommen bei {name}', { name: found.profile.name }) : t('Willkommen im Team'),
    text: fresh
      ? t('Der HUB richtet sich jetzt so ein, wie es deine Firma vorgibt. Ändern kannst du danach alles.')
      : t('Reiter, Pipelines, Stati, Prompts der KI und Adressen kommen jetzt von deiner Firma. Der Stand deiner Tickets, deine Notizen und deine Zugänge bleiben, wie sie sind.'),
    picture: img,
    submit: t('Übernehmen'),
    run: async () => {
      await joinCompany(found, fresh)
      await saveConfig({ setupStep: 'profile' })
      return true
    }
  })
  await continueInLanguage(fresh, before)
}

/** Neue Installation mit anderer Sprache: Oberfläche neu laden, es geht beim Schritt „profile“ weiter. */
async function continueInLanguage (fresh, before) {
  applyAppearance(state.config)
  if (!fresh || !state.config.language || state.config.language === before) return
  reloadInLanguage(state.config.language)
  await new Promise(() => {})
}

/** Dieser PC gehört zu einem Profil, das es schon gibt: Es kommt mit allem, was ich auf dem anderen PC eingestellt habe. */
async function welcomeBack (found, own, fresh) {
  const before = language()
  await step({
    heading: t('Willkommen zurück'),
    text: t('Deine Einstellungen kommen aus deinem Profil: Reiter, Pipelines, Stati, Prompts und Darstellung. Was nur auf diesem PC steht, bleibt zusätzlich erhalten.'),
    submit: t('Übernehmen'),
    run: async () => {
      if (found.profile) await followCompany(found)
      await takeMine(own, usedStatuses())
      await saveConfig({ setupStep: 'profile', ...(own.settings.notes ? { profileNotes: true } : {}) })
      return true
    }
  })
  await continueInLanguage(fresh, before)
}

async function companyStep (fresh) {
  for (;;) {
    let found
    try {
      found = await fetchCompany()
    } catch (err) {
      const again = await step({ heading: t('Firmenprofil nicht geladen'), text: t('Die Verbindung steht, aber das Profil der Firma kam nicht an.'), error: err.message, submit: t('Erneut versuchen'), run: () => true, other: t('Ohne weiter') })
      if (again) continue
      return
    }
    const own = await fetchMine().catch((err) => { api.log(`eigenes profil laden FEHLER: ${err.message}`); return null })
    if (own?.settings) await welcomeBack(found, own, fresh)
    else if (found.profile) await welcomeTo(found, fresh)
    return
  }
}

/** Mein Name im Team, falls dieses Profil auf einem anderen PC schon einen hat. */
async function knownName () {
  if (state.config.userName) return state.config.userName
  const res = await api.teamExchange([]).catch(() => null)
  const { user } = await api.teamOpen().catch(() => ({}))
  return res?.records?.find((r) => r.user === user && r.name === 'profile')?.value?.name || ''
}

/** Vorhandene Notizen: zeigen, was gefunden wurde, und ins eigene Profil übernehmen. Einmal, danach steht es in den Einstellungen. */
async function notesStep () {
  const path = state.config.ticketVaultPath || ''
  const found = await must(api.ticketAiVaultFolders(path))
  const allowed = Array.isArray(state.config.ticketVaultFolders) ? new Set(state.config.ticketVaultFolders) : null
  const list = el('div', 'setup-notes')
  const line = (label, count, checked, locked = false) => {
    const row = el('label')
    const box = el('input')
    Object.assign(box, { type: 'checkbox', checked, disabled: locked })
    row.append(box, el('span', null, label), el('span', 'setup-count', tn(count, '{n} Notiz', '{n} Notizen', { n: count.toLocaleString(locale()) })))
    list.appendChild(row)
    return box
  }
  line(t('AI (Gedächtnis und Ticket-Verläufe)'), found.ai, true, true)
  const boxes = [
    ...found.folders.filter((f) => f.notes).map((f) => [f.name, line(f.name, f.notes, !allowed || allowed.has(f.name))]),
    ...(found.loose ? [['', line(t('Notizen ohne Ordner'), found.loose, !allowed || allowed.has(''))]] : [])
  ]
  const done = await step({
    heading: t('Deine Notizen ins Profil'),
    text: t('Die KI nutzt auf diesem PC schon Notizen. Sie kommen jetzt komprimiert und verschlüsselt in dein Profil auf dem Server, samt {n} gelösten Tickets. Lesen kannst nur du. Die Dateien hier bleiben liegen.', { n: found.solved.toLocaleString(locale()) }),
    body: [list, el('p', 'setup-hint', t('Was du abwählst, bleibt auf diesem PC, und die KI liest es nicht mehr.'))],
    submit: t('Übernehmen'),
    run: async () => {
      const off = boxes.filter(([, box]) => !box.checked).map(([name]) => name)
      const empty = found.folders.filter((f) => !f.notes).map((f) => f.name)
      // Nichts abgewählt: Es bleibt bei „alle Ordner, auch neue“. Sonst gilt die Liste.
      const folders = off.length || allowed ? [...boxes.filter(([, box]) => box.checked).map(([name]) => name), ...empty.filter((name) => !allowed || allowed.has(name))] : null
      await saveConfig({ ticketVaultSync: true, ticketVaultFolders: folders })
      return true
    },
    other: t('Nur auf diesem PC lassen')
  })
  if (!done) await saveConfig({ ticketVaultSync: false })
}

/** Weiterer PC: Im Profil liegen Notizen. Wohin damit? */
async function notesFromProfile () {
  const path = field(t('Ordner für deine Notizen'), state.config.ticketVaultPath || '', { placeholder: t('leer = eigener Ordner des HUB') })
  const pick = el('button', 'link-btn', t('Ordner wählen'))
  pick.type = 'button'
  pick.addEventListener('click', async () => { path.input.value = await api.pickFolder() || path.input.value })
  const done = await step({
    heading: t('Deine Notizen aus dem Profil'),
    text: t('Gedächtnis und Notizen der KI und deine freigegebenen Ordner liegen in deinem Profil. Der HUB legt sie auf diesem PC ab und hält sie gleich.'),
    body: [path.wrap, pick],
    submit: t('Übernehmen'),
    run: async () => {
      await saveConfig({ ticketVault: true, ticketVaultPath: path.value(), ticketVaultSync: true, profileNotes: false })
      return true
    },
    other: t('Auf diesem PC nicht')
  })
  if (!done) await saveConfig({ profileNotes: false })
}

/** Gibt es wegen der Notizen noch etwas zu fragen? */
const notesOpen = () => (state.config.ticketVault ? state.config.ticketVaultSync == null : state.config.profileNotes === true)
const askNotes = () => (state.config.ticketVault ? notesStep() : notesFromProfile())

async function profileStep (connected) {
  const name = field(t('Dein Name'), connected ? await knownName() : state.config.userName || '')
  name.input.maxLength = 40
  const saved = state.config.profileFields || {}
  const extra = (company.profile?.ask || []).map((f) => ({ ...f, ...field(f.required ? f.label : t('{label} (freiwillig)', { label: f.label }), saved[f.id] || '') }))
  await step({
    heading: connected ? t('Dein Profil') : t('Wie heisst du?'),
    text: connected ? t('So sehen dich die anderen im Team. Sie sehen auch Status, Notizen und Fortschritt deiner Tickets. Die Notizen der KI siehst nur du.') : t('Damit begrüsst dich der HUB – ändern kannst du es später unter Einstellungen → System.'),
    body: [name.wrap, ...extra.map((f) => f.wrap)],
    submit: t('Weiter'),
    run: async () => {
      if (!name.value()) throw new Error(t('Bitte deinen Namen eintragen.'))
      const missing = extra.find((f) => f.required && !f.value())
      if (missing) throw new Error(t('Bitte ausfüllen: {label}', { label: missing.label }))
      await saveConfig({ userName: name.value(), profileFields: { ...saved, ...Object.fromEntries(extra.map((f) => [f.id, f.value()])) } })
      return true
    }
  })
}

const ACCESS = {
  jira: {
    name: 'Jira',
    text: t('Mit deinem eigenen Zugang holt der HUB deine Tickets. Der Token bleibt verschlüsselt auf diesem PC.'),
    test: (url, token) => api.testJira(url, token),
    tokenPage: '/secure/ViewProfile.jspa?selectedTab=com.atlassian.pats.pats-plugin:jira-user-personal-access-tokens'
  },
  confluence: {
    name: 'Confluence',
    text: t('Damit kann der AI Chat eure Dokumentation lesen. Der HUB ändert dort nichts, und der Token bleibt verschlüsselt auf diesem PC.'),
    test: (url, token) => api.ticketAiTest(url, token),
    tokenPage: '/plugins/personalaccesstokens/usertokens.action'
  }
}

/** Meldung ohne den angehängten Rohtext des Servers („HTTP 401 (…): {"message":…}“). */
const brief = (message) => message.replace(/:\s*[{<][\s\S]*$/, '')

/** Jira oder Confluence verbinden. Ein vorhandener Zugang wird nur geprüft; klappt er, fällt der Schritt weg. */
async function accessStep (kind) {
  const { name, text, test, tokenPage } = ACCESS[kind]
  const now = state.config[kind] || {}
  const wanted = addressWithoutToken(state.config, company.profile?.settings, kind)
  let error = ''
  if (now.token && !wanted) {
    const res = await test(now.baseUrl, now.token).catch((err) => ({ ok: false, error: err.message }))
    if (res.ok) return
    error = t('Dein bisheriger Zugang funktioniert nicht: {error}', { error: brief(res.error) })
  }
  // Die Firma nennt kein Confluence: dann nicht danach fragen.
  if (kind === 'confluence' && company.profile && !wanted && !now.baseUrl) return

  const url = field(t('Adresse'), wanted || now.baseUrl || '', { placeholder: `https://${kind}.example.com` })
  const token = field('Personal Access Token', '', { type: 'password' })
  const make = el('button', 'link-btn', t('Token in {name} erstellen', { name }))
  make.type = 'button'
  make.addEventListener('click', () => { if (/^https?:\/\/\S+/.test(url.value())) api.openInBrowser(url.value().replace(/\/+$/, '') + tokenPage) })
  const done = await step({
    heading: t('{name} verbinden', { name }),
    text,
    error,
    body: [url.wrap, token.wrap, make],
    submit: t('Prüfen und verbinden'),
    run: async () => {
      if (!url.value() || !token.value()) throw new Error(t('Adresse und Token eintragen.'))
      await must(test(url.value(), token.value())).catch((err) => { throw new Error(brief(err.message)) })
      await saveConfig({ [kind]: { ...state.config[kind], baseUrl: url.value(), token: token.value() } })
      return true
    },
    other: t('Überspringen')
  })
  if (done && kind === 'confluence') api.ticketAiSync().catch((err) => api.log(`wissen abgleichen FEHLER: ${err.message}`))
  if (!done) await saveConfig({ setupSkipped: { ...state.config.setupSkipped, [kind]: wanted || 'ja' } })
}

/* -------------------------------------------------------------- ablauf */

async function run (work) {
  open = true
  try {
    await work()
    if (state.config.setupStep) await saveConfig({ setupStep: '' })
  } finally {
    open = false
    $('welcome').hidden = true
    $('welcome').replaceChildren()
  }
}

/** Ab dem Beitritt: Firmenprofil, eigenes Profil, Zugänge. */
async function afterJoin (from, fresh) {
  if (from === 'create' && await createCompany()) await saveConfig({ setupStep: 'profile' })
  if (from === 'company') await companyStep(fresh)
  // Auf einem weiteren PC steht das Profil schon, samt Angaben für die Firma.
  if (!state.config.userName || from === 'create' || !hasFields() || !(await fetchMine().catch(() => null))?.settings) await profileStep(true)
  await accessStep('jira')
  await accessStep('confluence')
  if (notesOpen()) await askNotes()
}

/** Sind alle Pflichtangaben der Firma da? */
const hasFields = () => !(company.profile?.ask || []).some((f) => f.required && !state.config.profileFields?.[f.id])

/** Adresse und Code fragen und beitreten. Liefert den nächsten Schritt, null bei „Zurück“. */
async function join () {
  const res = await askCode()
  if (!res) return null
  const next = res.first ? 'create' : 'company'
  await saveConfig({ setupStep: next, companyAsked: true })
  return next
}

/** Beim Start (main.js), vor dem ersten Abruf. true, wenn der Assistent zu sehen war. */
export async function setupIfNeeded () {
  const cfg = state.config
  const fresh = !(cfg.userName || '').trim()
  const { connected } = await must(api.teamOpen())
  if (connected && cfg.setupStep) {
    await run(() => afterJoin(cfg.setupStep, fresh))
    return true
  }
  if (!connected && (fresh || !cfg.companyAsked)) {
    await run(async () => {
      for (;;) {
        if (await askCompany()) {
          const next = await join()
          if (next) return afterJoin(next, fresh)
          continue // „Zurück“
        }
        await saveConfig({ companyAsked: true })
        if (!fresh) return
        await profileStep(false)
        await accessStep('jira')
        return accessStep('confluence')
      }
    })
    return true
  }
  if (!connected) return false

  // Schon dabei: nur nachholen, was die Firma neu verlangt.
  const missing = !hasFields()
  const moved = Object.keys(ACCESS).filter((kind) => {
    const url = addressWithoutToken(cfg, company.profile?.settings, kind)
    return url && cfg.setupSkipped?.[kind] !== url
  })
  if (!missing && !moved.length && !notesOpen()) return false
  await run(async () => {
    if (missing) await profileStep(true)
    for (const kind of moved) await accessStep(kind)
    if (notesOpen()) await askNotes()
  })
  return true
}

/** Aus den Einstellungen: beitreten. */
export async function joinFromSettings () {
  if (open) return
  let joined = false
  await run(async () => {
    const next = await join()
    if (!next) return
    joined = true
    await afterJoin(next, false)
  })
  if (!joined) return
  await initTeamSync()
  window.dispatchEvent(new Event('hub:company'))
}

/** Das Team, in dem ich schon bin, hat jetzt ein Firmenprofil (company.js, watchCompany). */
export async function adoptCompany (found) {
  if (open || !team.connected) return
  await run(async () => {
    await welcomeTo(found, false)
    await profileStep(true)
    await accessStep('jira')
    await accessStep('confluence')
  })
}
