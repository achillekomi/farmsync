# FarmSync

> **Rebuild in progress (palier 3).** This proof of concept is being turned into the
> foundation of the farm management app, in four phases: (1) accounts, roles per farm,
> phone + PIN sign-in, the shared table registry; (2) sync; (3) files; (4) the PWA and
> end-to-end tests. Until phase 4 lands, the screens described below are not usable
> and parts of this README describe the old proof of concept. Server tests: `npm test`.

An offline-first task app for farm teams with unreliable internet, built as a
proof of concept on Cloudflare.

Field workers on farms and ranches create tasks, change statuses, comment and attach
photos with no connection. Admins in the city see every farm. Everything syncs when a
connection returns, and nothing a person did offline is lost or duplicated.

- **Works offline**: the app opens, signs in and saves work with no network.
- **Small footprint**: one Cloudflare Worker, one D1 database, one R2 bucket.
- **No build step**: the frontend is plain JavaScript modules, with no framework and
  no runtime dependencies. The only dev dependency is Wrangler.
- **Installable**: a PWA that can be added to the home screen on Android and iOS.

## Contents

- [What it does](#what-it-does)
- [Architecture](#architecture)
- [Run it locally](#run-it-locally)
- [Try the offline flow](#try-the-offline-flow)
- [Configuration](#configuration)
- [Deploy to Cloudflare](#deploy-to-cloudflare)
- [How it works](#how-it-works)
- [Data model](#data-model)
- [API reference](#api-reference)
- [Security](#security)
- [Tests](#tests)
- [Project layout](#project-layout)
- [Limits](#limits)
- [Before production](#before-production)

## What it does

| Role | Can do |
| --- | --- |
| **Field worker** | See the tasks of their own farm. Create tasks, change status, edit details, comment, attach photos and files. Edit or delete their own comments and files. |
| **Admin** | Everything a worker can, on every farm. Create, rename and delete farms. Delete tasks. Add people, turn their access on or off, reset passwords, move a worker to another farm. |

Other features:

- Tasks have a title, notes, status (open, doing, done), priority, due date and assignee.
- Photos are resized and compressed on the phone before they are stored or sent.
- A sync badge shows how many changes and files are still waiting to be sent.
- A **Simulate offline** switch makes the offline behaviour easy to demonstrate.
- When a new version is deployed, phones download it in the background and offer to reload.

## Architecture

```
            Phone (browser or installed PWA)
 ┌───────────────────────────────────────────────────┐
 │  UI (app.js)                                      │
 │     │ reads and writes only                       │
 │     ▼                                             │
 │  IndexedDB: farms, tasks, comments, attachments,  │
 │             users, outbox, blobs, meta, creds     │
 │     │                                             │
 │  Sync engine (sync.js): push → upload → pull      │
 │  Service worker (sw.js): caches the app shell     │
 └─────┬─────────────────────────────────────────────┘
       │ HTTPS, when a connection exists
       ▼
 ┌───────────────────────────────────────────────────┐
 │  Cloudflare Worker                                │
 │   static files (public/)   ← app shell            │
 │   /api/auth/*              ← setup, login         │
 │   /api/sync/push, /pull    ← data sync            │
 │   /api/files/:id           ← photo and file bytes │
 │   /api/admin/users         ← people and access    │
 └─────┬──────────────────────────────┬──────────────┘
       ▼                              ▼
   D1 (SQLite)                    R2 (object storage)
   rows, users, sequence          file bytes, key att/<id>
```

One Worker serves both the app and the API, so there is a single origin and no CORS.

## Run it locally

Requires Node.js 22.12 or newer (Wrangler 4's minimum).

```bash
npm install
cp wrangler.example.toml wrangler.toml   # local use works with the placeholder database id
cp .dev.vars.example .dev.vars           # then put the output of `openssl rand -hex 32` in it
npm run db:local                         # create the local database
npm run dev                              # http://localhost:8787
```

The first visit shows a setup screen that creates the first admin.

`wrangler.toml` and `.dev.vars` are ignored by git, so your account's database id and
your secret stay out of the repository.

To test on a real phone, run `npx wrangler dev --ip 0.0.0.0` and expose it through a
tunnel (`npx cloudflared tunnel --url http://localhost:8787`). Service workers and
Web Crypto require HTTPS everywhere except localhost.

## Try the offline flow

1. **Farms** tab: add one or two farms.
2. **Account → People and access**: add a field worker on one farm.
3. Open a second browser profile (or a private window) and sign in as the worker.
4. Turn on **Simulate offline** (tap the sync badge, top right), or use
   DevTools → Network → Offline.
5. As the worker: change a status, add a comment, take a photo. The badge shows what
   is waiting.
6. Reload the page while offline: the app still opens.
7. Go back online: the changes upload, and the admin sees them at their next sync.

## Configuration

| Name | Where | Required | Purpose |
| --- | --- | --- | --- |
| `AUTH_SECRET` | `.dev.vars` locally, Worker secret in production | Yes | Signs session tokens. Use `openssl rand -hex 32`. Changing it signs everyone out. |
| `SETUP_CODE` | same | No | If set, creating the first admin requires this code, so a stranger who finds the URL first can't claim a fresh deployment. |
| `database_id` | `wrangler.toml` | For deploys | The id of your D1 database. |

Bindings (in `wrangler.toml`): `DB` is the D1 database, `FILES` is the R2 bucket,
`ASSETS` is the `public/` folder.

## Deploy to Cloudflare

You need a Cloudflare account with R2 enabled.

Run everything from the project folder:

```bash
npx wrangler login
npx wrangler d1 create farmsync-db --location weur   # prints a database_id
```

Put that `database_id` in `wrangler.toml`, then:

```bash
npx wrangler r2 bucket create farmsync-files
npx wrangler secret put AUTH_SECRET                  # paste a value from `openssl rand -hex 32`
npx wrangler secret put SETUP_CODE                   # optional, see Configuration
npm run db:remote                                    # create the tables
npm run deploy                                       # prints the app's URL
```

Open the URL and create the first admin straight away: until that account exists,
anyone who opens the URL can create it (unless `SETUP_CODE` is set).

D1 has no African region yet. `weur` (Western Europe) is usually closest for West and
North Africa; `eeur` can be better for East Africa. Static files are served from
Cloudflare's edge locations either way.

### Updating a deployment

- **Frontend changes**: bump `VERSION` in `public/sw.js`, then `npm run deploy`. Phones
  download the update in the background and show a "new version" toast.
- **New migration** in `migrations/`: run `npm run db:remote` before deploying.

## How it works

### Local-first

The UI only ever reads and writes IndexedDB on the phone. A tap never waits for the
network. Each write updates the local row and appends a patch to an **outbox** in the
same transaction. Several edits to one row before a sync merge into one patch.

### Sync cycle (`public/js/sync.js`)

1. **Push** the outbox: up to 100 changes per request, gzip-compressed. If the server
   fails on a batch, the phone retries it in halves, so one bad change ends up alone and
   is refused by itself instead of blocking everything behind it.
2. **Upload** pending photo and file bytes to R2, one request per file.
3. **Pull** everything newer than the device's cursor, 500 rows per page.

It runs on app start, when the connection returns, when the app comes to the foreground,
3 seconds after a local change, every 2 minutes, and on **Sync now**. Failures retry with
backoff from 10 seconds up to 5 minutes. On Chrome for Android, Background Sync also
tells an open (even backgrounded) app to sync when the connection returns. A fully
closed app syncs the next time it is opened.

### Server rules (`src/sync.js`)

- **Client-generated UUIDs**: two offline phones can create records without collisions.
- **Global sequence number**: every accepted change gets the next `seq`. Devices pull
  "everything after seq N". Phone clocks are never trusted for sync or ordering.
- **Created time is the phone's**: `created_at` is when the person did it, so a comment
  written offline on Monday still says Monday after syncing on Thursday. It is for display
  only. The server replaces it with its own time if the phone's clock is ahead or more
  than 90 days behind, and ties are ordered by `seq`.
- **Field-level merge**: a patch only contains changed fields, so a worker changing the
  status and an admin editing notes on the same task both survive. Two people editing
  the same field: the last one to reach the server wins.
- **Idempotent**: each change has its own id, so retries after a dropped connection
  are applied once. These records are kept for at least 180 days.
- **Soft deletes**: deletions are tombstones (`deleted = 1`) so they reach other phones.
  A device's first sync skips tombstones.
- **Permissions enforced on the server**: workers only read and write their own farm,
  can't delete tasks, can't manage farms, and can only edit their own comments and files.
  Refused changes are rolled back on the phone with the server's version (never a row
  from another farm).
- **Deletes are enforced on the server**: deleting a task also deletes its comments,
  files and stored bytes, and it can't be restored. A farm can only be deleted once it
  has no tasks and no active workers.

### Photos and files

Photos are resized to 1600 px and re-encoded as JPEG on the phone before storage
(a test 780 KB photo became 60 KB; real camera photos of 3–5 MB usually land between
150 and 400 KB). Files are limited to 10 MB. Metadata syncs as a normal row;
bytes upload separately once the metadata is on the server. Only the person who added a
file can upload its bytes, the size must match the metadata, and stored bytes are never
overwritten (a retry after a lost response is a no-op). Other phones download
photos only when someone opens the task. Unsent files are never evicted; downloaded
ones are cleared oldest-first above 60 MB.

### Offline sign-in

The first sign-in on a phone must be online. The phone then keeps a PBKDF2 hash of the
password (never the password) and the session token, so the same person can sign in again
with no network. Tokens last 30 days and renew silently at each sync. If one expires
while offline, work continues and the app asks for the password at the next sync.
Turning off someone's access invalidates all their tokens at their next connection.

Signing out requires all changes **and file uploads** to be sent, so the next person on a
shared phone never sends or loses someone else's work. If that work can't be sent (for
example the account was turned off), the sign-out sheet offers a two-tap **Discard unsent
work and sign out**. If a user from another farm signs in, the phone's farm data is wiped
and re-downloaded for their farm; the wipe is refused while anything is unsent.

### Accounts

People change their own password under **Account → Change password** (their other phones
are signed out). Admins can reset someone's password or move a worker to another farm
under **Account → People and access**. Have a worker sync before moving them: unsent
work for the old farm is refused.

### App updates (`public/sw.js`)

The service worker caches the app shell and serves it cache-first, which is what lets
the app open offline. The cache is named after `VERSION`; a new value makes phones fetch
the new files in the background and offer a reload.

## Data model

Defined in `migrations/`. Ids are UUIDs generated on the device.

| Table | Holds | Notable columns |
| --- | --- | --- |
| `users` | Accounts | `email`, `role` (`admin` or `worker`), `farm_id` (workers), `active`, `token_version`, password hash and salt |
| `farms` | Farms | `name`, `location` |
| `tasks` | Tasks | `farm_id`, `title`, `notes`, `status`, `priority`, `due_date`, `assigned_to` |
| `comments` | Task comments | `task_id`, `farm_id`, `body` |
| `attachments` | File details (bytes live in R2) | `task_id`, `farm_id`, `name`, `mime`, `size`, `width`, `height`, `uploaded` |
| `counters` | The global `seq` counter | |
| `applied_mutations` | Ids of changes already applied, for idempotent retries | |

Every synced table also carries `seq` (the sync cursor), `deleted` (tombstone),
`created_by`, `created_at`, `updated_by` and `updated_at`.

## API reference

All routes are under `/api` and report errors as `{ "error": "message" }`. They take
and return JSON, except the two file routes, which send and return the raw bytes. Everything except the first three routes needs
`Authorization: Bearer <token>`.

| Method and path | Who | Purpose |
| --- | --- | --- |
| `GET /api/auth/status` | Anyone | `{ needsSetup, needsCode }`: whether the first admin still has to be created. |
| `POST /api/auth/setup` | Anyone, once | `{ name, email, password, setup_code? }` creates the first admin. Returns `{ token, user }`. |
| `POST /api/auth/login` | Anyone | `{ email, password }`. Returns `{ token, user }`. |
| `POST /api/auth/password` | Signed in | `{ current, password }` changes your own password and returns a new token. |
| `POST /api/sync/push` | Signed in | Sends changes (see below). The body may be gzip-compressed. |
| `GET /api/sync/pull?since=<seq>` | Signed in | `{ rows, cursor, hasMore, user, token? }`: rows in your scope newer than `since`. |
| `PUT /api/files/:id` | The file's creator | Uploads the bytes of an attachment whose details are already synced. |
| `GET /api/files/:id` | Same farm, or admin | Downloads the bytes. |
| `GET /api/admin/users` | Admin | Lists all users. |
| `POST /api/admin/users` | Admin | `{ name, email, password, role, farm_id? }` creates a user. |
| `PATCH /api/admin/users/:id` | Admin | Any of `{ active, password, farm_id }`. |

A push looks like this:

```json
{
  "mutations": [
    {
      "id": "<uuid of this change>",
      "table": "tasks",
      "row_id": "<uuid of the row>",
      "fields": { "status": "done" },
      "ts": 1764600000000
    }
  ]
}
```

`table` is one of `farms`, `tasks`, `comments`, `attachments`. `fields` holds only the
columns that changed; a row that doesn't exist yet is created. The response is
`{ applied: [ids], rejected: [{ id, reason, table, row_id, row }] }`, where `row` is the
server's current version for the phone to restore.

## Security

- **Passwords**: PBKDF2-SHA256, 100,000 iterations, a random salt per user. Passwords
  must be 8 to 200 characters.
- **Sessions**: HS256 tokens signed with `AUTH_SECRET`, valid 30 days. Each carries the
  user's `token_version`; disabling an account or changing its password bumps the
  version and revokes every token.
- **Scope**: every read and write is checked against the user's role and farm on the
  server. The phone's own checks are only for a better experience.
- **Input**: every field is validated by type and length. Request bodies are capped at
  8 MB after decompression, and a push at 200 changes.
- **Files**: served with `nosniff`, a sandboxing content security policy, and as a
  download unless they are a raster image.
- **Browser**: a content security policy on the app (`public/_headers`) allows scripts
  only from the app's own origin.
- **Logins**: an unknown email takes as long to refuse as a wrong password. There is no
  rate limiting in the code; see [Before production](#before-production).

## Tests

```bash
npm test
```

This starts a real local Worker on port 8799 with a throwaway database and bucket and
drives the HTTP API end to end: setup, permissions, field-level merge, idempotent
retries, file upload rules, cascading deletes, password changes and request limits.
It needs `wrangler.toml` to exist (see [Run it locally](#run-it-locally)).

The offline behaviour in the browser has no automated tests yet.

## Project layout

```
src/index.js            Worker: routes, auth, file upload/download, admin endpoints
src/sync.js             Push (validation, permissions, merge) and paginated pull
src/auth.js             PBKDF2 password hashing and signed tokens
migrations/             D1 schema
test/api.test.mjs       End-to-end API tests
public/index.html       App shell
public/sw.js            Service worker (app shell cache, Background Sync)
public/_headers         Security and cache headers for static files
public/js/app.js        Screens and interactions
public/js/sync.js       Outbox, sync cycle, triggers, backoff
public/js/db.js         IndexedDB wrapper
public/js/auth.js       Online and offline sign-in
public/js/files.js      Photo compression and local file cache
public/js/api.js        HTTP client
wrangler.example.toml   Worker configuration template
.dev.vars.example       Local secrets template
```

## Limits

| Limit | Value |
| --- | --- |
| File size | 10 MB |
| Photo size after resizing | 1600 px on the longest side |
| Changes per push request | 100 sent by the app, 200 accepted by the server |
| Rows per pull page | 500 |
| Request body | 8 MB after decompression |
| Session length | 30 days, renewed at sync during the last 7 |
| Downloaded file cache on a phone | 60 MB (unsent files don't count and are never evicted) |

## Before production

This is a proof of concept. These are worth adding first:

- **Login rate limiting** with a Cloudflare rate-limiting rule on `/api/auth/*`.
- **Browser tests** for the offline flows (outbox, sign-out rules, photo sync).
- **Resumable uploads** (R2 multipart) if people send large files over very weak links.
- **iPhone users** must add the app to the home screen: Safari can delete website data
  after weeks without use, and it has no Background Sync (sync still runs whenever the
  app is open).
- **Local data is not encrypted** on the phone. Turning off a user's access only takes
  effect when that phone next connects.
- **Change history**: same-field conflicts keep the last write silently. Add an audit
  table if you need to see who overwrote what.
- **Admin data volume**: admins download every farm. With many farms, add a date or farm
  filter to the admin pull.
