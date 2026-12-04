# FarmSync

An offline-first farm management app for small mixed farms in Togo, running entirely on
Cloudflare's free tier (one Worker, one D1 database, one R2 bucket).

On-site managers record everything on a phone with little or no signal. Owners who live
in the city follow and control their farms from a distance. Everything is saved on the
phone first and synced when a connection returns; nothing a person did offline is lost
or duplicated.

- **Works offline**: the app opens, signs in and saves work with no network.
- **Several farms per person**, with a role on each: owner, manager or viewer. Platform
  admins see every farm.
- **Managers sign in with a phone number and a PIN.** Owners and admins use a password.
- **Owner-only data never reaches a manager's phone**: the server filters it.
- **French by default**, Ewe and Kabiyè (texts to be written by the farm team) and English.
- **Small footprint**: plain JavaScript modules, no framework, no build step, no runtime
  dependencies. The app shell is about 150 KB.

The current screens (tasks, farms, owner notes) prove the foundation. The farm's own
entities (livestock, stock and feed control, money, staff, weekly report) are added on
top of it, following the checklist in [CLAUDE.md](CLAUDE.md).

## Architecture

```
            Phone (browser or installed PWA)
 ┌───────────────────────────────────────────────────┐
 │  Screens (public/js/views, ui)                    │
 │     │ read and write only                         │
 │     ▼                                             │
 │  IndexedDB: one store per registry table, users,  │
 │             outbox, blobs, meta, creds            │
 │     │                                             │
 │  Sync engine (sync.js): push → upload → pull      │
 │  Service worker (sw.js): caches the app shell     │
 └─────┬─────────────────────────────────────────────┘
       │ HTTPS, when a connection exists
       ▼
 ┌───────────────────────────────────────────────────┐
 │  Cloudflare Worker (src/)                         │
 │   static files (public/)   ← app shell            │
 │   /api/auth/*              ← setup, sign-in       │
 │   /api/sync/push, /pull    ← data sync            │
 │   /api/files/:id           ← photo and file bytes │
 │   /api/people              ← people and access    │
 │   cron, Sunday 19:00       ← weekly owner report  │
 └─────┬──────────────────────────────┬──────────────┘
       ▼                              ▼
   D1 (SQLite)                    R2 (object storage)
```

`shared/tables.js` (the table registry) and `shared/validate.js` (field rules) are used
by both the Worker and the phone. Wrangler's build step copies them into `public/shared/`.

## Run it locally

Requirements: Node 22.12 or later.

```sh
npm install
cp .dev.vars.example .dev.vars
# put a random secret in .dev.vars: openssl rand -hex 32
npm run db:local
npm run dev
```

Open http://localhost:8787. The first screen creates the first admin. Then:

1. **Fermes** tab: add a farm.
2. **Compte → Personnes et accès**: add an owner (e-mail or phone, password) and a
   manager (phone, 4 to 6 digit PIN) to the farm.
3. Sign in as the manager in another browser profile or a private window, with the phone
   number (`90 12 34 56` works: `+228` is added) and the PIN.

## Try the offline flow

1. Tap the sync badge (top right), then **Simuler l’absence de réseau** (or turn off the
   network in the browser's developer tools).
2. Change a task's status, write a comment, take a photo. The badge shows
   “Hors ligne, 3 en attente”. Reload: the app still opens with your work.
3. Try **Se déconnecter**: it is refused while work is unsent.
4. Turn the network back on. The badge goes to “Envoi…”, then “À jour”, and the other
   phone sees the changes at its next sync (or with **Envoyer maintenant**).

## Tests

```sh
npm test        # 53 server tests in the Workers runtime (Vitest)
npm run e2e     # two-phone end-to-end test (Playwright, Chromium, 390×844)
npm run check   # node --check, translation keys, service worker file list
```

The end-to-end test starts its own `wrangler dev` with a fresh local database and a
random secret, and saves screenshots (light and dark) in `test/e2e/screenshots/`.
Install Chromium for Playwright once with `npx playwright install chromium`.

## Deploy to Cloudflare

Ask the farm owner before deploying or touching the remote database.

```sh
npx wrangler login
npx wrangler d1 create farmsync-db --location weur
# copy the printed database_id into wrangler.toml
npx wrangler r2 bucket create farmsync-files
npx wrangler secret put AUTH_SECRET          # paste: openssl rand -hex 32
npx wrangler secret put SETUP_CODE           # optional, protects the first-admin screen
npm run db:remote                            # wrangler d1 migrations apply farmsync-db --remote
npm run deploy
```

Then open the Worker's URL and create the first admin.

**Automatic deploys from GitHub.** The Worker `farmsync` is connected to this repository
with Cloudflare Workers Builds (Worker → Settings → Builds): every merge into `main` runs
`npx wrangler deploy` on Cloudflare, with no computer needed. The build shows as a check
on the commit in GitHub. Builds for other branches stay off (Settings → Builds → Branch
control): a Worker preview would reach the real database, like `preview_urls`. Migrations are never applied by it: `npm run db:remote` stays a
manual step, with the owner's go-ahead.

The Worker's name in the dashboard must stay `farmsync`, the `name` in `wrangler.toml`,
or the build fails.

**A new farm address** (e.g. `pama.efermes.com`): add it to `routes` and `APP_NAMES` in
`wrangler.toml`; the deploy creates the custom domain (the zone `efermes.com` is on the
same Cloudflare account).

**Sign-in rate limit.** The Worker already locks an account for 15 minutes after 5 wrong
attempts (doubling after each new lock) and an IP after 30. If the app is served from your
own domain on Cloudflare, also add a rate limiting rule (Security → WAF → Rate limiting
rules): requests whose URI path starts with `/api/auth/`, 20 requests per minute per IP,
action Block for 10 minutes. The free plan allows one such rule. On a `workers.dev`
address this rule isn't available, and the built-in lockout is the protection.

**Each frontend deploy**: bump `VERSION` in `public/sw.js`, so phones download the new
version (they show “Une nouvelle version est prête”).

## Free tier

Everything fits Cloudflare's free plan for the pilot: Workers (100,000 requests a day),
D1 (5 GB), R2 (10 GB, about 200 MB of photos per farm per year after compression), Cron
Triggers. Sending the weekly report by e-mail will need an e-mail provider with a free
tier; its API key will be a Worker secret.

## Project layout

```
src/        index.js (router, cron)  auth.js  sync.js  files.js  admin.js  cron.js  http.js
shared/     tables.js (registry)  validate.js (field rules, phone numbers)
migrations/ D1 migrations
public/     index.html  manifest.webmanifest  sw.js  _headers  icons/  css/app.css
  js/       app.js  db.js  api.js  auth.js  sync.js  files.js  i18n.js  format.js  data.js
    ui/     dom.js  sheet.js  shell.js  toast.js
    views/  auth.js  tasks.js  task.js  farms.js  account.js  people.js
test/api/   Vitest
test/e2e/   Playwright
scripts/    copy-shared.mjs  check-syntax.mjs  check-i18n.mjs
```
