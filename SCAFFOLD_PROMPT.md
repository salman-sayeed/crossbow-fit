Read CLAUDE.md first. It has the business rules, stack, schema and permission model. Follow it exactly.

Task: build the **scaffold only** for the Crossbow Fit monorepo. No page designs. Pages are plain placeholders (a heading and a short note is enough). We will design each page together later.

Work in this order and stop after each numbered step to show me what you did and let me run it:

1. **Monorepo setup**
   - pnpm workspaces: `apps/store`, `apps/admin`, `packages/core`
   - TypeScript everywhere, a shared base tsconfig
   - Astro + `@astrojs/cloudflare` adapter in both apps, Tailwind in both
   - `wrangler` config for each app with `nodejs_compat` enabled
   - Root scripts: `dev:store`, `dev:admin`, `build`, `typecheck`
   - `.gitignore`, `.env.example` for each app, short README with setup steps

2. **MongoDB connection test (do this before anything else in core)**
   - In `packages/core/src/db/client.ts`: one reused MongoClient per Worker instance
   - Add `GET /api/health` in both apps that pings the database and returns `{ ok: true, db: "up" }`
   - Tell me exactly how to test it locally with `wrangler dev` and on Cloudflare
   - If the driver does not work on Workers, stop and tell me. Don't work around it on your own.

3. **packages/core**
   - `constants.ts`: order statuses, payment methods, payment statuses, delivery zones, roles
   - `permissions.ts`: permission list, sysadmin-only list, mod presets, `can(user, perm)`, `canGrant(granter, perm)`
   - `schema/`: zod schemas for product, category, order input (checkout), admin, settings
   - `utils/phone.ts`: validate and normalise BD mobile numbers (`01[3-9]` + 8 digits; accept +880 / 880 prefixes)
   - `utils/money.ts`: subtotal, delivery charge, total, codAmount
   - `utils/orderNo.ts`: random readable order numbers like `CBF-7K2Q` (no confusing characters like 0/O, 1/I)
   - `db/`: one file per collection with only the functions we need now:
     - products: listActiveProducts, getProductBySlug, (admin) createProduct, updateProduct, archiveProduct
     - categories: listCategories, (admin) upsertCategory
     - orders: createOrder, getOrderForTracking(orderNo, phone), (admin) listOrders, getOrder, updateOrderStatus (with the atomic stock reduce on `confirmed`), addCallNote, verifyPayment
     - admins/sessions: findAdminByEmail, createSession, getSession, deleteSession, deleteSessionsForAdmin
     - settings: getSettings, (admin) updateSettings
     - activityLogs: logActivity
   - Keep store-safe functions and admin functions in separate exports so the store app can't import admin ones
   - Unit tests (vitest) for phone, money, orderNo and permissions only

4. **scripts/**
   - `create-indexes.ts`: all indexes and TTL indexes from CLAUDE.md
   - `seed-sysadmin.ts`: creates the single sysadmin from env/prompt values; refuses to run if one already exists
   - `seed-dev.ts`: 2 categories, 4 sample products with variants, default settings document (dev only)

5. **apps/store** (placeholder pages + working API)
   - Pages: `/`, `/men`, `/women`, `/unisex`, `/accessories`, `/product/[slug]`, `/cart`, `/checkout`, `/order/success`, `/track`
   - API: `GET /api/products`, `POST /api/orders` (validate with zod, recalculate prices on the server from the DB, never trust client prices), `POST /api/track`
   - Cart stored in localStorage (tiny Preact island, no styling beyond basic)
   - Basic rate limiting on `POST /api/orders` and `/api/track` (simple per-IP limit is fine for now)

6. **apps/admin** (placeholder pages + auth + permission guard)
   - Login page, logout, session cookie (httpOnly, secure, sameSite=lax), PBKDF2 password check
   - Middleware: every page and API route except `/login` requires a valid session
   - A `requirePermission(perm)` helper used by every admin API route
   - Placeholder pages: `/` (dashboard), `/orders`, `/orders/[orderNo]`, `/products`, `/products/new`, `/products/[id]`, `/categories`, `/team` (admins/mods), `/settings`, `/logs`
   - Working API for: list orders, get order, update status, add call note, verify payment
   - Server-side protection so nobody can edit/disable/demote/delete the sysadmin

Do NOT build yet: page designs, image upload/R2, courier phone check, courier booking, reports, card payments, emails/SMS, international routes.

When finished, give me:
- the final folder tree
- what I need to create in MongoDB Atlas (two DB users and what each may access)
- the exact commands to run everything locally
- anything you were unsure about
