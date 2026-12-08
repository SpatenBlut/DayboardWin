// Welche HUB-Endpunkte an sind (Einstellungen → KI-Endpunkte). Die Liste mit den Standards
// kommt vom Host (Core/HubEndpoints.cs); gespeichert werden nur Abweichungen in
// config.aiEndpoints = { chatControl, ticket: { id: bool }, chat: {…}, auto: {…}, custom: [...] }.
// Der Host prüft KI-Antworten selbst; hier fragt der Code-Sandkasten (hub-script.js).

import { api } from './api.js'
import { state } from './state.js'

export const CLIENTS = [
  { id: 'ticket', label: 'Ticket-KI' },
  { id: 'chat', label: 'KI-Chat' },
  { id: 'auto', label: 'Automationen' }
]

let catalog = null // { endpoints, triggers, codeApi }

/** Liste vom Host holen (einmal, danach aus dem Speicher). */
export async function loadEndpoints () {
  if (catalog) return catalog
  const res = await api.hubEndpoints()
  if (res?.ok === false) throw new Error(res.error)
  catalog = res
  return catalog
}

export const endpointCatalog = () => catalog

export const customEndpoints = (cfg = state.config) =>
  (Array.isArray(cfg?.aiEndpoints?.custom) ? cfg.aiEndpoints.custom : []).filter((c) => /^[a-z][a-z0-9_]{1,31}$/.test(c?.name || ''))

/** Standard eines eingebauten Endpunkts für einen Client. */
export const endpointDefault = (endpoint, client) => endpoint.defaults?.[client] !== false

/** Ist der Endpunkt (eingebaut oder eigener: „x.name“) für den Client an? Unbekanntes ist aus. */
export function endpointOn (client, id, cfg = state.config) {
  const options = cfg?.aiEndpoints || {}
  const own = options[client]?.[id]
  if (id.startsWith('x.')) return customEndpoints(cfg).some((c) => c.name === id.slice(2)) && own !== false
  const endpoint = catalog?.endpoints?.find((e) => e.id === id)
  if (!endpoint) return false
  if (client === 'auto' && !endpoint.auto) return false
  return typeof own === 'boolean' ? own : endpointDefault(endpoint, client)
}
