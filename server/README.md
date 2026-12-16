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

4. In HUB, open **Settings → Team sync → Set up a new server** and enter the address and the code.
   You are now the admin.

5. Click **Invite a team member** and send the copied code to your teammate. They paste it under
   **Accept an invitation**.

Invitation codes contain the team key. Send them only through a channel you trust.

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

**Update:** copy the new files over and run `docker compose up -d --build`.

## What the server knows

It stores member IDs, roles, hashed access tokens, and for each record an ID, size and time. The IDs
are keyed hashes, so ticket numbers can't be guessed from them. It can't read names, notes, statuses or
ticket numbers.

Limits you should know:

- Whoever runs the server can delete data or hand out an older version of a record.
- A removed member loses access right away, but keeps what their PC had already loaded. The team key
  stays the same. If the key must change, start again with an empty volume and invite everyone anew.
- If all PCs lose their access, the data on the server can't be recovered.

## API

All bodies are JSON. Except for `health` and `join`, requests need `Authorization: Bearer <token>`.

| Request | Purpose |
| --- | --- |
| `GET /v1/health` | Version and protocol |
| `POST /v1/join` `{ code }` | Redeem a one-time code, returns the access token for this PC |
| `POST /v1/sync` `{ since, changes: [{ id, base, data }] }` | Send changes, get everything newer than `since` |
| `POST /v1/invites` `{ kind }` | `member` (admins) or `device` (another PC for your own profile) |
| `DELETE /v1/device` | Disconnect this PC |
| `DELETE /v1/users/<id>` | Remove a member and their data (admins) |

`base` is the revision the client last saw of a record. If another PC was faster, the server keeps its
version and lists the ID under `conflicts`; HUB merges and sends again. `data: null` deletes a record.

New kinds of data need no server change: the server only sees opaque records.

## Tests

```sh
npm test
```
