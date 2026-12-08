// Darstellung: Theme (Farben) und Stil (Formensprache) unabhängig voneinander.
// Beides steht als data-theme / data-style auf <html>; die Regeln liegen in
// css/themes.css und css/style-*.css. boot.js setzt die Werte vom letzten Start schon vor dem
// ersten Bild, damit beim Öffnen nichts in der Standardfarbe aufblitzt.

import { api } from './api.js'
import { backdropOf, setBackdrop } from './backdrop.js'
import { setLiquidGlass } from './liquidglass.js'
import { setViceWall } from './vice-wall.js'
import { t } from './i18n.js'

const CACHE_KEY = 'dayboard.appearance'

/** colors: Hintergrund, Fläche, Akzent, zweiter Akzent – für die Vorschau; image: Hintergrundbild des Themes. */
export const THEMES = [
  { id: 'midnight', label: t('Mitternacht'), colors: ['#0e0f13', '#262b37', '#5b8cff', '#7a5bff'] },
  { id: 'pink', label: t('Grau × Pink'), colors: ['#111113', '#26262b', '#ff5fa2', '#b36bff'] },
  { id: 'mint', label: t('Graphit × Mint'), colors: ['#0f1112', '#242829', '#3ddc97', '#2bb5c9'] },
  { id: 'violet', label: t('Lila Nacht'), colors: ['#100e17', '#272236', '#a78bfa', '#f472b6'] },
  { id: 'nord', label: 'Nord', colors: ['#1d222b', '#2f3644', '#88c0d0', '#b48ead'] },
  { id: 'copper', label: t('Kupfer'), colors: ['#12100e', '#2a2420', '#ff8a4c', '#f6c453'] },
  { id: 'vice', label: 'Vice', colors: ['#2b2150', '#4e387e', '#ff6fb0', '#ffb36b'], image: 'img/vice/5.jpg' }
]

// Der erste Stil ist der Standard: Wer früher „Standard“ oder „Flach“ gewählt hatte, landet hier.
export const STYLES = [
  { id: 'compact', label: t('Kompakt'), desc: t('Dunkle Flächen mit weichen Schatten, dicht gesetzt – mehr Tickets auf einen Blick.') },
  { id: 'glass', label: 'Apple Glass', desc: t('Liquid Glass wie bei macOS: Acrylglas hinter dem Fenster, schwebende Glaskapseln mit Lichtbrechung, runde Ecken.') },
  { id: 'fluent', label: 'Fluent', desc: t('Wie Windows 11: ruhige Flächen mit feinen Kanten, kleine Rundungen, Auswahl mit kurzem Akzentstrich.') }
]

export const themeOf = (cfg) => (THEMES.some((t) => t.id === cfg?.theme) ? cfg.theme : 'midnight')
export const styleOf = (cfg) => (STYLES.some((s) => s.id === cfg?.style) ? cfg.style : STYLES[0].id)

export function applyAppearance (cfg) {
  const theme = themeOf(cfg)
  const style = styleOf(cfg)
  const root = document.documentElement
  root.dataset.theme = theme
  root.dataset.style = style
  setLiquidGlass(style === 'glass')
  setViceWall(theme === 'vice')
  // Bewegtes Licht hinter dem Glas – nur dort, wo die Seite durchsichtig ist (bei „Vice“ liegen dort die Bilder).
  setBackdrop(style === 'glass' && theme !== 'vice' ? backdropOf(cfg) : 'off')
  // Acrylglas von Windows hinter dem Fenster – die Seite ist dann durchsichtig.
  api.setGlass(style === 'glass').catch(() => {})
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ theme, style }))
  } catch {
    // Ohne Zwischenspeicher blitzt beim Start höchstens kurz der Standard auf.
  }
}
