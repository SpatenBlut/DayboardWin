# HUB sync server

Small self-hosted server that keeps HUB in sync within a team: ticket status, notes and pipeline
progress. Every member has their own profile, can connect several PCs and can view the tickets of the
others. One server is one team.

The server can't read anything. HUB encrypts every record before sending it, and the key never
reaches the server.

## Set up

You need a machine with Docker, a domain pointing to it, and a reverse proxy for HTTPS (HUB refuses
plain HTTP).

1. Copy this folder to the server and start it:

   ```sh
   docker compose up -d --build
   ```

2. Put HTTPS in front. For [Caddy](https://caddyserver.com), adapt `Caddyfile.example`.
   `https://your-domain/v1/health` should now answer with `"ok": true`.

3. Read the setup code from the log:

   ```sh
   docker logs hub-sync
   ```

4. In HUB, enter the address and the setup code. On a first start HUB asks whether you want to join a
   company; otherwise open **Settings → Team sync → Join**. You become the admin and create the
   company profile: your own settings (tabs, pipelines, statuses, Jira and Confluence addresses, look)
   become the default for everyone who joins. Later you change it under **Settings → Team sync →
   Company profile** (name, logo, which areas are shared, which extra fields new people are asked for,
   **Update for everyone**).

5. Click **Invite a team member**. HUB shows the server address and a code of 20 characters
   (`XXXXX-XXXXX-XXXXX-XXXXX`) and copies a link of the form `address/#code`. Send either to your
   teammate. They enter both when HUB asks to join a company (or under **Settings → Team sync → Join**).

An invitation works once and for 24 hours. The code is made on your PC and is never sent to the
server: the server only gets a value derived from it, to check the code, and the team key encrypted
with a second value derived from it. Still, send invitations only through a channel you trust.

## Settings

Copy `.env.example` to `.env` to change them.

| Variable | Default | Meaning |
| --- | --- | --- |
| `BIND` | `127.0.0.1` | Address the port is published on. Change it only if the proxy runs on another machine. |
| `PORT` | `3000` | Published port |

Without Docker: Node 24 or newer, then `DATA_DIR=./data node server.js`. There are no packages to install.

## Maintenance

```sh
docker exec hub-sync node server.js setup-code        # new setup code, only while there are no members
docker exec hub-sync node server.js users             # list member IDs
docker exec hub-sync node server.js make-admin <id>   # give a member admin rights
```

HUB shows a member's ID when you hover over their name.

**Backup:** everything is in the Docker volume (`/data`). Stop the container before copying it. After
restoring an older backup, the PCs load the server's state again and add what they still have.

**Update:** copy the new files over and run `docker compose up -d --build`. When you update from 1.0 to
1.1 nothing else is needed: the database is upgraded automatically. HUB 3.19.0 keeps syncing with a 1.1
server, and its long invitations (`HUB1-…`) still work when pasted into the code field. It doesn't know
company profiles or the new short codes, so update the PCs too.

## What the server knows

It stores member IDs, roles, hashed access tokens, and for each record an ID, size and time. The IDs
are keyed hashes, so ticket numbers can't be guessed from them. It also stores one encrypted company
profile with its revision, and for each open invitation a hash of the code and the team key encrypted
with a value derived from the code. It can't read names, notes, statuses, ticket numbers or the
company profile (name, logo, default settings).

Each member also has a private profile. It holds their own settings and, if they turned on the knowledge
base in HUB, the notes of the AI assistant, the folders of the knowledge base they allowed the AI to read,
and their solved tickets with their own answers. All of it is compressed and encrypted on the PC with a key
that only this member's own PCs have, so neither the server nor the other members or admins can read it.
The server only hands it to that member's PCs.

Limits you should know:

- Whoever runs the server can delete data or hand out an older version of a record.
- A removed member loses access right away, but keeps what their PC had already loaded. The team key
  stays the same. If the key must change, start again with an empty volume and invite everyone anew.
- If all PCs lose their access, the data on the server can't be recovered.
- If a member loses all PCs, their private profile on the server can't be read any more, not even with an invitation from an admin.

## API

All bodies are JSON. Except for `health` and `join`, requests need `Authorization: Bearer <token>`.

| Request | Purpose |
| --- | --- |
| `GET /v1/health` | Version and protocol |
| `POST /v1/join` `{ code }` | Redeem a one-time code. Returns the access token for this PC and, for invitations made by HUB, `box` (the encrypted team key) |
| `POST /v1/sync` `{ since, changes: [{ id, base, data }] }` | Send changes, get everything newer than `since`. The answer also carries `company`, the revision of the company profile, and `notes`, the highest revision among your own notes (0 if none; its presence also tells HUB that the server supports notes) |
| `POST /v1/notes` `{ since, changes: [{ id, base, data }] }` | Same exchange for the private notes of the calling member. Only their own rows go in and come back (`{ rev, more, reset, records: [{ id, rev, data }], conflicts }`). A record may have up to 256 KiB of encrypted text |
| `POST /v1/notes/get` `{ ids }` | Single private records of the calling member by ID (up to 50), `{ records: [{ id, rev, data }] }`. A PC uses it to fetch one record, for example the settings, before it has loaded the rest |
| `POST /v1/invites` `{ kind, code, box }` | `member` (admins) or `device` (another PC for your own profile). `code` is a value derived from the invitation code, `box` the encrypted team key; the answer only has `expires` |
| `GET /v1/company` | Encrypted company profile `{ rev, data }`; `rev` 0 means there is none |
| `PUT /v1/company` `{ base, data }` | Replace the company profile (admins). `base` is the revision it is based on, `409 company_changed` if someone was faster; `data: null` removes it |
| `DELETE /v1/device` | Disconnect this PC |
| `DELETE /v1/users/<id>` | Remove a member and their data (admins) |

`base` is the revision the client last saw of a record. If another PC was faster, the server keeps its
version and lists the ID under `conflicts`; HUB merges and sends again. `data: null` deletes a record.

New kinds of data need no server change: the server only sees opaque records.

## Tests

```sh
npm test
```
