// Theme, Stil und Ansicht (HUB oder Dayboard) vom letzten Start setzen, bevor
// die Seite zum ersten Mal gezeichnet wird. Die Wahrheit für Theme und Stil
// steht in config.json (siehe appearance.js), die Ansicht ist nur ein Merker (hub.js).
try {
  const saved = JSON.parse(localStorage.getItem('dayboard.appearance') || '{}')
  if (saved.theme) document.documentElement.dataset.theme = saved.theme
  if (saved.style) document.documentElement.dataset.style = saved.style
  document.documentElement.dataset.view = localStorage.getItem('hub.view') === 'dayboard' ? 'dayboard' : 'hub'
} catch {
  // Kein Zwischenspeicher – dann gilt der Standard bis die Config geladen ist.
  document.documentElement.dataset.view = 'hub'
}
