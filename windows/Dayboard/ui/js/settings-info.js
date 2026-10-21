// Einstellungen → Info: Version, Updates, Patchnotes und Datenordner.

import { api } from './api.js'
import { $, el } from './util.js'
import { showAllPatchNotes } from './patchnotes.js'

/** Das App-Symbol als SVG (gleiches Motiv wie assets/dayboard.ico). */
export const BRAND_ICON = '<svg class="brand-icon" width="44" height="44" viewBox="0 0 256 256" aria-hidden="true"><defs><linearGradient id="bi-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7aa7ff"/><stop offset="1" stop-color="#6a4cf5"/></linearGradient></defs><rect x="8" y="8" width="240" height="240" rx="60" fill="url(#bi-bg)"/><rect x="48" y="66" width="160" height="142" rx="26" fill="#fff"/><path d="M48 104h160" stroke="#dfe6ff" stroke-width="2"/><rect x="84" y="44" width="18" height="40" rx="9" fill="#fff"/><rect x="154" y="44" width="18" height="40" rx="9" fill="#fff"/><rect x="68" y="122" width="34" height="66" rx="9" fill="#5b8cff"/><rect x="111" y="122" width="34" height="44" rx="9" fill="#9a86ff"/><rect x="154" y="122" width="34" height="28" rx="9" fill="#c7d3f5"/></svg>'

export async function fillInfo () {
  const row = $('version-row')
  try {
    const info = await api.appInfo()
    const actions = el('div', 'about-actions')
    const notes = el('button', 'btn btn-ghost', 'Patchnotes')
    notes.type = 'button'
    notes.addEventListener('click', showAllPatchNotes)
    row.replaceChildren(el('strong', null, 'Dayboard'), el('span', 'muted', `Version ${info.version}`), actions)
    if (info.canUpdate) {
      const status = el('span', 'muted', info.pendingUpdate ? `Version ${info.pendingUpdate} bereit` : '')
      const check = el('button', 'link-btn', 'Nach Updates suchen')
      check.type = 'button'
      check.addEventListener('click', async () => {
        status.textContent = 'Suche …'
        const pending = await api.checkUpdate()
        status.textContent = pending ? `Version ${pending} bereit – Hinweis unten rechts` : 'Aktuell'
      })
      actions.append(check, status, notes)
    } else {
      actions.append(el('span', 'muted', 'Entwicklungs-Build – Updates nur in der installierten App'), notes)
    }
  } catch {
    row.textContent = 'Dayboard'
  }

  const dir = await api.getDataDir()
  const data = $('data-dir')
  data.replaceChildren(
    document.createTextNode('Notizen, Stati, Todos und Einstellungen liegen in '),
    el('code', null, dir),
    document.createTextNode(' – Updates ändern dort nichts. Täglich eine Sicherung unter backup\\. '))
  const open = el('button', 'link-btn', 'Datenordner öffnen')
  open.type = 'button'
  open.addEventListener('click', () => api.openDataFolder())
  data.appendChild(open)
}
