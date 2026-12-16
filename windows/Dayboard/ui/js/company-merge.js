// Firmenprofil und eigenes Profil, reine Logik ohne Oberfläche: was ein Admin als Standard freigibt und wie es zu den
// eigenen Einstellungen kommt, und wie diese auf allen eigenen PCs gleich werden (unten, personal…). Freigegeben wird nur, was hier steht – nie Tokens, Namen, Kalender oder die Wissensdatenbank.
// Tests: node --test "windows/tests/*.mjs"

const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x)
const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)))
const isList = (x) => Array.isArray(x) && x.every((i) => isObject(i) && typeof i.id === 'string')

/** Zum Vergleichen: Reihenfolge der Felder und leere Felder zählen nicht. */
function canon (x) {
  if (Array.isArray(x)) return x.map(canon)
  if (!isObject(x)) return x
  return Object.fromEntries(Object.keys(x).sort().filter((k) => x[k] !== undefined && x[k] !== null && x[k] !== '').map((k) => [k, canon(x[k])]))
}
export const same = (a, b) => JSON.stringify(canon(a ?? null)) === JSON.stringify(canon(b ?? null))

/* ----------------------------------------------------------- freigeben */

const FIELDS = {
  jira: ['baseUrl', 'mode', 'projectKey', 'queueId', 'jql', 'maxResults'],
  confluence: ['baseUrl', 'spaces']
}

/** Was sich freigeben lässt: Bereich → Schlüssel in config.json. look gilt nur bei neuen Installationen. */
export const SECTIONS = {
  jira: ['jira'],
  confluence: ['confluence'],
  statuses: ['ownStatuses'],
  pipelines: ['pipelines'],
  tabs: ['ticketTabs'],
  prompts: ['prompts'], // steht nicht in config.json: company.js ergänzt sie, gelesen werden sie im Host (Core/AiPrompts.cs)
  look: ['theme', 'style', 'backdrop', 'language']
}
const LISTS = ['ownStatuses', 'pipelines', 'ticketTabs']
const MAX_PROMPT = 20_000 // wie AiPrompts.MaxLength

/** Ob eine Automation an ist, entscheidet jeder selbst – das gehört nicht ins Firmenprofil. */
const withoutSwitches = (pipelines) => pipelines.map((p) => (Array.isArray(p.automations) ? { ...p, automations: p.automations.map(({ enabled: _e, ...a }) => a) } : p))

/** Teil einer Config, der zu den Bereichen gehört – auch auf Empfangenes anwenden: Anderes fällt weg. */
export function settingsFrom (config, sections = Object.keys(SECTIONS)) {
  const out = {}
  for (const key of sections.flatMap((s) => SECTIONS[s] || [])) {
    const value = config?.[key]
    if (FIELDS[key]) {
      if (isObject(value)) out[key] = Object.fromEntries(FIELDS[key].filter((f) => ['string', 'number'].includes(typeof value[f])).map((f) => [f, value[f]]))
    } else if (LISTS.includes(key)) {
      if (isList(value)) out[key] = key === 'pipelines' ? withoutSwitches(clone(value)) : clone(value)
    } else if (key === 'prompts') {
      if (isObject(value)) out[key] = Object.fromEntries(Object.entries(value).filter(([id, text]) => /^[a-z-]{1,40}$/.test(id) && typeof text === 'string' && text.trim() && text.length <= MAX_PROMPT))
    } else if (typeof value === 'string' && value) out[key] = value
  }
  return out
}

/* ---------------------------------------------------------- übernehmen */

const byId = (list) => new Map((list || []).map((x) => [x.id, x]))

/**
 * Automationen sind Code. Was von der Firma neu oder anders kommt, ist darum aus, bis man es selbst einschaltet.
 * mine: die Automationen, wie sie vorher hier standen.
 */
function guardAutomations (automations, mine) {
  const before = byId(mine)
  const what = ({ enabled: _e, name: _n, ...rest }) => rest
  return (automations || []).map((a) => {
    const own = before.get(a.id)
    return { ...a, enabled: !!own && same(what(own), what(a)) ? own.enabled !== false : false }
  })
}

/** Parameter erkennt man an der Art; eigene am Namen. */
const paramKey = (p) => (p.type === 'custom' ? `custom:${p.label}` : p.type)

/** Pipeline der Firma ersetzt die gleiche eigene; eigene Automationen und Parameter, die ihr fehlen, bleiben. */
function joinPipeline (mine, theirs) {
  if (!mine) return { ...theirs, automations: guardAutomations(theirs.automations, []) }
  const automations = byId(theirs.automations)
  const params = new Set((theirs.params || []).map(paramKey))
  return {
    ...theirs,
    params: [...(theirs.params || []), ...(mine.params || []).filter((p) => !params.has(paramKey(p)))],
    automations: [...guardAutomations(theirs.automations, mine.automations), ...(mine.automations || []).filter((a) => !automations.has(a.id))]
  }
}

/**
 * Beitritt: Es gilt, was die Firma vorgibt. Eigenes, das sie nicht kennt, bleibt dahinter stehen, damit nichts
 * verloren geht. used: IDs der Stati, die an eigenen Tickets hängen; die übrigen Standard-Stati fallen weg.
 * fresh: neue Installation, dann gilt auch die Darstellung. Liefert die Änderungen für saveConfig.
 */
export function joinSettings (config, settings, { used = new Set(), fresh = false } = {}) {
  const theirs = settingsFrom(settings)
  const out = {}
  for (const key of Object.keys(FIELDS)) {
    if (!theirs[key]) continue
    out[key] = { ...config[key], ...Object.fromEntries(Object.entries(theirs[key]).filter(([, v]) => v !== '')) }
  }
  if (theirs.ownStatuses) {
    const known = byId(theirs.ownStatuses)
    const own = (config.ownStatuses || []).filter((s) => !s.default && !known.has(s.id) && (used.has(s.id) || s.id.startsWith('s-')))
    // Zwei Stati mit derselben Rolle stritten sich um die Automatik: Es gilt die der Firma.
    const roles = new Set(theirs.ownStatuses.map((s) => s.role).filter(Boolean))
    out.ownStatuses = [...theirs.ownStatuses, ...own.map(({ role, ...s }) => (role && !roles.has(role) ? { ...s, role } : s))]
  }
  if (theirs.pipelines) {
    const [known, own] = [byId(theirs.pipelines), byId(config.pipelines)]
    out.pipelines = [...theirs.pipelines.map((p) => joinPipeline(own.get(p.id), p)), ...(config.pipelines || []).filter((p) => !known.has(p.id))]
  }
  if (theirs.ticketTabs) {
    const known = byId(theirs.ticketTabs)
    out.ticketTabs = [...theirs.ticketTabs, ...(config.ticketTabs || []).filter((x) => !known.has(x.id) && !theirs.ticketTabs.some((y) => y.show === x.show && (y.value || '') === (x.value || '')))]
  }
  if (fresh) for (const key of SECTIONS.look) if (theirs[key]) out[key] = theirs[key]
  return out
}

/**
 * Drei Stände zusammenführen: base hat die Firma zuletzt vorgegeben, mine steht jetzt hier, theirs gibt sie neu vor.
 * Unverändertes zieht nach, selbst Geändertes bleibt, selbst Entferntes bleibt entfernt.
 */
function merge (base, mine, theirs) {
  if (same(mine, base)) return clone(theirs)
  if (same(theirs, base) || same(mine, theirs)) return mine
  if (isList(mine) && isList(theirs)) return mergeList(isList(base) ? base : [], mine, theirs)
  if (isObject(mine) && isObject(theirs)) {
    const out = {}
    for (const key of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
      const value = merge(base?.[key], mine[key], theirs[key])
      if (value !== undefined) out[key] = value
    }
    return out
  }
  return mine
}

function mergeList (base, mine, theirs) {
  const [b, m, r] = [byId(base), byId(mine), byId(theirs)]
  const result = new Map()
  for (const [id, item] of r) {
    if (m.has(id)) result.set(id, merge(b.get(id), m.get(id), item))
    else if (!b.has(id)) result.set(id, clone(item)) // neu von der Firma; sonst habe ich es entfernt
  }
  for (const [id, item] of m) if (!r.has(id) && !(b.has(id) && same(item, b.get(id)))) result.set(id, item)
  // Selbst umsortiert: meine Reihenfolge, Neues hinten. Sonst die der Firma, Eigenes hinten.
  const common = (list, other) => list.map((x) => x.id).filter((id) => other.has(id)).join('\n')
  const sorted = common(mine, b) !== common(base, m)
  const order = sorted ? [...m.keys(), ...r.keys()] : [...r.keys(), ...m.keys()]
  return [...new Set(order)].filter((id) => result.has(id)).map((id) => result.get(id))
}

/** Die Firma hat ihr Profil geändert. Liefert die Änderungen für saveConfig, leer wenn es nichts zu tun gibt. */
export function updateSettings (config, base, settings) {
  const [before, theirs] = [settingsFrom(base), settingsFrom(settings)]
  const out = {}
  for (const key of [...Object.keys(FIELDS), ...LISTS]) {
    if (!theirs[key]) continue // Bereich nicht (mehr) freigegeben: Es bleibt, was da ist
    const mine = settingsFrom(config)[key]
    let value = merge(before[key], mine, theirs[key])
    if (key === 'pipelines') {
      const own = byId(config.pipelines)
      value = (value || []).map((p) => ({ ...p, automations: guardAutomations(p.automations, own.get(p.id)?.automations) }))
    }
    if (FIELDS[key]) value = { ...config[key], ...value }
    if (!same(value, config[key])) out[key] = value
  }
  return out
}

/* ------------------------------------------------------- eigenes profil */

/** Persönliches neben den Bereichen oben. Nicht dabei ist, was zum PC gehört: Browser, Autostart, Fenster, Ordner der Wissensdatenbank. */
const PERSONAL = ['userName', 'profileFields', 'calendar', 'aiEndpoints', 'hubLayout', 'refreshMinutes']
const LOOK = SECTIONS.look.filter((key) => key !== 'language') // die Sprache nur bei neuen Installationen: Sie braucht einen Neustart der Oberfläche

const personalKey = (key, value) => {
  if (key !== 'calendar' || !isObject(value)) return clone(value)
  const { icsUrl: _link, source: _source, ...rest } = value // der Link ist ein Zugang, die Quelle hängt an ihm
  return rest
}
const spread = (config, key, value) => (key === 'calendar' ? { ...config.calendar, ...value } : value)

/** Was von den Einstellungen dieses PCs ins eigene Profil gehört. prompts: eigene Fassungen { id: Text }. notes: nutzt die Wissensdatenbank im Profil. */
export function personalFrom (config, prompts = {}) {
  const out = settingsFrom({ ...config, prompts })
  for (const key of PERSONAL) if (config[key] !== undefined && config[key] !== null) out[key] = personalKey(key, config[key])
  if (config.ticketVault === true && config.ticketVaultSync === true) out.notes = true
  return out
}

/** Empfangenes Profil: nur, was dazugehört. */
const cleanPersonal = (settings) => personalFrom({ ...settings, ticketVault: settings?.notes, ticketVaultSync: settings?.notes }, settings?.prompts)

/** Dieser PC kommt neu dazu: Es gilt das Profil, Eigenes dahinter bleibt. { changes, prompts } für saveConfig und die Prompts. */
export function joinPersonal (config, settings, used = new Set()) {
  const theirs = cleanPersonal(settings)
  const changes = joinSettings(config, theirs, { used, fresh: true })
  for (const key of PERSONAL) if (theirs[key] !== undefined) changes[key] = spread(config, key, theirs[key])
  return { changes, prompts: theirs.prompts || {} }
}

/** Ein anderer eigener PC hat das Profil geändert. base: zuletzt gemeinsamer Stand, prompts: eigene Fassungen hier. */
export function updatePersonal (config, prompts, base, settings) {
  const [before, theirs, mine] = [cleanPersonal(base), cleanPersonal(settings), personalFrom(config, prompts)]
  const changes = updateSettings(config, before, theirs)
  for (const key of [...LOOK, ...PERSONAL]) {
    if (theirs[key] === undefined) continue
    const value = merge(before[key], mine[key], theirs[key])
    if (!same(value, mine[key])) changes[key] = spread(config, key, value)
  }
  const merged = {}
  const [was, here, there] = [before.prompts || {}, mine.prompts || {}, theirs.prompts || {}]
  for (const id of new Set([...Object.keys(was), ...Object.keys(there)])) {
    if ((here[id] || '') === (was[id] || '') && (there[id] || '') !== (here[id] || '')) merged[id] = there[id] || ''
  }
  return { changes, prompts: merged }
}

/* -------------------------------------------------------------- adresse */

const origin = (url) => { try { return new URL(url).origin } catch { return '' } }

/**
 * Ein gespeicherter Token geht nie an eine Adresse, für die er nicht gedacht war: Nennt die Firma einen anderen
 * Server, bleibt die alte Adresse stehen, bis jemand für die neue einen Token einträgt (setup-wizard.js).
 */
export function keepTokenHome (config, changes) {
  const out = { ...changes }
  for (const key of Object.keys(FIELDS)) {
    const token = config[key]?.token
    if (out[key] && token && origin(out[key].baseUrl) !== origin(config[key].baseUrl)) out[key] = { ...out[key], baseUrl: config[key].baseUrl }
  }
  return out
}

/** Adresse der Firma, für die hier noch ein Token fehlt, sonst ''. */
export function addressWithoutToken (config, settings, key) {
  const url = settings?.[key]?.baseUrl || ''
  if (!origin(url)) return ''
  return config[key]?.token && origin(config[key].baseUrl) === origin(url) ? '' : url
}

/* --------------------------------------------------------------- profil */

const LOGO = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/
export const MAX_LOGO = 300_000 // Zeichen der data:-URL

/** Empfangenes Firmenprofil geprüft: { name, logo, icon, ask: [{ id, label, required }], sections, settings }. null = keines. */
export function cleanProfile (profile) {
  if (!isObject(profile)) return null
  const image = (x) => (typeof x === 'string' && x.length <= MAX_LOGO && LOGO.test(x) ? x : '')
  const sections = (Array.isArray(profile.sections) ? profile.sections : []).filter((s) => Object.hasOwn(SECTIONS, s))
  return {
    name: String(profile.name || '').trim().slice(0, 40),
    logo: image(profile.logo),
    icon: image(profile.icon),
    ask: (isList(profile.ask) ? profile.ask : []).slice(0, 12).map((f) => ({ id: f.id, label: String(f.label || '').trim().slice(0, 60), required: f.required === true })).filter((f) => f.label),
    sections,
    settings: settingsFrom(profile.settings, sections)
  }
}
