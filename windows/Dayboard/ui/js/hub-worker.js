// Sandkasten für den Code von Automationen und eigenen Endpunkten (hub-script.js startet
// ihn je Lauf neu und beendet ihn danach). Kein Netz, kein DOM, keine Brücke zum Host:
// Der Code sieht nur ticket, pipeline, step, args und hub. Jeder hub-Aufruf geht als
// Nachricht an die Oberfläche, die ihn gegen die Endpunkte prüft (Einstellungen → KI-Endpunkte).
'use strict'

const post = self.postMessage.bind(self)
const pending = new Map()
let seq = 0

// Was nach draussen führen könnte, gibt es hier nicht – auch nicht über den Prototyp.
for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'WebTransport', 'EventSource', 'importScripts', 'Worker', 'SharedWorker', 'indexedDB', 'caches', 'BroadcastChannel', 'Request', 'navigator']) {
  for (let o = self; o; o = Object.getPrototypeOf(o)) {
    try { delete o[name] } catch {}
  }
  try { Object.defineProperty(self, name, { value: undefined, writable: false, configurable: false }) } catch {}
}

const call = (name, args) => new Promise((resolve, reject) => {
  const id = ++seq
  pending.set(id, { resolve, reject })
  post({ type: 'call', id, name, args })
})

const hub = Object.freeze({
  note: (key, text) => call('note', [key, text]),
  status: (key, status) => call('status', [key, status]),
  summary: (key, text) => call('summary', [key, text]),
  todo: (text) => call('todo', [text]),
  step: (key, step, done = true) => call('step', [key, step, done]),
  pipeline: (key, pipeline) => call('pipeline', [key, pipeline]),
  mail: (to, subject, text) => call('mail', [to, subject, text]),
  notify: (text, key = '') => call('notify', [text, key]),
  read: (what, params = {}) => call('read', [what, params]),
  call: (name, args = {}) => call('call', [name, args]),
  log: (text) => call('log', [text])
})

const AsyncFunction = (async () => {}).constructor

self.onmessage = async (e) => {
  const m = e.data || {}
  if (m.type === 'result') {
    const waiting = pending.get(m.id)
    pending.delete(m.id)
    if (waiting) m.ok ? waiting.resolve(m.result) : waiting.reject(new Error(m.error))
    return
  }
  if (m.type === 'check') {
    // Nur übersetzen, nicht ausführen: Syntaxfehler zeigen, bevor etwas gespeichert wird.
    try {
      void new AsyncFunction('hub', 'ticket', 'pipeline', 'step', 'args', String(m.code || ''))
      post({ type: 'done', ok: true, value: null })
    } catch (err) {
      post({ type: 'done', ok: false, error: err?.message || String(err) })
    }
    return
  }
  if (m.type !== 'run') return
  try {
    const fn = new AsyncFunction('hub', 'ticket', 'pipeline', 'step', 'args', String(m.code || ''))
    const c = m.context || {}
    const value = await fn(hub, c.ticket ?? null, c.pipeline ?? null, c.step ?? null, c.args ?? {})
    post({ type: 'done', ok: true, value: value == null ? null : String(typeof value === 'object' ? JSON.stringify(value) : value).slice(0, 500) })
  } catch (err) {
    post({ type: 'done', ok: false, error: err?.message || String(err) })
  }
}
