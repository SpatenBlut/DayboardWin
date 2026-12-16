// Reiter oben im Werkzeug „Tickets“: die festen (Queue, Eintritte, Alle offenen) und die eigenen aus
// Einstellungen → Tickets. config.ticketTabs = [{ id, name, show, value }]; show ist eine der Arten
// aus TAB_KINDS, value das, wonach sie sucht (Wörter, Pipeline-ID oder JQL). Alle Abfragen lesen nur.

import { state, entryOf, pipelineOf, pipelineDef, onboardingPipeline, titleMatches, isPipelineOff } from './state.js'
import { t } from './i18n.js'

/** Was ein eigener Reiter zeigen kann. value: welches Feld dazu gehört (fehlt = keines). */
export const TAB_KINDS = [
  { id: 'mine', label: t('Mir zugewiesen'), hint: t('Offene Tickets, die dir zugewiesen sind') },
  { id: 'unassigned', label: t('Ohne Bearbeiter'), hint: t('Offene Tickets, die noch niemandem zugewiesen sind') },
  { id: 'reported', label: t('Von mir gemeldet'), hint: t('Offene Tickets, die du gemeldet hast') },
  { id: 'done', label: t('Von mir erledigt'), hint: t('Deine Tickets, in den letzten 14 Tagen erledigt') },
  { id: 'title', label: t('Titel enthält …'), hint: t('Offene Tickets mit diesen Wörtern im Titel'), value: 'words' },
  { id: 'pipeline', label: t('Pipeline …'), hint: t('Offene Tickets dieser Pipeline'), value: 'pipeline' },
  { id: 'jql', label: t('Eigene Suche (JQL) …'), hint: t('Alles, was sich in Jira mit JQL suchen lässt'), value: 'jql' }
]

export const tabKind = (id) => TAB_KINDS.find((k) => k.id === id) || TAB_KINDS[0]

/** Feste Reiter; show sagt, was geladen wird. */
const FIXED = [
  { id: 'queue', show: 'queue', name: t('Queue'), hint: t('Deine Queue – dieselben Tickets wie auf dem Desktop') },
  // Nur mit der Eintritts-Pipeline.
  { id: 'onboarding', show: 'onboarding', name: t('Eintritte'), hint: t('Offene Eintritte nach Monat, der nächste zuoberst') },
  { id: 'open', show: 'open', name: t('Alle offenen'), hint: t('Alle offenen Tickets im Projekt') }
]

/** Alle Reiter, die es gerade gibt, in Anzeigereihenfolge. */
export function ticketTabs () {
  const own = (Array.isArray(state.config?.ticketTabs) ? state.config.ticketTabs : [])
    .filter((tab) => tab?.id && tab.name)
    .map((tab) => ({ ...tab, hint: tabKind(tab.show).hint }))
  return [...FIXED.filter((tab) => tab.id !== 'onboarding' || onboardingPipeline()), ...own]
}

/** Schlüssel der Tickets, die lokal in dieser Pipeline stehen – auch die ohne passenden Titel (von Hand, von der KI erkannt). */
const keysIn = (pipelineId) => Object.keys(state.ticketStatus).filter((key) => entryOf(key).checklist && pipelineOf(key)?.id === pipelineId)

/** Argumente für api.ticketsList. */
export function tabRequest (tab) {
  switch (tab.show) {
    case 'onboarding': {
      const pipeline = onboardingPipeline()
      return ['onboarding', pipeline?.match || '', keysIn(pipeline?.id)]
    }
    case 'pipeline': {
      const pipeline = pipelineDef(tab.value)
      if (!pipeline) throw new Error(t('Die Pipeline dieses Reiters gibt es nicht mehr – unter Einstellungen → Tickets eine andere wählen.'))
      return ['title', pipeline.match || '', keysIn(pipeline.id)]
    }
    default: return [tab.show, tab.value || '', []]
  }
}

/**
 * Jira sucht nur nach Wortanfängen, irgendwo im Titel. Was wirklich passt, entscheidet dieselbe
 * Regel wie bei den Pipelines; Tickets, die schon in der Pipeline stehen, gehören immer dazu.
 */
export function tabItems (tab, items) {
  if (!['onboarding', 'pipeline', 'title'].includes(tab.show)) return items
  const open = items.filter((i) => i.statusCategory !== 'done')
  if (tab.show === 'title') return open.filter((i) => titleMatches({ match: tab.value }, i))
  const pipeline = tab.show === 'onboarding' ? onboardingPipeline() : pipelineDef(tab.value)
  // Eintritte bleiben auch mit ausgeschalteter Checkliste in der Liste; sonst zählt, was in der Pipeline steht oder gleich hineinkommt.
  const joins = (i) => titleMatches(pipeline, i) && (tab.show === 'onboarding' || (!pipelineOf(i.key) && !isPipelineOff(entryOf(i.key))))
  return open.filter((i) => pipelineOf(i.key)?.id === pipeline.id || joins(i))
}
