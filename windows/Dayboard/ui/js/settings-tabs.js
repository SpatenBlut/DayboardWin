// Einstellungen → Tickets: eigene Reiter für das Werkzeug „Tickets“ (ticket-tabs.js).
// Bearbeitet wird ein Entwurf; gespeichert wird er erst mit „Speichern“ (settings.js).

import { api } from './api.js'
import { pipelines, pipelineDef } from './state.js'
import { $, el, ICONS } from './util.js'
import { editRow, textInput, smallButton, select } from './settings-parts.js'
import { TAB_KINDS, tabKind, tabRequest, tabItems } from './ticket-tabs.js'
import { t, tn } from './i18n.js'

export const newTab = () => ({ id: `t-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, name: '', show: 'mine', value: '' })

/** Das Feld, das zur gewählten Art gehört: Wörter, Pipeline oder JQL. */
function valueControl (tab) {
  switch (tabKind(tab.show).value) {
    case 'words': return textInput(tab.value, t('z. B. drucker, scanner'), 'grow', (v) => { tab.value = v })
    case 'jql': return textInput(tab.value, t('z. B. priority = High AND resolution = Unresolved'), 'grow', (v) => { tab.value = v })
    case 'pipeline': {
      if (!pipelineDef(tab.value)) tab.value = pipelines()[0]?.id || ''
      const pick = select(`tab-pipeline-${tab.id}`, pipelines().length ? pipelines().map((p) => [p.id, p.name || t('Ohne Namen')]) : [['', t('(keine Pipeline)')]], tab.value)
      pick.classList.add('field', 'grow')
      pick.querySelector('select').addEventListener('change', (e) => { tab.value = e.target.value })
      return pick
    }
    default: return el('span', 'grow tab-hint', tabKind(tab.show).hint)
  }
}

export function renderTabEditor (draft) {
  const box = $('tab-editor')
  if (!box) return
  const rerender = () => renderTabEditor(draft)
  box.replaceChildren()
  draft.forEach((tab, i) => {
    const row = editRow(draft, i, box, rerender)
    row.appendChild(textInput(tab.name, t('Name'), 'tab-name', (v) => { tab.name = v }))
    const show = select(`tab-show-${tab.id}`, TAB_KINDS.map((k) => [k.id, k.label]), tab.show)
    show.classList.add('field', 'tab-show') // field: gleiches Aussehen wie die übrigen Auswahlfelder
    show.querySelector('select').addEventListener('change', (e) => {
      // Wörter taugen nicht als JQL und umgekehrt – bei einer anderen Art beginnt das Feld leer.
      tab.show = e.target.value
      tab.value = ''
      rerender()
    })
    row.append(show, valueControl(tab))

    const test = el('button', 'link-btn tab-test', t('Testen'))
    test.type = 'button'
    test.title = t('Einmal in Jira suchen und zählen')
    test.addEventListener('click', async () => {
      test.disabled = true
      test.textContent = t('Sucht …')
      test.classList.remove('problem')
      try {
        const res = await api.ticketsList(...tabRequest(tab))
        if (!res.ok) throw new Error(res.error)
        // Geladen werden höchstens 200; wie viele es wirklich sind, sagt total.
        const shown = tabItems(tab, res.items).length
        const count = shown < res.items.length ? shown : res.total
        test.textContent = tn(count, '{n} Ticket ✓', '{n} Tickets ✓')
      } catch (err) {
        test.classList.add('problem')
        test.textContent = t('Geht nicht')
        test.title = err.message
      }
      test.disabled = false
    })
    row.append(test, smallButton(ICONS.x, t('Reiter entfernen'), () => {
      draft.splice(i, 1)
      rerender()
    }, { danger: true }))
    box.appendChild(row)
  })
  box.dataset.rendered = '1'
}

/** Entwurf → Config. Ohne Namen gilt die Art als Name; was ein Feld braucht und keines hat, fällt weg. */
export function cleanTabs (draft) {
  return draft
    .map((tab) => ({ id: tab.id, name: (tab.name || '').trim() || tabKind(tab.show).label.replace(/\s*…$/, ''), show: tabKind(tab.show).id, value: tabKind(tab.show).value ? (tab.value || '').trim() : '' }))
    .filter((tab) => !tabKind(tab.show).value || tab.value)
}
