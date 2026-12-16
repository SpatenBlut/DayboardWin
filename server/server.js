// HUB sync server: stores encrypted records for one team and hands out what changed.
//
// It never sees content. Clients encrypt every record before sending it, so the server only knows
// members, opaque record IDs, sizes and times. No npm packages, only Node (http + node:sqlite).
//
//   node server.js                  start
//   node server.js setup-code       new one-time code for the first member
//   node server.js users            list member IDs
//   node server.js make-admin <id>  let a member invite and remove others

import { createServer } from 'node:http'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const VERSION = '1.1.0'
const PROTOCOL = 1

const HOUR = 3_600_000
const LIMITS = {
  body: 2 * 1024 * 1024, // bytes per request
  record: 96 * 1024, // characters per encrypted record
  note: 256 * 1024, // characters per encrypted note (private to one member, compressed by the client)
  company: 1024 * 1024, // characters of the encrypted company profile (settings and logo)
  changes: 200, // records per request
  records: 10_000, // stored records per member, and separately stored notes per member (including deletion markers)
  page: 500, // records per answer
  pageChars: 4 * 1024 * 1024,
  members: 100,
  openInvites: 50
}
const INVITE_HOURS = 24
/** Deletion markers are kept this long, so a PC that was off for a while still learns about them. */
const TOMBSTONE_DAYS = 180

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, role TEXT NOT NULL, created INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token TEXT NOT NULL UNIQUE, created INTEGER NOT NULL, seen INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS invites (
    code TEXT PRIMARY KEY, kind TEXT NOT NULL, user TEXT REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS records (
    user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL, rev INTEGER NOT NULL, data TEXT, at INTEGER NOT NULL, PRIMARY KEY (user, id));
  CREATE UNIQUE INDEX IF NOT EXISTS records_rev ON records(rev);
  CREATE TABLE IF NOT EXISTS notes (
    user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL, rev INTEGER NOT NULL, data TEXT, at INTEGER NOT NULL, PRIMARY KEY (user, id));
  CREATE UNIQUE INDEX IF NOT EXISTS notes_user_rev ON notes(user, rev);
  CREATE TABLE IF NOT EXISTS company (id INTEGER PRIMARY KEY CHECK (id = 1), rev INTEGER NOT NULL, data TEXT);
  INSERT OR IGNORE INTO meta VALUES ('rev', 0);
`

const hash = (secret) => createHash('sha256').update(secret).digest('hex')
const secret = () => randomBytes(24).toString('base64url')

class HttpError extends Error {
  constructor (status, code) {
    super(code)
    this.status = status
  }
}

export function openStore (dir, now = Date.now) {
  mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(join(dir, 'sync.db'))
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
  db.exec(SCHEMA)
  // Added in 1.1: the team key, encrypted with the invitation code.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('invites') WHERE name = 'box'").get()) db.exec('ALTER TABLE invites ADD COLUMN box TEXT')

  const statements = new Map()
  const sql = (text) => {
    if (!statements.has(text)) statements.set(text, db.prepare(text))
    return statements.get(text)
  }
  const tx = (fn) => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  }
  const count = (text, ...args) => sql(text).get(...args).n

  /**
   * One-time code. HUB brings its own: it keeps the code the person types in and sends only a value derived
   * from it, plus box, the team key encrypted with another derived value. So the server can hand out the key
   * without being able to read it. Without own, the server makes up a code (setup, HUB 3.19.0).
   */
  function createInvite (kind, user = null, own = null) {
    sql('DELETE FROM invites WHERE expires <= ?').run(now())
    // A new setup code replaces the old one.
    if (kind === 'admin') sql("DELETE FROM invites WHERE kind = 'admin'").run()
    else if (count('SELECT COUNT(*) AS n FROM invites') >= LIMITS.openInvites) throw new HttpError(429, 'too_many_invites')
    const code = own?.code || secret()
    const expires = now() + INVITE_HOURS * HOUR
    sql('INSERT INTO invites (code, kind, user, expires, box) VALUES (?, ?, ?, ?, ?)').run(hash(code), kind, user, expires, own?.box || null)
    return own ? { expires } : { code, expires }
  }

  /** Redeem a one-time code: 'admin' and 'member' create a profile, 'device' adds a PC to an existing one. */
  const join_ = (code) => tx(() => {
    const invite = sql('SELECT * FROM invites WHERE code = ? AND expires > ?').get(hash(code), now())
    if (!invite) throw new HttpError(403, 'invalid_code')
    let user = invite.user
    if (invite.kind !== 'device') {
      if (count('SELECT COUNT(*) AS n FROM users') >= LIMITS.members) throw new HttpError(409, 'team_full')
      user = randomUUID()
      sql('INSERT INTO users VALUES (?, ?, ?)').run(user, invite.kind, now())
    }
    sql('DELETE FROM invites WHERE code = ?').run(invite.code)
    const token = secret()
    const device = randomUUID()
    sql('INSERT INTO devices VALUES (?, ?, ?, ?, ?)').run(device, user, hash(token), now(), now())
    return { token, user, device, role: sql('SELECT role FROM users WHERE id = ?').get(user).role, box: invite.box }
  })

  function authenticate (token) {
    const device = token && sql('SELECT d.id, d.user, d.seen, u.role FROM devices d JOIN users u ON u.id = d.user WHERE d.token = ?').get(hash(token))
    if (!device) throw new HttpError(401, 'unauthorized')
    if (now() - device.seen > HOUR) sql('UPDATE devices SET seen = ? WHERE id = ?').run(now(), device.id)
    return device
  }

  /** The company profile belongs to the team, not to a member: name, logo and default settings. rev 0 = none. */
  const company = () => sql('SELECT rev, data FROM company WHERE id = 1').get() || { rev: 0, data: null }

  const setCompany = (base, data) => tx(() => {
    const current = company()
    if (current.rev !== base) throw new HttpError(409, 'company_changed')
    // Time-based, so a revision never comes back with other content after restoring a backup.
    const rev = Math.max(current.rev + 1, now())
    sql('INSERT INTO company VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET rev = excluded.rev, data = excluded.data').run(rev, data)
    return { rev }
  })

  const users = () => sql('SELECT id, role FROM users ORDER BY created, id').all()

  /**
   * Store changes and return everything newer than since. base is the revision the client last saw
   * of a record: if someone else (another PC of the same member) was faster, nothing is overwritten
   * and the ID comes back under conflicts. The client merges and sends again.
   * Records go to the whole team, notes only back to their owner. The table name comes from this
   * constant list and never from input, so it is safe to put into the statements.
   */
  const TABLES = { records: 'records', notes: 'notes' }
  const exchange = (kind, user, since, changes) => tx(() => {
    const table = TABLES[kind]
    const own = kind === 'notes'
    // Notes: only the caller's own rows, so other members never show up in the paging.
    const scope = own ? 'user = ? AND ' : ''
    const scopeArgs = own ? [user] : []
    const conflicts = []
    let rev = sql("SELECT value FROM meta WHERE key = 'rev'").get().value
    // Server restored from a backup: the client is ahead and has to load everything again.
    const reset = since > rev
    if (reset) since = 0
    let stored = changes.length ? count(`SELECT COUNT(*) AS n FROM ${table} WHERE user = ?`, user) : 0
    for (const { id, data, base } of changes) {
      const current = sql(`SELECT rev FROM ${table} WHERE user = ? AND id = ?`).get(user, id)
      // A missing record is fine: its deletion marker may have been cleaned up in the meantime.
      if (current && current.rev !== base) {
        conflicts.push(id)
        continue
      }
      if (!current && ++stored > LIMITS.records) throw new HttpError(409, 'storage_full')
      sql(`INSERT INTO ${table} VALUES (?, ?, ?, ?, ?) ON CONFLICT(user, id) DO UPDATE SET rev = excluded.rev, data = excluded.data, at = excluded.at`)
        .run(user, id, ++rev, data, now())
    }
    if (changes.length) sql("UPDATE meta SET value = ? WHERE key = 'rev'").run(rev)

    const records = []
    let size = 0
    let more = false
    let last = since
    for (const row of sql(`SELECT user, id, rev, data FROM ${table} WHERE ${scope}rev > ? ORDER BY rev LIMIT ?`).all(...scopeArgs, since, LIMITS.page + 1)) {
      size += row.data?.length || 0
      if (records.length >= LIMITS.page || (records.length && size > LIMITS.pageChars)) {
        more = true
        break
      }
      records.push(row)
      last = row.rev
    }
    // Conflicting records always come along, even if the client should already know them.
    for (const id of conflicts) {
      if (!records.some((r) => r.user === user && r.id === id)) records.push(sql(`SELECT user, id, rev, data FROM ${table} WHERE user = ? AND id = ?`).get(user, id))
    }
    // Own rows always have a rev <= the global counter and later ones get a higher one, so a client
    // that stores this rev can't miss one of its rows.
    return { rev: more ? last : rev, more, reset, records: own ? records.map((r) => ({ id: r.id, rev: r.rev, data: r.data })) : records, conflicts }
  })

  const sync = (user, since, changes) => ({
    ...exchange('records', user, since, changes),
    users: users(),
    company: company().rev,
    // Highest rev among the member's own notes: tells clients whether there is something new, and that notes exist.
    notes: sql('SELECT MAX(rev) AS n FROM notes WHERE user = ?').get(user).n || 0
  })
  const notes = (user, since, changes) => exchange('notes', user, since, changes)
  const getNotes = (user, ids) => ids.map((id) => sql('SELECT id, rev, data FROM notes WHERE user = ? AND id = ?').get(user, id)).filter(Boolean)

  return {
    sql,
    users,
    sync,
    notes,
    getNotes,
    company,
    setCompany,
    createInvite,
    authenticate,
    join: join_,
    removeUser (id) {
      if (!sql('DELETE FROM users WHERE id = ?').run(id).changes) throw new HttpError(404, 'not_found')
    },
    makeAdmin: (id) => sql("UPDATE users SET role = 'admin' WHERE id = ?").run(id).changes > 0,
    removeDevice: (id) => sql('DELETE FROM devices WHERE id = ?').run(id),
    cleanUp () {
      sql('DELETE FROM invites WHERE expires <= ?').run(now())
      for (const table of ['records', 'notes']) sql(`DELETE FROM ${table} WHERE data IS NULL AND at < ?`).run(now() - TOMBSTONE_DAYS * 24 * HOUR)
    },
    close: () => db.close()
  }
}

/* ---------------------------------------------------------------- http */

async function readJson (req) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > LIMITS.body) throw new HttpError(413, 'too_large')
    chunks.push(chunk)
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
    if (body && typeof body === 'object' && !Array.isArray(body)) return body
  } catch { /* answered below */ }
  throw new HttpError(400, 'bad_request')
}

const isBase64 = (text, max) => typeof text === 'string' && text.length > 0 && text.length <= max && /^[A-Za-z0-9+/=]+$/.test(text)
const isRev = (n) => Number.isSafeInteger(n) && n >= 0

function checkChanges (changes, limit) {
  if (!Array.isArray(changes) || changes.length > LIMITS.changes) throw new HttpError(400, 'bad_request')
  const seen = new Set()
  for (const c of changes) {
    const ok = c && typeof c.id === 'string' && /^[a-z0-9]{16,64}$/.test(c.id) && isRev(c.base) && !seen.has(c.id) &&
      (c.data === null || (typeof c.data === 'string' && c.data.length > 0 && /^[A-Za-z0-9+/=]+$/.test(c.data)))
    if (!ok) throw new HttpError(400, 'bad_request')
    if (c.data && c.data.length > limit) throw new HttpError(413, 'record_too_large')
    seen.add(c.id)
  }
  return changes
}

export function createApp (store) {
  const routes = {
    'GET /v1/health': () => ({ ok: true, name: 'hub-sync', version: VERSION, protocol: PROTOCOL }),
    'POST /v1/join': async (req) => {
      const { code } = await readJson(req)
      if (typeof code !== 'string' || code.length > 100) throw new HttpError(400, 'bad_request')
      return store.join(code)
    },
    'POST /v1/sync': async (req, me) => {
      const { since = 0, changes = [] } = await readJson(req)
      if (!isRev(since)) throw new HttpError(400, 'bad_request')
      return store.sync(me.user, since, checkChanges(changes, LIMITS.record))
    },
    // Single private records by ID, for a PC that needs one before it has loaded the rest.
    'POST /v1/notes/get': async (req, me) => {
      const { ids } = await readJson(req)
      if (!Array.isArray(ids) || ids.length > 50 || !ids.every((id) => typeof id === 'string' && /^[a-z0-9]{16,64}$/.test(id))) throw new HttpError(400, 'bad_request')
      return { records: store.getNotes(me.user, ids) }
    },
    // The member's private notes: same exchange, but only their own rows.
    'POST /v1/notes': async (req, me) => {
      const { since = 0, changes = [] } = await readJson(req)
      if (!isRev(since)) throw new HttpError(400, 'bad_request')
      return store.notes(me.user, since, checkChanges(changes, LIMITS.note))
    },
    'POST /v1/invites': async (req, me) => {
      const { kind, code, box } = await readJson(req)
      const own = code === undefined ? null : { code, box }
      if (own && !(typeof code === 'string' && /^[A-Za-z0-9_-]{32,64}$/.test(code) && isBase64(box, 200))) throw new HttpError(400, 'bad_request')
      if (kind === 'device') return store.createInvite('device', me.user, own)
      if (kind !== 'member') throw new HttpError(400, 'bad_request')
      if (me.role !== 'admin') throw new HttpError(403, 'admin_only')
      return store.createInvite('member', null, own)
    },
    'GET /v1/company': () => store.company(),
    // Replace the company profile (data null removes it). base: the revision this change is based on.
    'PUT /v1/company': async (req, me) => {
      if (me.role !== 'admin') throw new HttpError(403, 'admin_only')
      const { base, data } = await readJson(req)
      if (typeof data === 'string' && data.length > LIMITS.company) throw new HttpError(413, 'company_too_large')
      if (!isRev(base) || !(data === null || isBase64(data, LIMITS.company))) throw new HttpError(400, 'bad_request')
      return store.setCompany(base, data)
    },
    // Disconnect this PC; the profile and its records stay.
    'DELETE /v1/device': (_req, me) => {
      store.removeDevice(me.id)
      return { ok: true }
    },
    // Remove a member with all records.
    'DELETE /v1/users': (_req, me, id) => {
      if (me.role !== 'admin') throw new HttpError(403, 'admin_only')
      if (id === me.user) throw new HttpError(400, 'not_yourself')
      store.removeUser(id)
      return { ok: true }
    }
  }
  const open = new Set(['GET /v1/health', 'POST /v1/join'])

  return async (req, res) => {
    let status = 200
    let answer
    try {
      const path = new URL(req.url, 'http://localhost').pathname
      const user = /^\/v1\/users\/([0-9a-f-]{36})$/.exec(path)?.[1]
      const name = `${req.method} ${user ? '/v1/users' : path}`
      const route = Object.hasOwn(routes, name) ? routes[name] : null
      if (!route || (name === 'DELETE /v1/users' && !user)) throw new HttpError(404, 'not_found')
      const me = open.has(name) ? null : store.authenticate(/^Bearer (\S+)$/.exec(req.headers.authorization || '')?.[1])
      answer = await route(req, me, user)
    } catch (err) {
      status = err instanceof HttpError ? err.status : 500
      answer = { error: err instanceof HttpError ? err.message : 'internal' }
      if (status === 500) console.error(`${req.method} failed:`, err)
      // The rest of an oversized body is not read.
      if (status === 413) res.setHeader('Connection', 'close')
    }
    const body = JSON.stringify(answer)
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    })
    res.end(body)
  }
}

/* --------------------------------------------------------------- start */

function main () {
  const store = openStore(process.env.DATA_DIR || './data')
  const showSetupCode = () => {
    const { code } = store.createInvite('admin')
    console.log(`\nSetup code (works once, valid ${INVITE_HOURS} hours):\n\n  ${code}\n\nEnter it in HUB together with the address of this server (first start, or Settings > Team sync).\n`)
  }
  const [command, id] = process.argv.slice(2)
  if (command) {
    // A second setup would create a new encryption key and split the team, so it only works on an empty server.
    if (command === 'setup-code' && !store.users().length) showSetupCode()
    else if (command === 'setup-code') console.log('This server already has members. Ask an admin for an invitation, or use make-admin.')
    else if (command === 'users') for (const u of store.users()) console.log(`${u.id}  ${u.role}`)
    else if (command === 'make-admin') console.log(store.makeAdmin(id || '') ? 'Done.' : 'No member with this ID.')
    else console.log('Commands: setup-code, users, make-admin <id>')
    store.close()
    return
  }
  if (!store.users().length) showSetupCode()
  store.cleanUp()
  setInterval(store.cleanUp, 24 * HOUR).unref()

  const port = Number(process.env.PORT) || 3000
  const server = createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, createApp(store))
  server.listen(port, process.env.HOST || '0.0.0.0', () => console.log(`hub-sync ${VERSION} on port ${port}`))
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => {
      server.close(() => { store.close(); process.exit(0) })
      server.closeAllConnections()
    })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
