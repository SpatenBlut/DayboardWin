// Darstellung: Theme (Farben) und Stil (Formensprache) unabhängig voneinander.
// Beides steht als data-theme / data-style auf <html>; die Regeln liegen in
// css/themes.css und css/style-*.css. boot.js setzt die Werte vom letzten Start schon vor dem
// ersten Bild, damit beim Öffnen nichts in der Standardfarbe aufblitzt.

import { api } from './api.js'
import { backdropOf, setBackdrop } from './backdrop.js'
import { setLiquidGlass } from './liquidglass.js'

const CACHE_KEY = 'dayboard.appearance'

/** colors: Hintergrund, Fläche, Akzent, zweiter Akzent – für die Vorschau; image: Hintergrundbild des Themes. */
export const THEMES = [
  { id: 'midnight', label: 'Mitternacht', colors: ['#0e0f13', '#262b37', '#5b8cff', '#7a5bff'] },
  { id: 'pink', label: 'Grau × Pink', colors: ['#111113', '#26262b', '#ff5fa2', '#b36bff'] },
  { id: 'mint', label: 'Graphit × Mint', colors: ['#0f1112', '#242829', '#3ddc97', '#2bb5c9'] },
  { id: 'violet', label: 'Lila Nacht', colors: ['#100e17', '#272236', '#a78bfa', '#f472b6'] },
  { id: 'nord', label: 'Nord', colors: ['#1d222b', '#2f3644', '#88c0d0', '#b48ead'] },
  { id: 'copper', label: 'Kupfer', colors: ['#12100e', '#2a2420', '#ff8a4c', '#f6c453'] },
  { id: 'vice', label: 'Vice', colors: ['#150a24', '#341648', '#ff4f9a', '#ffa24c'], image: 'img/vice.svg' }
]

export const STYLES = [
  { id: 'standard', label: 'Standard', desc: 'Dunkle Flächen mit weichen Schatten – wie bisher.' },
  { id: 'glass', label: 'Apple Glass', desc: 'Liquid Glass wie bei macOS: Acrylglas hinter dem Fenster, schwebende Glaskapseln mit Lichtbrechung, runde Ecken.' },
  { id: 'flat', label: 'Flach', desc: 'Ruhig und klar: keine Schatten, Karten nur mit Rahmen.' },
  { id: 'compact', label: 'Kompakt', desc: 'Dichter gesetzt – mehr Tickets auf einen Blick.' }
]

export const themeOf = (cfg) => (THEMES.some((t) => t.id === cfg?.theme) ? cfg.theme : 'midnight')
export const styleOf = (cfg) => (STYLES.some((s) => s.id === cfg?.style) ? cfg.style : 'standard')
/** Eigenes Hintergrundbild: nur der Dateiname im Datenordner, geladen über https://wall.dayboard/. */
export const wallpaperOf = (cfg) => (/^wallpaper-[\w.-]+$/.test(cfg?.wallpaper || '') ? cfg.wallpaper : '')

/** Auch von boot.js vor dem ersten Bild genutzt (dort als Kopie, ohne Module). */
export function applyWallpaper (name) {
  const root = document.documentElement
  if (name) {
    root.style.setProperty('--wallpaper', `url("https://wall.dayboard/${name}")`)
    root.dataset.wallpaper = 'on'
  } else {
    root.style.removeProperty('--wallpaper')
    delete root.dataset.wallpaper
  }
}

export function applyAppearance (cfg) {
  const theme = themeOf(cfg)
  const style = styleOf(cfg)
  const root = document.documentElement
  root.dataset.theme = theme
  root.dataset.style = style
  const wallpaper = wallpaperOf(cfg)
  applyWallpaper(wallpaper)
  setLiquidGlass(style === 'glass')
  // Bewegtes Licht hinter dem Glas – nur dort, wo die Seite durchsichtig ist.
  setBackdrop(style === 'glass' ? backdropOf(cfg) : 'off')
  // Acrylglas von Windows hinter dem Fenster – die Seite ist dann durchsichtig.
  api.setGlass(style === 'glass').catch(() => {})
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ theme, style, wallpaper }))
  } catch {
    // Ohne Zwischenspeicher blitzt beim Start höchstens kurz der Standard auf.
  }
}
