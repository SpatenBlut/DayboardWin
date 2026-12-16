import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore, createApp } from '../server.js'

const ID = 'a'.repeat(32)
const ID2 = 'b'.repeat(32)

async function start (t) {
  const clock = { now: Date.now() }
  const store = openStore(mkdtempSync(join(tmpdir(), 'hub-sync-')), () => clock.now)
  const server = createServer(createApp(store))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close(); store.close() })
  const call = async (method, path, token, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: body && JSON.stringify(body)
    })
    return { status: res.status, ...(await res.json()) }
  }
  const join_ = (code) => call('POST', '/v1/join', null, { code })
  const sync = (who, since = 0, changes = []) => call('POST', '/v1/sync', who.token, { since, changes })
  const admin = await join_(store.createInvite('admin').code)
  const invite = (who, kind) => call('POST', '/v1/invites', who.token, { kind })
  return { store, clock, call, join: join_, sync, admin, invite }
}

test('without a valid token there is no access', async (t) => {
  const { call } = await start(t)
  assert.equal((await call('GET', '/v1/health')).status, 200)
  assert.equal((await call('POST', '/v1/sync', null, {})).status, 401)
  assert.equal((await call('POST', '/v1/sync', 'wrong', {})).status, 401)
  assert.equal((await call('DELETE', '/v1/users', null)).status, 404)
})

test('codes work once and expire', async (t) => {
  const { join, admin, invite, clock } = await start(t)
  const { code } = await invite(admin, 'member')
  assert.equal((await join(code)).role, 'member')
  assert.equal((await join(code)).status, 403)
  const late = await invite(admin, 'member')
  clock.now += 25 * 3_600_000
  assert.equal((await join(late.code)).status, 403)
})

test('everyone sees all records but writes only their own', async (t) => {
  const { join, admin, invite, sync } = await start(t)
  const member = await join((await invite(admin, 'member')).code)
  await sync(admin, 0, [{ id: ID, data: 'QQ==', base: 0 }])
  const seen = await sync(member, 0, [{ id: ID, data: 'Qg==', base: 0 }])
  assert.deepEqual(seen.conflicts, [])
  assert.deepEqual(seen.records.map((r) => [r.user, r.data]), [[admin.user, 'QQ=='], [member.user, 'Qg==']])
  assert.equal(seen.users.length, 2)
  assert.deepEqual((await sync(admin, seen.rev)).records, [])
})

test('a second PC of the same profile cannot overwrite unseen changes', async (t) => {
  const { join, admin, invite, sync } = await start(t)
  const laptop = await join((await invite(admin, 'device')).code)
  assert.equal(laptop.user, admin.user)
  const first = await sync(admin, 0, [{ id: ID, data: 'QQ==', base: 0 }])
  const second = await sync(laptop, 0, [{ id: ID, data: 'Qg==', base: 0 }])
  assert.deepEqual(second.conflicts, [ID])
  assert.equal(second.records[0].data, 'QQ==')
  const again = await sync(laptop, second.rev, [{ id: ID, data: 'Qg==', base: second.records[0].rev }])
  assert.deepEqual(again.conflicts, [])
  assert.equal((await sync(admin, first.rev)).records[0].data, 'Qg==')
})

test('deletions arrive, old markers are cleaned up', async (t) => {
  const { admin, sync, store, clock } = await start(t)
  const { rev } = await sync(admin, 0, [{ id: ID, data: 'QQ==', base: 0 }, { id: ID2, data: 'QQ==', base: 0 }])
  const gone = await sync(admin, rev, [{ id: ID, data: null, base: rev - 1 }])
  assert.deepEqual(gone.records.map((r) => [r.id, r.data]), [[ID, null]])
  clock.now += 200 * 24 * 3_600_000
  store.cleanUp()
  assert.deepEqual((await sync(admin)).records.map((r) => r.id), [ID2])
})

test('a conflict always delivers the stored version', async (t) => {
  const { admin, sync } = await start(t)
  const { rev } = await sync(admin, 0, [{ id: ID, data: 'QQ==', base: 0 }])
  const res = await sync(admin, rev, [{ id: ID, data: 'Qg==', base: 0 }])
  assert.deepEqual([res.conflicts, res.records.map((r) => r.data)], [[ID], ['QQ==']])
})

test('large amounts arrive in pages without gaps', async (t) => {
  const { admin, sync } = await start(t)
  const id = (n) => String(n).padStart(32, '0')
  for (let p = 0; p < 6; p++) await sync(admin, 1e6, Array.from({ length: 200 }, (_, i) => ({ id: id(p * 200 + i), data: 'QQ==', base: 0 })))
  const ids = new Set()
  let since = 0
  let pages = 0
  let page
  do {
    page = await sync(admin, since)
    for (const r of page.records) ids.add(r.id)
    since = page.rev
    pages++
  } while (page.more)
  assert.equal(ids.size, 1200)
  assert.equal(pages, 3)
})

test('after a restore the client loads everything again', async (t) => {
  const { admin, sync } = await start(t)
  await sync(admin, 0, [{ id: ID, data: 'QQ==', base: 0 }])
  const res = await sync(admin, 999)
  assert.equal(res.reset, true)
  assert.equal(res.records.length, 1)
})

test('only admins invite and remove members', async (t) => {
  const { join, admin, invite, sync, call } = await start(t)
  const member = await join((await invite(admin, 'member')).code)
  assert.equal((await invite(member, 'member')).status, 403)
  assert.equal((await invite(member, 'device')).status, 200)
  assert.equal((await call('DELETE', `/v1/users/${admin.user}`, member.token)).status, 403)
  assert.equal((await call('DELETE', `/v1/users/${admin.user}`, admin.token)).status, 400)
  await sync(member, 0, [{ id: ID, data: 'QQ==', base: 0 }])
  assert.equal((await call('DELETE', `/v1/users/${member.user}`, admin.token)).status, 200)
  assert.equal((await sync(member)).status, 401)
  const left = await sync(admin)
  assert.deepEqual([left.records.length, left.users.length], [0, 1])
})

test('a disconnected PC loses access, the profile stays', async (t) => {
  const { join, admin, invite, sync, call } = await start(t)
  const laptop = await join((await invite(admin, 'device')).code)
  assert.equal((await call('DELETE', '/v1/device', laptop.token)).status, 200)
  assert.equal((await sync(laptop)).status, 401)
  assert.equal((await sync(admin)).status, 200)
})

test('an invitation with its own code carries the encrypted key', async (t) => {
  const { admin, call, join } = await start(t)
  const own = { kind: 'member', code: 'c'.repeat(43), box: 'Qk9Y' }
  const made = await call('POST', '/v1/invites', admin.token, own)
  assert.deepEqual([made.status, made.code], [200, undefined])
  const member = await join(own.code)
  assert.deepEqual([member.role, member.box], ['member', 'Qk9Y'])
  assert.equal((await join(own.code)).status, 403)
  for (const bad of [{ code: 'short' }, { box: 'no base64!' }, { box: undefined }]) {
    assert.equal((await call('POST', '/v1/invites', admin.token, { ...own, ...bad })).status, 400)
  }
})

test('admins write the company profile, everyone reads it', async (t) => {
  const { admin, call, join, invite, sync } = await start(t)
  const member = await join((await invite(admin, 'member')).code)
  const put = (who, base, data) => call('PUT', '/v1/company', who.token, { base, data })
  assert.equal((await sync(member)).company, 0)
  assert.equal((await put(member, 0, 'QQ==')).status, 403)
  const { rev } = await put(admin, 0, 'QQ==')
  assert.equal((await sync(member)).company, rev)
  assert.deepEqual(await call('GET', '/v1/company', member.token), { status: 200, rev, data: 'QQ==' })
  assert.equal((await call('GET', '/v1/company')).status, 401)
  assert.equal((await put(admin, 0, 'Qg==')).status, 409)
  assert.equal((await put(admin, rev, 'A'.repeat(1_100_000))).status, 413)
  assert.equal((await put(admin, rev, 'plain text!')).status, 400)
  const gone = await put(admin, rev, null)
  assert.ok(gone.rev > rev)
  assert.equal((await call('GET', '/v1/company', member.token)).data, null)
})

test('a database from 1.0 keeps working', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-sync-'))
  const old = new DatabaseSync(join(dir, 'sync.db'))
  old.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, role TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE invites (code TEXT PRIMARY KEY, kind TEXT NOT NULL, user TEXT, expires INTEGER NOT NULL);
    INSERT INTO users VALUES ('u', 'admin', 1)`)
  old.close()
  for (let i = 0; i < 2; i++) {
    const store = openStore(dir)
    const { code } = store.createInvite('member')
    assert.equal(store.join(code).role, 'member')
    store.close()
  }
})

test('bad input is rejected', async (t) => {
  const { admin, sync, call } = await start(t)
  for (const change of [{ id: 'x', data: 'QQ==', base: 0 }, { id: ID, data: 'plain text!', base: 0 }, { id: ID, data: 5, base: 0 }, { id: ID, data: 'QQ==', base: -1 }, null]) {
    assert.equal((await sync(admin, 0, [change])).status, 400)
  }
  assert.equal((await sync(admin, 'x')).status, 400)
  assert.equal((await sync(admin, 0, [{ id: ID, data: 'A'.repeat(100_000), base: 0 }])).status, 413)
  assert.equal((await call('GET', '/constructor')).status, 404)
})

const notes = (call, who, since = 0, changes = []) => call('POST', '/v1/notes', who.token, { since, changes })

test('notes reach only the PCs of their member', async (t) => {
  const { join, admin, invite, sync, call } = await start(t)
  const member = await join((await invite(admin, 'member')).code)
  const laptop = await join((await invite(member, 'device')).code)
  assert.equal((await sync(member)).notes, 0)
  const first = await notes(call, member, 0, [{ id: ID, data: 'QQ==', base: 0 }])
  assert.deepEqual(first.records.map((r) => [r.id, r.data, r.user]), [[ID, 'QQ==', undefined]])
  assert.equal(first.users, undefined)
  const second = await notes(call, laptop)
  assert.deepEqual(second.records.map((r) => [r.id, r.data]), [[ID, 'QQ==']])
  // Neither another member nor an admin sees it, in any answer.
  assert.deepEqual((await notes(call, admin)).records, [])
  assert.equal(JSON.stringify(await sync(admin)).includes('QQ=='), false)
  assert.deepEqual((await sync(admin)).records, [])
  assert.equal((await sync(admin)).notes, 0)
  assert.equal((await sync(member)).notes, first.records[0].rev)
  assert.equal((await sync(laptop)).notes, first.records[0].rev)
  assert.equal((await sync(laptop)).records.length, 0)
})

test('other members rows never hide notes from the paging', async (t) => {
  const { join, admin, invite, sync, call } = await start(t)
  const member = await join((await invite(admin, 'member')).code)
  await notes(call, member, 0, [{ id: ID, data: 'QQ==', base: 0 }])
  await sync(admin, 0, [{ id: ID2, data: 'QQ==', base: 0 }])
  const after = await notes(call, admin, 0, [{ id: ID, data: 'Qg==', base: 0 }])
  assert.deepEqual([after.conflicts, after.records.map((r) => r.data)], [[], ['Qg==']])
  // The client stores rev; its next note must still arrive.
  const seen = await notes(call, member)
  await notes(call, admin, 0, [{ id: ID2, data: 'QQ==', base: 0 }])
  await notes(call, member, 0, [{ id: ID2, data: 'Qg==', base: 0 }])
  assert.deepEqual((await notes(call, member, seen.rev)).records.map((r) => r.id), [ID2])
})

test('notes detect conflicts and deliver deletions', async (t) => {
  const { join, admin, invite, call } = await start(t)
  const laptop = await join((await invite(admin, 'device')).code)
  const first = await notes(call, admin, 0, [{ id: ID, data: 'QQ==', base: 0 }])
  const stale = await notes(call, laptop, 0, [{ id: ID, data: 'Qg==', base: 0 }])
  assert.deepEqual([stale.conflicts, stale.records.map((r) => r.data)], [[ID], ['QQ==']])
  const rev = first.records[0].rev
  await notes(call, admin, first.rev, [{ id: ID, data: null, base: rev }])
  const gone = await notes(call, laptop, first.rev)
  assert.deepEqual(gone.records.map((r) => [r.id, r.data]), [[ID, null]])
  assert.equal((await notes(call, admin, 1e6)).reset, true)
})

test('removing a member deletes their notes, old markers are cleaned up', async (t) => {
  const { join, admin, invite, call, store, clock } = await start(t)
  const member = await join((await invite(admin, 'member')).code)
  await notes(call, member, 0, [{ id: ID, data: 'QQ==', base: 0 }])
  await notes(call, admin, 0, [{ id: ID, data: 'QQ==', base: 0 }, { id: ID2, data: 'QQ==', base: 0 }])
  await notes(call, admin, 0, [{ id: ID, data: null, base: 2 }])
  clock.now += 200 * 24 * 3_600_000
  store.cleanUp()
  assert.deepEqual((await notes(call, admin)).records.map((r) => r.id), [ID2])
  assert.equal((await call('DELETE', `/v1/users/${member.user}`, admin.token)).status, 200)
  assert.equal(store.sql('SELECT COUNT(*) AS n FROM notes WHERE user = ?').get(member.user).n, 0)
})

test('notes have their own size limit and need a token', async (t) => {
  const { admin, call } = await start(t)
  assert.equal((await notes(call, admin, 0, [{ id: ID, data: 'A'.repeat(200_000), base: 0 }])).status, 200)
  assert.equal((await notes(call, admin, 0, [{ id: ID2, data: 'A'.repeat(300_000), base: 0 }])).status, 413)
  assert.equal((await notes(call, admin, 0, [{ id: ID2, data: 'plain text!', base: 0 }])).status, 400)
  assert.equal((await call('POST', '/v1/notes', null, {})).status, 401)
  assert.equal((await call('POST', '/v1/notes', 'wrong', {})).status, 401)
})

test('a database without the notes table gets it on start', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-sync-'))
  const old = new DatabaseSync(join(dir, 'sync.db'))
  old.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, role TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE records (user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      id TEXT NOT NULL, rev INTEGER NOT NULL, data TEXT, at INTEGER NOT NULL, PRIMARY KEY (user, id));
    INSERT INTO users VALUES ('u', 'admin', 1)`)
  old.close()
  for (let i = 0; i < 2; i++) {
    const store = openStore(dir)
    assert.equal(store.notes('u', 0, [{ id: ID, data: 'QQ==', base: 0 }]).records.length, 1)
    assert.equal(store.sync('u', 0, []).notes, 1)
    store.close()
  }
})

test('single notes can be read by ID, only by their owner', async (t) => {
  const { call, admin, store, join: join_ } = await start(t)
  const member = await join_(store.createInvite('member').code)
  await notes(call, member, 0, [{ id: ID, data: 'QQ==', base: 0 }])
  const get = (who, ids) => call('POST', '/v1/notes/get', who?.token, { ids })
  assert.deepEqual((await get(member, [ID, ID2])).records.map((r) => [r.id, r.data]), [[ID, 'QQ==']])
  assert.deepEqual((await get(admin, [ID])).records, [])
  assert.equal((await get(null, [ID])).status, 401)
  assert.equal((await get(member, ['../x'])).status, 400)
})
