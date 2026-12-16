// Alle englischen Texte, je Bereich eine Datei (Schlüssel = deutscher Text im Code).
// Gleicher deutscher Text in zwei Dateien: die spätere gewinnt – also gleich übersetzen.
import chat from './en-chat.js'
import settings from './en-settings.js'
import pipeline from './en-pipeline.js'
import desktop from './en-desktop.js'
import tickets from './en-tickets.js'
import hub from './en-hub.js'
import company from './en-company.js'
import patchnotes from './en-patchnotes.js'

// Patchnotes zuerst: Kurze Titel dort („Neu“, „Denken“ …) sollen die Beschriftungen der Oberfläche nicht überschreiben.
export default { ...patchnotes, ...company, ...hub, ...tickets, ...desktop, ...pipeline, ...settings, ...chat }
