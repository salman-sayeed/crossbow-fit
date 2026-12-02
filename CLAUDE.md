# Crossbow Fit — project guide for Claude Code

Small clothing brand store for Bangladesh (men, women, unisex, accessories).
Keep everything **simple and lightweight**. This is not a big e-commerce platform.
If something is not listed here, ask before adding it.

## Business rules
- No customer accounts. Customers place orders as guests and track them with **order number + phone number** (both must match).
- Every order is confirmed by phone by our team before it is processed.
- Payment methods: **COD**, **bKash**, **Nagad** (manual: customer sends money to our number and enters sender number + TrxID; an admin verifies it). Partial advance + rest COD is allowed. **Card is not in v1** (needs a gateway later).
- Currency is BDT. Store all money as **integers (whole taka)** with a `currency` field. Never hardcode ৳ in logic.
- Delivery charge depends on zone (inside Dhaka / outside Dhaka) and comes from the `settings` document.
- Stock is reduced only when an order becomes `confirmed`, using one atomic update that checks `stock >= qty`.
- `codAmount` is always calculated: `total − amountPaid`. Never typed in by hand.

## Stack (all free tier)
- Monorepo with **pnpm workspaces**
- **Astro** for both apps, `@astrojs/cloudflare` adapter, deployed to **Cloudflare** (two projects)
- Small interactive parts as **Preact islands** only where needed (cart, admin forms)
- **Tailwind CSS**
- **Cloudflare D1** (SQLite) free tier, one database `crossbow-fit` shared by both apps through the `DB` binding. Raw D1 API (`prepare().bind()`), no ORM. Schema changes are D1 migrations in `packages/core/migrations/`.
  (We tried MongoDB Atlas first: the driver can't reuse a connection across requests on Workers, so it was dropped.)
- **zod** for validation
- Images: **Cloudflare R2** (later; not in the scaffold)
- Password hashing: Web Crypto PBKDF2 (no native modules — they don't run on Workers)

## Structure
```
crossbow-fit/
├── apps/
│   ├── store/            # crossbowfit.com — public storefront
│   └── admin/            # admin.crossbowfit.com — dashboard
├── packages/
│   └── core/             # shared by both apps
│       ├── src/db/        # connection + ALL database functions live here
│       ├── src/schema/    # zod schemas
│       ├── src/permissions.ts
│       ├── src/constants.ts
│       └── src/utils/     # phone, money, orderNo
├── scripts/              # seed-sysadmin, seed-dev
├── CLAUDE.md
└── pnpm-workspace.yaml
```

## Rules for code
- **All database access goes through `packages/core/src/db/`.** Routes and pages call functions like `getOrderForTracking(db, orderNo, phone)`. They never write SQL themselves. (We may move to another database later; this keeps that change in one folder.)
- Pass `env.DB` into the db functions. There is no connection to open or close.
- Use bound parameters (`?`) for every value in SQL. Never build SQL by string concatenation.
- The store app must never import admin-only db functions.
- Validate every input on the server with zod, even if the frontend validated it.
- Keep JavaScript on store pages minimal. Store pages should work on slow mobile data.
- Mobile first.
- No new dependencies without a clear reason. Prefer small libraries.
- Do not invent page designs. Pages are placeholders until we design them together.

## Data model
These started as MongoDB collections. In D1 each one is a table; nested lists (variants, items, statusHistory, callNotes, images) become child tables or JSON columns, decided in step 3. "TTL" means a scheduled Worker (cron trigger) deletes expired rows. "index" means a SQL index in a migration.

- `products` — slug (unique), name, description, audience (`men|women|unisex`), categoryId, price, compareAtPrice, currency, images[{key, alt}], variants[{sku, size, color, stock}], status (`draft|active|archived`), featured, timestamps. Archive, never hard-delete (except sysadmin).
- `categories` — name, slug, sortOrder, active. Accessories is a category.
- `orders` — orderNo (unique, random like `CBF-7K2Q`), customer{name, phone, altPhone, email?}, address{zone, district, area, full, note}, items[] (snapshot: productId, sku, name, size, color, image, unitPrice, qty), subtotal, deliveryCharge, discount, total, payment{method, status, senderNumber, trxId, amountPaid, verifiedBy, verifiedAt, codAmount, codCollected, codCollectedAt, codCollectedBy, courierCharge}, status, statusHistory[{status, at, by}], courier{name, trackingId}, callNotes[{text, at, by}], flags[], timestamps.
  - order status: `placed | confirmed | packed | shipped | delivered | cancelled | unreachable | returned`
  - payment.method: `cod | bkash | nagad` (`card` reserved for later)
  - payment.status: `unpaid | pending_verification | verified | rejected | refunded`
  - indexes: orderNo unique, payment.trxId unique (sparse), customer.phone, {status, createdAt}
- `admins` — name, email (unique), passwordHash, role (`sysadmin|admin|mod`), permissions[] (mods only), active, lastLoginAt, createdAt.
- `sessions` — _id (random token), adminId, expiresAt (TTL index).
- `activityLogs` — adminId, action, target, before, after, at (TTL ~1 year).
- `settings` — single document: deliveryCharge{insideDhaka, outsideDhaka}, payment numbers (bKash/Nagad), storeOpen, announcement, contact links, blockedPhones[].
- `phoneChecks` — phone, results per courier, combined, checkedAt (TTL 72h). Courier check is built later.

## Roles and permissions
- **sysadmin**: exactly one, created only by `scripts/seed-sysadmin`. Can do everything. Cannot be edited, disabled, demoted or deleted by anyone through any endpoint.
- **admin**: everything except sysadmin-only actions.
- **mod**: only the permissions in their `permissions` array.
- Sysadmin-only: `admins.manage`, `data.delete`, `data.export`.
- Permissions: `orders.view`, `orders.view_contact`, `orders.update`, `orders.edit`, `payments.verify`, `payments.cod_collect`, `products.edit`, `stock.edit`, `customers.block`, `customers.check`, `mods.manage`, `settings.edit`, `reports.view`, `logs.view`, plus the sysadmin-only ones.
- Admins can only grant mods permissions they have themselves.
- Mod presets: **Order handler** (orders.view, orders.view_contact, orders.update, payments.verify, customers.block, customers.check), **Catalog manager** (products.edit, stock.edit).
- Every admin write goes into `activityLogs`.
- Enforcement is on the server. Hiding buttons is only for convenience.

## Environment variables
- Both apps: D1 binding `DB` (in `wrangler.jsonc`, not a secret). D1 has no DB users, so the store/admin split is enforced in code: the store app only imports store-safe db functions.
- Admin: `SESSION_SECRET`
- Never commit `.env`. Keep `.env.example` up to date.
