// Einstellungen → Info: Version, Updates, Patchnotes und Datenordner.

import { api } from './api.js'
import { $, el } from './util.js'
import { showAllPatchNotes } from './patchnotes.js'
import { t } from './i18n.js'

/** Das Symbol des HUB: vier Kacheln wie auf der Startseite. */
export const BRAND_ICON = '<svg class="brand-icon" width="44" height="44" viewBox="0 0 256 256" aria-hidden="true"><defs><linearGradient id="bi-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7aa7ff"/><stop offset="1" stop-color="#6a4cf5"/></linearGradient></defs><rect x="8" y="8" width="240" height="240" rx="60" fill="url(#bi-bg)"/><rect x="56" y="56" width="84" height="84" rx="22" fill="#fff"/><rect x="152" y="56" width="48" height="84" rx="18" fill="#fff" opacity=".75"/><rect x="56" y="152" width="48" height="48" rx="16" fill="#fff" opacity=".75"/><rect x="116" y="152" width="84" height="48" rx="16" fill="#fff" opacity=".9"/></svg>'

export async function fillInfo () {
  const row = $('version-row')
  try {
    const info = await api.appInfo()
    const actions = el('div', 'about-actions')
    const notes = el('button', 'btn btn-ghost', t('Patchnotes'))
    notes.type = 'button'
    notes.addEventListener('click', showAllPatchNotes)
    row.replaceChildren(el('strong', null, 'HUB'), el('span', 'muted', `Version ${info.version}`), actions)
    if (info.canUpdate) {
      const status = el('span', 'muted', info.pendingUpdate ? t('Version {version} bereit', { version: info.pendingUpdate }) : '')
      const check = el('button', 'link-btn', t('Nach Updates suchen'))
      check.type = 'button'
      check.addEventListener('click', async () => {
        status.textContent = t('Suche …')
        const pending = await api.checkUpdate()
        status.textContent = pending ? t('Version {version} bereit – Hinweis unten rechts', { version: pending }) : t('Aktuell')
      })
      actions.append(check, status, notes)
    } else {
      actions.append(el('span', 'muted', t('Entwicklungs-Build – Updates nur in der installierten App')), notes)
    }
  } catch {
    row.textContent = 'HUB'
  }

  const dir = await api.getDataDir()
  const data = $('data-dir')
  data.replaceChildren(
    document.createTextNode(t('Notizen, Stati, Todos und Einstellungen liegen in ')),
    el('code', null, dir),
    document.createTextNode(t(' – Updates ändern dort nichts. Täglich eine Sicherung unter backup\\. ')))
  const open = el('button', 'link-btn', t('Datenordner öffnen'))
  open.type = 'button'
  open.addEventListener('click', () => api.openDataFolder())
  data.appendChild(open)
}
