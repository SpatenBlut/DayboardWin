// Theme, Stil und Ansicht (HUB oder ein Werkzeug) vom letzten Start setzen, bevor
// die Seite zum ersten Mal gezeichnet wird. Die Wahrheit für Theme und Stil
// steht in config.json (siehe appearance.js), die Ansicht ist nur ein Merker (hub.js).
try {
  const saved = JSON.parse(localStorage.getItem('dayboard.appearance') || '{}')
  if (saved.theme) document.documentElement.dataset.theme = saved.theme
  // Ohne gemerkten Stil (oder mit einem entfernten wie „Flach“) gilt gleich Kompakt; appearance.js prüft nach.
  // Liste wie STYLES in appearance.js (boot.js ist kein Modul und kann sie nicht importieren).
  document.documentElement.dataset.style = ['compact', 'glass', 'fluent'].includes(saved.style) ? saved.style : 'compact'
  // Unbekannte Werte prüft hub.js (VIEWS) – hier nur übernehmen, damit nichts aufblitzt.
  document.documentElement.dataset.view = localStorage.getItem('hub.view') || 'hub'
} catch {
  // Kein Zwischenspeicher – dann gilt der Standard bis die Config geladen ist.
  document.documentElement.dataset.style = 'compact'
  document.documentElement.dataset.view = 'hub'
}
