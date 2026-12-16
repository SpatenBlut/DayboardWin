// Team-Sync, reine Logik ohne Oberfläche: was von einem Ticket-Eintrag geteilt wird und wie zwei Stände
// zusammenkommen. Geteilt wird nur, was hier steht – alles andere (KI-Zusammenfassung, Rufnummer,
// Standort, Kommentartexte unter „why“ und „auto“) bleibt auf dem PC.
// Tests: node --test "windows/tests/*.mjs"

const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x)
const text = (x) => (typeof x === 'string' && x ? x : null)
const by = (x) => (['me', 'ai', 'auto'].includes(x) ? x : 'me')

/**
 * Geteilter Teil eines Eintrags aus ticket-status.json, immer gleich aufgebaut (so genügt zum Vergleichen
 * JSON.stringify). Auch auf empfangene Einträge anwenden: Was nicht passt, fällt weg. null = nichts zu teilen.
 */
export function shared (entry) {
  if (!isObject(entry)) return null
  const out = {}
  if (text(entry.status)) out.status = entry.status
  const notes = (Array.isArray(entry.notes) ? entry.notes : []).filter((n) => isObject(n) && text(n.id) && text(n.text))
  if (notes.length) out.notes = notes.map((n) => ({ id: n.id, text: n.text, by: by(n.by), at: text(n.at) }))
  if (text(entry.pipeline)) out.pipeline = entry.pipeline
  if (text(entry.pipelineBy)) out.pipelineBy = entry.pipelineBy
  if (entry.pipelineOff === true || entry.notebook === false) out.pipelineOff = true
  if (isObject(entry.checklist)) {
    out.checklist = Object.fromEntries(Object.keys(entry.checklist).sort().filter((id) => isObject(entry.checklist[id]))
      .map((id) => [id, { done: entry.checklist[id].done === true, by: by(entry.checklist[id].by), at: text(entry.checklist[id].at) }]))
  }
  // Nur ob dort vor Ort etwas zu tun ist (davon hängen die Schritte ab), nicht der Standort selbst.
  if (typeof entry.onboardingRemote === 'boolean') out.onboardingRemote = entry.onboardingRemote
  // Für einen zweiten PC desselben Profils: bis zu welchem Kommentar gelesen und automatisch gesetzt wurde.
  if (text(entry.read)) out.read = entry.read
  if (text(entry.autoSeen)) out.autoSeen = entry.autoSeen
  // Gleiche Regel wie saveTicketStatus (state.js): Leeres wird auch lokal nicht aufgehoben.
  return out.status || out.notes || out.checklist || out.pipelineOff || out.read ? out : null
}

export const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

const later = (a, b) => ((Date.parse(b?.at || '') || 0) > (Date.parse(a?.at || '') || 0) ? b : a)

/** Je ID: Wer gegenüber base geändert hat, gewinnt; bei beiden entscheidet both. undefined = gelöscht. */
function mergeById (base, mine, theirs, both) {
  const out = new Map()
  for (const id of new Set([...mine.keys(), ...theirs.keys()])) {
    const [b, m, r] = [base.get(id), mine.get(id), theirs.get(id)]
    const value = same(m, r) || same(m, b) ? r : same(r, b) ? m : !m ? r : !r ? m : both(m, r)
    if (value) out.set(id, value)
  }
  return out
}

const byId = (notes) => new Map((notes || []).map((n) => [n.id, n]))
const steps = (entry) => new Map(Object.entries(entry?.checklist || {}))

/**
 * Zwei geteilte Stände seit dem gemeinsamen Stand base zusammenführen. Geändertes geht vor Gelöschtem;
 * haben beide dasselbe Feld geändert, gilt mine, bei Notizen und Schritten die spätere Änderung –
 * und von Hand Abgehaktes vor Erkanntem.
 */
export function merge (base, mine, theirs) {
  if (same(mine, base) || same(mine, theirs)) return theirs ?? null
  if (same(theirs, base)) return mine ?? null
  if (!mine || !theirs) return mine || theirs

  const out = {}
  for (const field of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    out[field] = same(mine[field], base?.[field]) ? theirs[field] : mine[field]
  }
  const notes = [...mergeById(byId(base?.notes), byId(mine.notes), byId(theirs.notes), later).values()]
  out.notes = notes.sort((a, b) => (Date.parse(a.at || '') || 0) - (Date.parse(b.at || '') || 0))
  if (out.checklist) {
    const hand = (m, r) => ((m.by === 'me') === (r.by === 'me') ? later(m, r) : m.by === 'me' ? m : r)
    out.checklist = Object.fromEntries(mergeById(steps(base), steps(mine), steps(theirs), hand))
  }
  return shared(out)
}

/** Geteilten Stand in den lokalen Eintrag übernehmen; was nicht geteilt wird, bleibt stehen. null = Eintrag weg. */
export function applyShared (entry, value) {
  if (!value) return null
  const { status, notes: _n, pipeline: _p, pipelineBy: _b, pipelineOff: _o, checklist, onboardingRemote: _r, read: _read, autoSeen: _seen, auto, notebook, ...local } = entry || {}
  const out = { ...local, ...value, status: value.status || null, notes: value.notes || [] }
  // notebook: false ist die alte Schreibweise von pipelineOff.
  if (notebook === true) out.notebook = true
  // Der Hinweis „automatisch gesetzt“ gehört zum alten Status.
  if (auto && out.status === (status || null)) out.auto = auto
  if (value.checklist) {
    // Die Begründung eines erkannten Schritts steht nur lokal.
    out.checklist = Object.fromEntries(Object.entries(value.checklist).map(([id, step]) => {
      const own = checklist?.[id]
      return [id, own?.why && own.done === step.done && own.at === step.at ? { ...step, why: own.why } : step]
    }))
  }
  return out
}
