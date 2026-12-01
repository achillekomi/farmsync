# CLAUDE.md

Rules for working on this repository. Read them before changing anything.

FarmSync is an offline-first PWA for small farms in Togo: on-site managers record
everything on low-end phones with little or no signal; owners in the city control it
from a distance. French is the default language, Ewe (`ee`) and English are supported.

## Stack (fixed, ask before changing)

- One **Cloudflare Worker** with static assets (`src/index.js`), not Pages. It serves `public/` and `/api/*`.
- **D1** (SQLite) with migrations in `migrations/`; **R2** for file bytes (`att/<id>`).
- **Wrangler 4**, Node 22.12+.
- Frontend: **plain ES modules, no build step, no framework, no runtime npm dependencies**.
  Hand-written CSS with design tokens. Keep the app shell well under 300 KB.
- IndexedDB through `public/js/db.js`. Web Crypto only (PBKDF2, HMAC-SHA256).
- Tests: Vitest in the Workers runtime (`@cloudflare/vitest-plugin`, the renamed
  `@cloudflare/vitest-pool-workers`) and Playwright end to end.
- npm uses `legacy-peer-deps` (`.npmrc`): npm 10 crashes on vitest's optional peers otherwise.

## Non-negotiable principles

1. **Local-first.** The UI reads and writes only IndexedDB. No user action waits on the network.
2. **One table registry** (`shared/tables.js`, rules in `shared/validate.js`) drives server
   validation, permissions, pull filtering and the phone's IndexedDB stores. The browser
   gets a byte-for-byte copy in `public/shared/` (made by `scripts/copy-shared.mjs`, run by
   Wrangler's build step; the copy is git-ignored). Never fork the rules.
3. **Row conventions**: `id` UUID made on the phone, `seq` (global, server-assigned, from
   `counters`), `deleted` tombstone, `created_by/at`, `updated_by/at` set by the server,
   scope column indexed with `seq`. Never auto-increment, never hard-delete synced rows.
4. **Push** (`POST /api/sync/push`, ≤ 200 mutations): partial patches merged field by
   field; idempotent by mutation id (`applied_mutations`); processed in order against an
   in-memory state; everything validated, then written in **one** `DB.batch()`.
   Rejections return `{ id, reason, code, table, row_id, row }` with the server row as the
   person may see it.
5. **Pull** (`GET /api/sync/pull?since=`): only the person's farms, tables and columns
   filtered by their role on each farm (`visibleTo`, `hiddenColumns`); 500 rows per
   table per page with the cross-table cutoff; no tombstones when `since = 0`; `scope`
   tells the phone when to wipe and resync.
6. **Roles** live in `farm_members (user_id, farm_id, role)`: `owner`, `manager`,
   `viewer` per farm; `admin` is the `users.is_admin` flag. Roles are reloaded from D1 on
   every request. **The server enforces every rule**; hiding a button is never the protection.
7. **Outbox**: a local write updates the row and appends to the outbox in one IndexedDB
   transaction; only coalesce into a patch that was never sent; emit a status event after
   every local write. Sync = push → upload files → pull.
8. **Files**: compressed on the phone (1600 px, JPEG 0.72), bytes pinned until uploaded,
   uploaded only after their row is on the server, downloaded only when the parent record
   is opened, 60 MB cache, 10 MB limit on both sides.
9. **Auth**: e-mail or phone (E.164, local 8-digit numbers get +228) with a password
   (owners, admins) or a 4–6 digit PIN (managers, viewers). PBKDF2-SHA256 100,000
   iterations. Lock after 5 failures per account (15 min, doubling) and 30 per IP.
   30-day tokens carrying only user id + `token_version`. Offline sign-in against a
   local verifier, 5 tries.
10. **UI**: every text through `t('key')` (`public/js/i18n.js`); French is the fallback,
    Ewe values stay empty until the farm team writes them (never machine-translate).
    Money through `formatMoney()` (`125 000 F`, integers only). Business dates are
    `YYYY-MM-DD` in Africa/Lome, shown dd/mm/yyyy. Inputs live in bottom sheets or the
    composer, never in the re-rendered `#content`. Escape all user content.
11. **Never deploy** and never run `--remote` migrations without the owner's go-ahead.
    Never write a secret into a file, a test or a commit.

## Gotchas (learned the hard way)

- Precache `/`, not `/index.html`: Cloudflare redirects it and a redirected response
  can't answer a navigation, so the app would not open offline.
- **Bump `VERSION` in `public/sw.js` on every frontend change**, and list every new
  frontend file in its `SHELL` (`npm run check` verifies the list).
- D1: at most 100 bound parameters per statement (use `selectIn` in `src/http.js`); bind
  only the parameters a statement uses; `DB.batch()` is a transaction, so one bad
  statement aborts all of it: validate first.
- Workers cap PBKDF2 at 100,000 iterations.
- Only coalesce local edits into never-sent patches.
- Emit a status update after each local write, or pending counts lag behind.
- Hidden toasts, sheets and backdrops must not capture taps (`pointer-events: none`).
- `navigator.onLine` lies on weak networks: rely on request outcomes and timeouts.
- Re-rendering a view must not wipe an input the person is typing in.
- R2 needs a known `Content-Length` for streamed bodies; uploads without it are refused.
- Don't reload on `controllerchange` during the first service worker install.
- When the pull finds nothing at the page limit, its cursor is the counter read in the
  same batch, so tombstones skipped on a first sync are not re-sent later.

## Commands

```sh
npm install                 # once (uses .npmrc legacy-peer-deps)
cp .dev.vars.example .dev.vars   # then put a random AUTH_SECRET in it
npm run db:local            # apply migrations to the local D1
npm run dev                 # wrangler dev on http://localhost:8787
npm test                    # server tests (Vitest, Workers runtime)
npm run e2e                 # end-to-end (Playwright; starts its own wrangler dev)
npm run check               # node --check on every JS file, translations, sw.js list
npm run db:remote           # ONLY with the owner's go-ahead
npm run deploy              # ONLY with the owner's go-ahead
```

A phase is done only when `npm test`, `npm run e2e` and `npm run check` all pass and the
screenshots in `test/e2e/screenshots/` (light and dark) have been looked at.

## Checklist: adding a synced table

1. **Migration** `migrations/NNNN_<name>.sql`: `id TEXT PRIMARY KEY`, the scope column,
   business columns, `created_by`, `created_at`, `updated_by`, `updated_at`,
   `deleted INTEGER NOT NULL DEFAULT 0`, `seq INTEGER NOT NULL`; indexes on `(seq)`,
   `(<scope>, seq)` and on any parent column.
2. **Registry entry** in `shared/tables.js`: `scope`, `cols` with rules, `required`,
   `defaults`, `parent` (and `cascade`), `permissions` per role (`'own'` where needed),
   `visibleTo`, `hiddenColumns`, `money`, `immutableAfterCreate`, `indexes`. The
   registry test (`registryErrors()`) must stay empty.
3. **Bump the IndexedDB `VERSION`** in `public/js/db.js` (stores and indexes are created
   from the registry in `onupgradeneeded`).
4. **Views** in `public/js/views/`, inputs in sheets; check permissions with `can()` and
   `roleOn()` only to hide what the server would refuse anyway. Add new files to
   `SHELL` in `public/sw.js` and bump its `VERSION`.
5. **Translations**: new keys in `fr` and `en`; `ee` gets the same keys automatically
   (empty). `npm run check` fails on a missing key.
6. **Server tests** in `test/api/`: permissions per role (including another farm and
   hidden columns), validation (enum, length, date, money), parent rules.
7. **End-to-end scenario** in `test/e2e/` if the table is used offline in the field.
