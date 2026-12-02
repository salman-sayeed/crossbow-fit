# Crossbow Fit

Clothing store for Bangladesh. Two Astro apps on Cloudflare Workers plus a shared core package.
Read [CLAUDE.md](CLAUDE.md) for business rules, schema and permissions.

| Path | What | Local URL |
| --- | --- | --- |
| `apps/store` | Public storefront (crossbowfit.com) | http://localhost:4321 |
| `apps/admin` | Admin dashboard (admin.crossbowfit.com) | http://localhost:4322 |
| `packages/core` | Shared code: db, schemas, permissions, utils | – |

## Requirements

- Node.js 22.23.4+ (24 recommended, see `.nvmrc`)
- pnpm 10 (`corepack enable`)
- A Cloudflare account (for deploys). The database is Cloudflare D1, so nothing else to sign up for.

## Setup

```bash
pnpm install
cp apps/admin/.env.example apps/admin/.env
# then set SESSION_SECRET (32+ chars): openssl rand -base64 32
pnpm db:migrate:local     # create the tables in the local D1 database
pnpm seed:dev             # sample categories, products and settings (local only, safe to re-run)
pnpm seed:sysadmin        # create your local sysadmin login (asks for name, email, password)
```

Wrangler reads `.env` in each app folder during local dev. Never commit it.

Local database: D1 runs locally inside workerd. Both apps keep their local data in
`.wrangler/state/` at the repo root, so store and admin see the same database.
Delete that folder to start from an empty database.

## Run locally

```bash
pnpm dev:store     # astro dev (runs inside workerd) on :4321
pnpm dev:admin     # astro dev on :4322
```

To run the real built Worker the way Cloudflare will:

```bash
pnpm --filter @crossbow/store preview   # astro build + wrangler dev
pnpm --filter @crossbow/admin preview
```

## Store API

| Route | What |
| --- | --- |
| `GET /api/products` | Active products. Filters: `audience`, `category`, `featured`, `limit` (≤60), `offset`. |
| `POST /api/orders` | Place an order. JSON body with customer, address, items `[{sku, qty}]`, payment. No prices: the server reads them from the database. Max 5 per minute per IP. |
| `POST /api/track` | `{ orderNo, phone }`, both must match. Max 10 per minute per IP (shared with the `/track` page form). |
| `GET /api/health` | Database ping. |

Rate limits use Cloudflare's rate limiting binding (`ratelimits` in `apps/store/wrangler.jsonc`).

## Admin app

- Log in at http://localhost:4322/login with the account from `pnpm seed:sysadmin`.
- Every page and API route needs a session, except `/login` and `/api/health`.
- Session cookie `cbf_admin_session`: httpOnly, secure (except on localhost), sameSite=lax, 7 days.
  The database stores only an HMAC of the token, keyed with `SESSION_SECRET`.
- Login is limited to 5 attempts per minute per IP and per email.
- Writes (POST etc.) must come from the admin site itself (Origin check).
- Every API route starts with `requirePermission(ctx, "<permission>")` (`apps/admin/src/lib/auth.ts`).
- The sysadmin can't be edited, disabled, demoted or deleted: database triggers
  (`0002_protect_sysadmin.sql`) block it for every code path.

| Route | Permission |
| --- | --- |
| `GET /api/orders?status=&phone=&page=` | `orders.view` (phone search also needs `orders.view_contact`) |
| `GET /api/orders/:orderNo` | `orders.view` |
| `POST /api/orders/:orderNo/status` `{status, courier?}` | `orders.update` (stock is reduced on `confirmed`) |
| `POST /api/orders/:orderNo/notes` `{text}` | `orders.update` |
| `POST /api/orders/:orderNo/verify-payment` `{decision, amountPaid?}` | `payments.verify` |

Without `orders.view_contact`, phone numbers are masked (`017*****678`) and email is hidden.

## Daily cleanup (cron)

The admin Worker runs `cleanupExpired` every day at 21:00 UTC (03:00 Dhaka), set in
`apps/admin/wrangler.jsonc` → `triggers.crons`. It deletes expired sessions, phone checks
older than 72 hours and activity logs older than a year (max 5,000 rows per table per run).

Run it by hand while `pnpm --filter @crossbow/admin preview` is running:

```bash
curl "http://localhost:4322/cdn-cgi/local/scheduled"
```

On Cloudflare: Workers → crossbow-fit-admin → Settings → Triggers shows the schedule; each run's
result (`{"job":"cleanup",...}`) is in the Worker's logs.

## Backups (weekly)

`pnpm backup` exports the **Cloudflare** D1 database to `./backups/` as one gzipped SQL file,
e.g. `crossbow-fit-remote-2026-12-07T220000Z.sql.gz`.

```bash
pnpm backup --keep 12              # weekly: keep the newest 12 (about 3 months)
pnpm backup --dir ~/CBF-backups    # another folder (or set BACKUP_DIR)
pnpm backup --local                # back up your local dev database instead
```

- Needs `wrangler login` once (`pnpm --filter @crossbow/admin exec wrangler login`).
- The file holds the schema first, then the data, so it restores into an empty database
  in one step. (A plain `wrangler d1 export` file does not: `orders` references
  `admins`, which comes later in it.)
- **Backups contain customer names, phones, addresses and admin password hashes.**
  `backups/` is git-ignored. Keep it on an encrypted disk, and copy it somewhere
  private (e.g. a private cloud folder) so a lost laptop doesn't mean lost data.
- An export briefly holds up the live database, so run it at a quiet time.
- Cloudflare also keeps its own restore points: D1 **Time Travel** can roll the database
  back to any minute of the last few days (`wrangler d1 time-travel`). Backups here are
  for anything older, or if the Cloudflare account itself is lost.

**Run it every week automatically (macOS/Linux cron).** Run `crontab -e` and add one
line (Mondays 04:00; use your own paths, see `which node` / `which pnpm`):

```
0 4 * * 1 cd "/path/to/crossbow-fit" && PATH="/path/to/node/bin:$PATH" pnpm backup --keep 12 >> backups/backup.log 2>&1
```

The computer must be awake at that time. Check `backups/backup.log` now and then.

**Restore** (into a new, empty database first; check it, then switch):

```bash
gunzip -k backups/crossbow-fit-remote-<date>.sql.gz
cd apps/admin
pnpm exec wrangler d1 create crossbow-fit-restore
pnpm exec wrangler d1 execute crossbow-fit-restore --remote --file ../../backups/crossbow-fit-remote-<date>.sql
```

When the restored copy looks right, put its `database_id` in both `wrangler.jsonc` files
and deploy both apps. To try a restore locally, use `--local --persist-to <empty folder>`
instead of `--remote`.

## Database health check

Both apps have `GET /api/health`. It runs `SELECT 1` on D1 and returns
`{ "ok": true, "db": "up" }` (200) or `{ "ok": false, "db": "down" }` (503).
The real error is only written to the Worker log.

**Locally with `astro dev`:** run `pnpm dev:store`, open http://localhost:4321/api/health.

**Locally with the real built Worker (`wrangler dev`):**

```bash
cd apps/store
pnpm run preview                 # builds, then serves the Worker on :4321
```

In a second terminal:

```bash
for i in 1 2 3 4 5; do curl -s localhost:4321/api/health; echo; done
```

Same for admin (`cd apps/admin`, port 4322).

**On Cloudflare:** do the one-time D1 setup under Deploy, deploy, then:

```bash
curl -s https://crossbow-fit-store.<your-subdomain>.workers.dev/api/health
cd apps/store && pnpm exec wrangler tail    # live logs if it says "down"
```

## Database changes

Schema lives in `packages/core/migrations/` (plain SQL, applied in order).
Add a new numbered file for every change; never edit one that has been applied.

```bash
pnpm db:migrate:local      # local dev database
pnpm db:migrate:remote     # Cloudflare (after deploy setup)
```

## Scripts

| Command | What |
| --- | --- |
| `pnpm seed:sysadmin [--remote]` | Creates the single sysadmin. Refuses if one exists. Reads `SYSADMIN_NAME`, `SYSADMIN_EMAIL`, `SYSADMIN_PASSWORD` or asks. |
| `pnpm seed:dev` | Dev sample data. Local only; refuses `--remote`. |

Indexes and constraints are part of the migrations (there is no separate create-indexes script).

## Checks

```bash
pnpm typecheck     # wrangler types + astro check in each app, tsc in core
pnpm test          # vitest unit tests in packages/core
pnpm build         # builds both apps
```

## Deploy (Cloudflare Workers)

Each app is its own Worker (`crossbow-fit-store`, `crossbow-fit-admin`). Both use the same D1 database.

One-time setup:

```bash
cd apps/admin
pnpm exec wrangler login
pnpm exec wrangler d1 create crossbow-fit
```

If wrangler asks to add the database to your config, answer **no**. Copy the `database_id`
it prints into **both** `apps/store/wrangler.jsonc` and `apps/admin/wrangler.jsonc` by hand
(replace the `00000000-…` placeholder; keep the binding name `DB`). Then:

```bash
cd ../.. && pnpm db:migrate:remote && cd apps/admin   # create tables in the real D1
pnpm --dir ../.. seed:sysadmin --remote               # the one real sysadmin
pnpm exec wrangler secret put SESSION_SECRET
pnpm run deploy                          # "pnpm deploy" is a different pnpm command, use "run"
cd ../store
pnpm run deploy
```

Custom domains are added later in the Cloudflare dashboard (Workers → Settings → Domains & Routes).
