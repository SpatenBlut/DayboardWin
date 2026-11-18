// Theme, Stil und Ansicht (HUB oder ein Werkzeug) vom letzten Start setzen, bevor
// die Seite zum ersten Mal gezeichnet wird. Die Wahrheit für Theme und Stil
// steht in config.json (siehe appearance.js), die Ansicht ist nur ein Merker (hub.js).
try {
  const saved = JSON.parse(localStorage.getItem('dayboard.appearance') || '{}')
  if (saved.theme) document.documentElement.dataset.theme = saved.theme
  if (saved.style) document.documentElement.dataset.style = saved.style
  // Eigenes Hintergrundbild (wie applyWallpaper in appearance.js)
  if (/^wallpaper-[\w.-]+$/.test(saved.wallpaper || '')) {
    document.documentElement.style.setProperty('--wallpaper', `url("https://wall.dayboard/${saved.wallpaper}")`)
    document.documentElement.dataset.wallpaper = 'on'
  }
  // Unbekannte Werte prüft hub.js (VIEWS) – hier nur übernehmen, damit nichts aufblitzt.
  document.documentElement.dataset.view = localStorage.getItem('hub.view') || 'hub'
} catch {
  // Kein Zwischenspeicher – dann gilt der Standard bis die Config geladen ist.
  document.documentElement.dataset.view = 'hub'
}
