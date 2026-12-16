// Parameter einer Pipeline (Einstellungen → Pipeline): was der HUB über die eigene Firma wissen muss –
// wo die Tabelle liegt, welche Standorte es gibt, wer Geräte bestellt. Jeder legt sie selbst an und
// entfernt sie wieder; was hinter einem Parameter steckt, ist ohne ihn aus. Im Code steht nichts davon.
//
// config.pipelines[].params = [{ id, type, value, … }]. type ist eine ID aus PARAM_TYPES oder 'custom'
// (eigener Name und Wert, in Automationen als pipeline.params['Name']).

import { t } from './i18n.js'

/**
 * kinds: in welchen Pipelines der HUB damit etwas anfangen kann. input: hat ein Textfeld.
 * Zusätzliches je Typ: table { columns: { feld: überschrift }, gap }, sites { rows: [{ name, group, remote }] },
 * order { greeting }.
 */
export const PARAM_TYPES = [
  { type: 'table', kinds: ['onboarding'], icon: 'table', input: true, label: t('Excel-Tabelle'), placeholder: t('Link (https://…) oder Pfad zur Datei'), hint: t('Erkennt, ob jemand eingetragen ist, zeigt, was fehlt, und füllt nach deinem Klick leere Zellen.') },
  { type: 'ad', kinds: ['onboarding'], icon: 'address-book', label: t('Active Directory'), hint: t('Liest Konto, Rufnummer, Passwort-Datum und Vorgesetzte. Geändert wird dort nichts.') },
  { type: 'homeServer', kinds: ['onboarding'], icon: 'server', input: true, label: t('Fileserver der Home-Ordner'), placeholder: t('leer = wie mein eigenes Home-Laufwerk'), hint: t('Prüft, ob es die Freigabe des neuen Home-Ordners gibt.') },
  { type: 'sites', kinds: ['onboarding'], icon: 'map-pin', label: t('Standorte'), hint: t('Der Standort kommt aus dem Ticket oder von den Vorgesetzten. Pro Standort legst du fest, ob dort etwas vor Ort zu tun ist.') },
  { type: 'order', kinds: ['onboarding', 'notebook'], icon: 'shopping-cart', input: true, label: t('Wer Geräte bestellt'), placeholder: t('Name wie in Jira, oder Mail-Adresse'), hint: t('An diese Person geht der Entwurf der Bestell-Mail; ihre Kommentare im Ticket zählen als „bestellt“ und „angekommen“.') },
  { type: 'custom', icon: 'forms', label: t('Eigener Parameter'), hint: t('Name und Wert für deine Automationen.') }
]

export const paramType = (type) => PARAM_TYPES.find((p) => p.type === type) || null

/** Welche Arten man einer Pipeline noch hinzufügen kann: bekannte je einmal, eigene beliebig oft. */
export const addableParams = (pipeline) => PARAM_TYPES.filter((p) => p.type === 'custom' || (p.kinds.includes(pipeline.kind) && !paramOf(pipeline, p.type)))

/** Parameter einer Pipeline, null wenn er nicht angelegt ist. */
export const paramOf = (pipeline, type) => (pipeline?.params || []).find((p) => p.type === type) || null

/** Wert eines Parameters, '' ohne ihn. */
export const paramValue = (pipeline, type) => (paramOf(pipeline, type)?.value || '').trim()

/** Eingetragene Standorte: [{ name, group, remote }]. */
export const sitesOf = (pipeline) => (paramOf(pipeline, 'sites')?.rows || []).filter((s) => s.name)

/** Eigene Parameter für den Code von Automationen: { name: wert }. */
export const customParams = (pipeline) => Object.fromEntries((pipeline?.params || []).filter((p) => p.type === 'custom' && p.label).map((p) => [p.label, p.value || '']))

/** Entwurf → Config: Leerzeichen und leere Zeilen weg. Ein leerer eigener Parameter fällt ganz weg. */
export function cleanParams (params) {
  const trim = (v) => String(v || '').trim()
  return (params || []).filter((p) => paramType(p.type) && (p.type !== 'custom' || trim(p.label))).map((p) => {
    const out = { id: p.id, type: p.type }
    if (p.type === 'custom') out.label = trim(p.label)
    if (paramType(p.type).input || p.type === 'custom') out.value = trim(p.value)
    if (p.type === 'order') out.greeting = trim(p.greeting)
    if (p.type === 'table') {
      out.columns = Object.fromEntries(Object.entries(p.columns || {}).filter(([, title]) => trim(title)))
      out.gap = Number.isInteger(p.gap) ? Math.min(20, Math.max(0, p.gap)) : 2
    }
    if (p.type === 'sites') out.rows = (p.rows || []).map((s) => ({ name: trim(s.name), group: trim(s.group), remote: !!s.remote })).filter((s) => s.name)
    return out
  })
}

/* ------------------------------------------------------- umstellung */

/**
 * Einmalig: Bis 3.17 standen Link, Fileserver und die Person für Bestellungen fest im Code oder als
 * eigene Felder an der Pipeline. Von der Person bleibt nur, was im Schritt „Bei … bestellt“ steht; den
 * ganzen Namen ergänzt man im Parameter. true, wenn sich etwas änderte.
 */
export function migrateParams (cfg) {
  let changed = false
  const first = cfg?.pipelines?.find((p) => p.kind === 'notebook')?.steps.find((s) => s.id === 'ordered')?.label.match(/^Bei (\S+) bestellt$/)?.[1]
  const order = { id: 'order', type: 'order', value: first, greeting: `Hoi ${first}` }
  for (const p of cfg?.pipelines || []) {
    if (Array.isArray(p.params)) continue
    p.params = []
    changed = true
    if (p.kind === 'notebook' && first) p.params.push({ ...order })
    if (p.kind !== 'onboarding') continue
    const url = p.tableUrl || cfg.onboardingTableUrl
    if (url) p.params.push({ id: 'table', type: 'table', value: url, columns: {}, gap: 2 })
    p.params.push({ id: 'ad', type: 'ad' }, { id: 'homeServer', type: 'homeServer', value: p.homeServer || '' })
    if (first) p.params.push({ ...order })
    delete p.tableUrl
    delete p.homeServer
    delete p.homeFolder
    if (cfg.onboardingTableUrl) cfg.onboardingTableUrl = '' // beim Speichern bleiben unbekannte Schlüssel stehen, löschen genügt nicht
    if (!p.steps.some((s) => s.id === 'order')) p.steps.splice(1, 0, { id: 'order', label: 'Notebook bestellt', where: 'remote' })
  }
  return changed
}
