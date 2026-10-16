// Theme und Stil vom letzten Start setzen, bevor die Seite zum ersten Mal
// gezeichnet wird. Die Wahrheit steht in config.json (siehe appearance.js).
try {
  const saved = JSON.parse(localStorage.getItem('dayboard.appearance') || '{}')
  if (saved.theme) document.documentElement.dataset.theme = saved.theme
  if (saved.style) document.documentElement.dataset.style = saved.style
} catch {
  // Kein Zwischenspeicher – dann gilt der Standard bis die Config geladen ist.
}
