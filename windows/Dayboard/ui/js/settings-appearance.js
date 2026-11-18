// Einstellungen → Darstellung: Kacheln für Theme, Stil und Hintergrund.
// Wirkt sofort und speichert ohne „Speichern“.

import { api } from './api.js'
import { state, saveConfig } from './state.js'
import { $, el } from './util.js'
import { THEMES, STYLES, themeOf, styleOf, wallpaperOf, applyAppearance } from './appearance.js'
import { BACKDROPS, backdropOf } from './backdrop.js'

/** Theme oder Stil übernehmen: sofort zeigen und speichern (ohne „Speichern“). */
async function setAppearance (changes) {
  const saving = saveConfig(changes)
  applyAppearance(state.config)
  renderAppearance()
  try {
    await saving
  } catch (err) {
    api.log(`Darstellung nicht gespeichert: ${err.message}`)
  }
}

export function renderAppearance () {
  const themes = $('theme-grid')
  const styles = $('style-grid')
  if (!themes || !styles) return
  const theme = themeOf(state.config)
  const style = styleOf(state.config)

  themes.replaceChildren(...THEMES.map((t) => {
    const [bg, surface, accent, accent2] = t.colors
    const tile = el('button', `look-tile${t.id === theme ? ' on' : ''}`)
    tile.type = 'button'
    tile.title = t.label
    const preview = el('span', 'theme-preview')
    preview.style.background = t.image
      ? `url("${t.image}") center / cover, ${bg}`
      : `radial-gradient(120% 90% at 100% 0%, ${accent2}55, transparent 60%), radial-gradient(110% 90% at 0% 100%, ${accent}40, transparent 60%), ${bg}`
    const panel = el('span', 'tp-panel')
    panel.style.background = surface
    const bar = el('span', 'tp-bar')
    bar.style.background = accent
    const dot = el('span', 'tp-dot')
    dot.style.background = accent2
    panel.append(bar, dot)
    preview.appendChild(panel)
    tile.append(preview, el('span', 'look-name', t.label))
    tile.addEventListener('click', () => setAppearance({ theme: t.id }))
    return tile
  }))

  styles.replaceChildren(...STYLES.map((s) => {
    const tile = el('button', `look-tile style-tile${s.id === style ? ' on' : ''}`)
    tile.type = 'button'
    const preview = el('span', `style-preview sp-${s.id}`)
    for (let i = 0; i < (s.id === 'compact' ? 4 : 2); i++) preview.appendChild(el('span', 'sp-card'))
    const text = el('span', 'look-text')
    text.append(el('span', 'look-name', s.label), el('span', 'look-desc', s.desc))
    tile.append(preview, text)
    tile.addEventListener('click', () => setAppearance({ style: s.id }))
    return tile
  }))

  renderWallpaper()

  // Hintergrund gibt es nur bei Apple Glass – nur dort ist die Seite durchsichtig.
  const backdrops = $('backdrop-grid')
  const box = backdrops.parentElement
  box.hidden = box.previousElementSibling.hidden = style !== 'glass'
  const backdrop = backdropOf(state.config)
  backdrops.replaceChildren(...BACKDROPS.map((b) => {
    const tile = el('button', `look-tile style-tile${b.id === backdrop ? ' on' : ''}`)
    tile.type = 'button'
    const text = el('span', 'look-text')
    text.append(el('span', 'look-name', b.label), el('span', 'look-desc', b.desc))
    tile.append(el('span', `style-preview bd-preview bd-${b.id}`), text)
    tile.addEventListener('click', () => setAppearance({ backdrop: b.id }))
    return tile
  }))
}

/** Eigenes Hintergrundbild: Vorschau, „Bild wählen …“ und „Entfernen“. */
function renderWallpaper () {
  const box = $('wallpaper-box')
  if (!box) return
  const current = wallpaperOf(state.config)
  const preview = el('span', 'wallpaper-preview')
  if (current) preview.style.backgroundImage = `url("https://wall.dayboard/${current}")`
  else preview.textContent = 'Kein Bild'
  const pick = el('button', 'btn btn-primary', current ? 'Anderes Bild …' : 'Bild wählen …')
  pick.type = 'button'
  pick.addEventListener('click', async () => {
    try {
      const name = await api.pickWallpaper()
      if (name) await setAppearance({ wallpaper: name })
    } catch (err) {
      api.log(`Hintergrundbild: ${err.message}`)
      preview.textContent = err.message
    }
  })
  const actions = el('div', 'wallpaper-actions')
  actions.appendChild(pick)
  if (current) {
    const remove = el('button', 'btn btn-ghost', 'Entfernen')
    remove.type = 'button'
    remove.addEventListener('click', async () => {
      await setAppearance({ wallpaper: '' })
      api.clearWallpaper().catch(() => {})
    })
    actions.appendChild(remove)
  }
  box.replaceChildren(preview, actions)
}
