# Crossbow Fit — project guide for Claude Code

Small clothing brand store for Bangladesh (men, women, unisex, accessories).
Keep everything **simple and lightweight**. This is not a big e-commerce platform.
If something is not listed here, ask before adding it.

## Business rules
- No customer accounts. Customers place orders as guests and track them with **order number + phone number** (both must match).
- Every order is confirmed by phone by our team before it is processed.
- Payment methods: **COD**, **bKash**, **Nagad** (manual: customer sends money to our number and enters sender number + TrxID; an admin verifies it). Partial advance + rest COD is allowed. **Card is not in v1** (needs a gateway later).
- Currency is BDT. Store all money as **integers (whole taka)** with a `currency` column. Never hardcode ৳ in logic (use `formatMoney`).
- Delivery charge depends on the zone and comes from `settings.deliveryZones` (`inside_dhaka`, `dhaka_suburb`, `outside_dhaka`). The **server picks the zone** from the district (`deliveryZoneFor` in `core/src/data/districts.ts`): Dhaka → customer picks city (`inside_dhaka`) or outside the city (`dhaka_suburb`); Gazipur/Narayanganj → `dhaka_suburb`; every other district → `outside_dhaka`.
- Coupons (`coupons` table): discount on the **subtotal only**, never delivery. `used_count` +1 in the same batch as the order insert (a CHECK enforces `usage_limit`), −1 when the order is `cancelled`.
- Checkout collects no money and no TrxID: every order starts `placed`, payment `unpaid` (COD) or `pending_verification` with `amountPaid` 0 (bKash/Nagad); the team calls with instructions.
- Order create is idempotent: the checkout page sends a random `idempotencyKey` (unique column); the same key + phone returns the same order.
- Prices, delivery charge and totals are always calculated on the server from the database. Never trust client prices.
- Stock is checked when an order is placed but only **reduced when it becomes `confirmed`**, in one atomic batch. `CHECK (stock >= 0)` makes the whole batch fail if any line would go negative.
- Stock is **put back** when an order that holds it (`confirmed`, `packed`, `shipped`) becomes `cancelled` or `returned`, in the same atomic batch, logged in `activity_logs`. `delivered → returned` does not restock automatically. The rule is `stockChangeFor()` in constants.ts.
- `codAmount` is always `total − amountPaid`. It is a generated column (`payment_cod_amount`) and can't be written by hand.
- bKash/Nagad: `amountPaid` starts at 0 with payment status `pending_verification`. On verify an admin sets the amount received; on reject it goes back to 0.

## Stack (all free tier)
- Monorepo with **pnpm workspaces**
- **Astro** for both apps, `@astrojs/cloudflare` adapter, deployed to **Cloudflare Workers** (two Workers: `crossbow-fit-store`, `crossbow-fit-admin`)
- **No UI framework**: small vanilla `<script>`s where needed (side cart, checkout, product page). Preact was removed; ask before adding a framework back.
- **Tailwind CSS**
- **Cloudflare D1** (SQLite): one database `crossbow-fit`, shared by both apps through the `DB` binding. Raw D1 API (`prepare().bind()`, `batch()`), no ORM.
- **Cloudflare rate limiting binding** for per-IP limits (no in-memory counters: they aren't shared between Worker instances)
- **zod** for validation
- Images: **Cloudflare R2**, bucket `crossbow-fit-media`, binding `MEDIA` in both apps
- Password hashing: Web Crypto PBKDF2-SHA256, 100,000 iterations (the Workers maximum). No native modules — they don't run on Workers.

## Structure
```
crossbow-fit/
├── apps/
│   ├── store/                # crossbowfit.studio — public storefront
│   │   └── src/{pages, pages/api, components/islands, lib, layouts}
│   └── admin/                # sysadmin.crossbowfit.studio — dashboard
│       └── src/{pages, pages/api, lib, layouts, middleware.ts, worker.ts (entry + daily cron)}
├── packages/
│   └── core/                 # shared by both apps
│       ├── migrations/        # D1 SQL migrations (schema, indexes, constraints, triggers)
│       ├── src/db/            # ALL database functions; store.ts and admin.ts are the entry points
│       ├── src/schema/        # zod schemas
│       ├── src/utils/         # phone, money, orderNo, password
│       ├── src/permissions.ts
│       ├── src/constants.ts
│       └── src/http.ts        # JSON/rate-limit helpers for API routes
├── scripts/                  # seed-sysadmin, seed-dev, backup-d1 (run with plain `node`)
├── CLAUDE.md
└── pnpm-workspace.yaml
```

## Rules for code
- **All database access goes through `packages/core/src/db/`.** Routes and pages call functions like `getOrderForTracking(db, orderNo, phone)`. They never write SQL themselves. (We may move to another database later; this keeps that change in one folder.)
- Pass `env.DB` into the db functions. There is no connection to open or close.
- Use bound parameters (`?`) for every value in SQL. Never build SQL by string concatenation. (Only `scripts/` inline values, through `lit()`.)
- The store app imports only `@crossbow/core/db/store`. Importing `@crossbow/core/db/admin` from the store fails the build.
- Writes that belong together (the change + its history row + its activity log) go in **one `db.batch()`**, which is a transaction.
- Validate every input on the server with zod, even if the frontend validated it.
- Keep JavaScript on store pages minimal. Store pages should work on slow mobile data. Never import zod or db code into a browser script (`components/islands/cart.ts`, `components/cart/`, `components/checkout/` run in the browser).
- Mobile first.
- No new dependencies without a clear reason. Prefer small libraries.
- Do not invent page designs. Pages are placeholders until we design them together.
- Core files import each other with `.ts` extensions so scripts can run them in Node directly.

### D1 free plan limits — read this before writing a query
The free plan **fails hard** (queries error, nothing is throttled) past **5,000,000 rows read** or **100,000 rows written per day**. "Rows read" counts every row SQLite scans, not rows returned.
- Every query that filters, joins or sorts on a column must use an **index**. Add one in a migration when you add the query. A query without one scans the whole table on every call.
- **Never query inside a loop.** Load related rows with one `IN (...)` query, and send several writes as one `db.batch()`.
- Avoid `COUNT(*)` on big tables and large `OFFSET` pagination (both scan the skipped rows). Prefer keyset pagination (`WHERE created_at < ? ORDER BY created_at DESC LIMIT ?`).
- Indexes also cost writes (each indexed column updated = one extra row written). Don't add indexes nobody queries.
- `OR` across two columns needs an index on **each** column, or it scans the table. Check new queries with `EXPLAIN QUERY PLAN` (look for `SCAN` without `USING INDEX`).

## Design
Tokens live in `apps/store/src/styles/global.css` (`@theme`) as CSS variables and Tailwind utilities. Use the token names, never raw hex values in markup.
- **Colors**: `bg` #FFFFFF (page), `ink` #1A1A1A (text), `muted` #6B6B6B (secondary text), `line` #E8E8E8 (borders/dividers), `accent` #D0002F (logo red). Footer: `footer-bg` #141414, `footer-text` #EDEDED, `footer-muted` #9A9A9A.
  - Accent sparingly: cart badge, sale prices, active link, focus rings. Nothing else.
  - Primary buttons: `bg-ink text-bg` (ink background, white text).
- **Fonts** (self-hosted with `@fontsource`, latin subset, woff2, `font-display: swap`):
  - `font-heading` = Montserrat 600/700 for headings, nav, labels and the wordmark: uppercase, letter-spacing ~0.14em (the `caps` utility).
  - `font-body` = Inter 400/500 for body text (default on `<body>`).
  - Preloaded in `Layout.astro`: Inter 400 and Montserrat 700. Don't add other weights without a reason.
- Thin 1px borders in `line`, **no shadows**, corners max 2px (`rounded-sm`). Exceptions, all named tokens: footer payment tiles (`rounded-tile`, 4px); **cards** — the `card` utility (surface `bg-surface` #F6F6F4, `rounded-card` 12px, `shadow-card`, lifts with `shadow-card-hover` on mouse hover) for ProductCard and the landing category cards, with `rounded-button` (8px) for the image and buttons inside them; image badges are pills (`badge` utility). The theme removes every other shadow utility and larger radius so they can't creep in.
- Respect `prefers-reduced-motion` everywhere (global rule in `global.css` turns animations/transitions off; the announcement marquee shows its first message static).
- **Logo**: header shows the small badge (`badge-square-48/96.webp`, square canvas, shown in a square box with `object-fit: contain`) next to the text wordmark "CROSSBOW FIT". Footer uses `badge-light` (black recoloured to `footer-text`, red kept). Badge sizes, `badge-light`, Open Graph image, crossbow icon and favicons are generated from `assets/brand/badge.png` (source files, not deployed) by `node scripts/brand-assets.ts` (sharp, Node only). Re-run it if the PNG changes. The admin app has its own copies in `apps/admin/public/brand/` (`badge-square-96.webp/.png`, `badge-light-120/240.webp`, used by the top bar and login): copy them over again after re-running. The same script writes the admin icons into `apps/admin/public/` (`favicon.svg`/`favicon-32.png` = white "CF" on #141414 with a red dot, since the crossbow is unreadable at 32px; `apple-touch-icon.png`, `icon-192/512.png` = white crossbow) used by `components/AdminHead.astro` with `manifest.webmanifest` ("CF Admin"). Admin titles are `{Page} · CF Admin`. If an output changes shape or meaning, give it a **new file name**: `public/brand/` files are not hashed, so browsers and Cloudflare may keep serving the old file under the old name.
- **Store layout** (`apps/store/src/layouts/Layout.astro` + `components/layout/`): announcement bar (scrolls away), sticky header, `<main>`, dark footer. Every page uses `Layout` (props: title, description, image, noindex). Header, main and footer share one width: the `site-container` utility (max 1536px), with side padding `md:px-6 xl:px-10` on each. Settings are read once per request (`lib/settings.ts → requestSettings`) and passed down; nothing in the header/footer is hardcoded. Desktop nav shows from `lg` (1024px); below that the menu drawer. Header row is 64px on phones, 80px from `md`; the square badge is 44–46px on phones, 60px at `md`, 58px at `lg`, 68px from `xl` (with the wordmark and nav text stepping up at `xl`; the bigger sizes wouldn't fit beside the nav at `lg`). Sticky things below the header (product buy box `md:top-24`) and anchor targets (`scroll-mt-28`) assume that height. Header icons (search, tracking, cart, and tracking in the menu) use `header-icon`: accent on hover/focus-visible. Layout JS is vanilla `<script>`s, keep it under ~5 KB gzipped (now ~1.5 KB).
- **Home page** (`/`, `components/home/`): one `getHomePage` batch (slides, category row, newest, best sellers, settings). `Hero` = scroll-snap carousel 70% + side image 30% from `md` (height `clamp(320px,38vw,560px)`), phones carousel only at 4:5 with each slide's mobile image (`<picture>`). Autoplay every `settings.heroInterval` s, holds 4 s after arrow/dot/swipe/keys, none with reduced motion. `CategoryRow` ("Shop by category", `categories.show_on_home` / `home_sort_order`, links to `/shop/<slug>`; arrows from `lg` only with >5). `HomeProducts` (New arrivals / Best selling): up to 10, CSS shows whole rows (6 phone, 9 md, 8 lg, 10 xl). Best selling = sold_count (in stock), then hot, then newest. Titles centred. Admin: Homepage page `/hero` (`settings.edit`); slides and the side image are collapsed rows (`lib/collapsible.ts`: one open at a time, Expand all, red dot = unsaved, sticky save bar; reorder and the Active toggle work collapsed, Active saves at once), tabs Hero slides (interval at the top) / Side image / Sections (`settings.homeSections {newArrivals, bestSelling}` show/hide, hidden = empty list from `getHomePage`; "Shop by category" row via `setHomeCategories`, moved here from Categories).
- **`/shop`** = every section's listing (`SHOP_SECTION` in `lib/listing.ts`), `/shop/<category>` one category across sections; `/shop/all` 301s to `/shop`.
- **Floating contact button** (`components/layout/ContactFab.astro`, in `Layout`): Messenger / WhatsApp / Phone from `settings.contact` (empty ones hidden). Hover opens (mouse), click/tap toggles, Esc/outside closes. Above the product page BUY NOW bar; steps aside from anything marked `data-fab-avoid` (checkout's Place order). Colour tokens `whatsapp`, `messenger` and the `shadow-fab` exception are for it only.
- **Section landing pages** (`/men`, `/women`, `/unisex`, `/accessories`): `components/SectionLanding.astro`, big category cards from `getSectionCards` (admin: Categories page → `section_categories`). A card with no products for that section is hidden. Empty → "No categories yet" + link to the full listing. Old `/men?sort=…` links 301 to `/men/all?…`.
- **Listing pages** (`/[section]/all` = everything in the section, `/[section]/[category]`): `lib/listing.ts` → `components/CategoryPage.astro`. `all` is a reserved category slug. Filters, sort, page and the category (sidebar "Category" links under Availability; in the drawer on mobile) live in the URL and the page is server-rendered from it (works without JS; JS only enhances). Filtered/re-sorted views are `noindex`. Grid: 2 / 3 (md) / 4 (xl) per row.
- **ProductCard**: one main link (the title, stretched over the card); "Buy now" left, "Add to bag" right (QuickBuy). Below 12rem of content width the add button is a bag icon with the same accessible name.
- **Product page** (`/product/[slug]`, `components/product/`): Gallery (scroll-snap slider + thumbnails, fullscreen `<dialog>` viewer), BuyBox (sizes, qty, buy/add, mobile bottom bar), RelatedProducts. Vanilla scripts, no island. Badge logic is shared with ProductCard (`lib/badges.ts`). Product images come in 400/800/1200w (`lib/images.ts`).
- **Side cart** (`components/cart/`): `SideCart.astro` (modal `<dialog>` from the right, in `Layout`) and the `/cart` page both render `CartPanel.astro`, drawn by `cart-panel.ts` (vanilla, loaded on first open). Opens on the bag icon, `openCart()` (every "Add to bag") and `/#bag`. Each open calls `/api/cart/validate` once and writes the server's prices/quantities back to the cart; a sold-out line blocks CHECKOUT until removed.
- **Checkout** (`/checkout`, `components/checkout/checkout.ts`): `Layout checkout` = minimal header (logo + back to bag), no announcement bar or side cart. Empty bag → `/#bag`. The bag is re-checked with `/api/cart/validate`; the delivery charge uses `deliveryZoneFor` + `settings.deliveryZones`; coupons via `/api/coupon`. All of that is display only — `/api/orders` recalculates. One `idempotencyKey` (UUID) per page load (new one after back/forward cache). Turnstile (explicit render, `interaction-only`) loads on the first focus/tap in the form. Form values are saved in localStorage `cbf_checkout_v1` and cleared when the order is placed; success goes to `/order/placed?no=`.
- **Order placed** (`/order/placed?no=`): shows only first name, masked phone (`017•••••234`) and payment method, for orders under 24h (`getPlacedOrder`); lookups share `TRACK_LIMITER`. The script empties the bag (first view of that order only) and keeps the last 5 `{orderNo, phoneLast3}` in localStorage `cbf_recent_orders_v1` (`components/order/recent-orders.ts`) for the "Recent orders" chips on `/track`. `/track?no=` pre-fills the order number.
- **Track order** (`/track`, `components/track/`): `TrackForm` + `TrackResult`, server-rendered from a form POST to `/track` (works without JS, response `no-store`). `track.ts` (vanilla, ~2 KB gz) sends the same POST with fetch and swaps in the result HTML (no second template in JS), keeps the phone in memory only for the cancel request (`/api/track/cancel-request`, `<dialog>`), copy buttons, details open from `md`, recent-order chips. Turnstile in the browser: `components/turnstile-client.ts` (shared with checkout).
- **Policies** (`/policies`): shipping & delivery, returns & exchange, terms & conditions as sections `#shipping`, `#returns`, `#terms`. The old `/shipping-delivery`, `/returns-exchange`, `/terms` 301 there (`redirects` in the store's `astro.config.mjs`). Link to the anchor, not the old paths. Privacy policy stays its own page.
- **Domains**: store `https://crossbowfit.studio` (astro `site`; canonical/OG/JSON-LD/sitemap URLs use `Astro.site`, never the request host), admin `https://sysadmin.crossbowfit.studio`. Both are Workers custom domains (`routes` in each `wrangler.jsonc`). Admin `STORE_URL` var = the store address.
- **SEO files**: `public/robots.txt` (blocks api/cart/checkout/order/track, points to the sitemap); `/sitemap.xml` (`pages/sitemap.xml.ts` → `getSitemapEntries`, one batch, ≤ 5,000 products, cached 1 h).
- **Breadcrumbs** (`components/Breadcrumbs.astro`, with BreadcrumbList JSON-LD) go on every page except the home page.
- **Admin layout** (`apps/admin/src/layouts/Base.astro`): sized in rem on a 14px root that grows to 15px from 1280px and 16px from 1536px (so the whole admin scales up on desktop; use `text-2xs` instead of `text-[11px]`), white 3.5rem top bar, dark 15rem sidebar, content max 100rem (hidden behind a menu button below `lg`; items without permission hidden, Part 2 items "soon"; Orders badge = `countOrdersNeedingAction`), `#F7F7F7` content, 8px corners. Shared classes in admin `global.css` (`panel`, `btn`, `input`, `pill`, `tbl`). Browser helpers in `lib/ui-client.ts` (`api`, `toast`, `confirmDialog`, `reloadWith`, `guardUnsaved`). Pages use `await requirePagePermission(Astro, …)` → `/403` page. Login (`/login`): split screen from `lg` (dark brand panel + form card), plain form, only JS is the show/hide password toggle.
- **Admin settings** (`/settings`): tabs from `SETTINGS_TABS` (schema/settings.ts) — General (store open, announcements), Contact & social (`settings.edit`), Delivery (`settings.delivery`) and Payments (`settings.payments`), the last two sysadmin only and hidden for others. Each tab saves its own fields via `POST /api/settings/<tab>` → `updateSettings(…, "settings.<tab>")` (logs only the changed fields). "Last changed by X" = `getLastChanges` (index `activity_logs_action`). The Homepage page logs `settings.homepage`.
- **Admin team** (`/team`, `packages/core/src/db/team.ts`): sysadmin sees/manages admins + mods, admins see/manage mods only (`listTeam`, `canManageAdmin`, `canGrant` all checked in core). New member / reset password = server-made temporary password shown once, `admins.must_change_password = 1`; the middleware sends them to `/account` (only `/account`, `/api/account/password`, `/logout` work) until they choose their own. Disable deletes their sessions in the same batch. The sysadmin has no edit page or controls. **My account** (`/account`, every admin): own name, own password (current one required, shares `LOGIN_LIMITER`, ends other sessions). The sysadmin may change only their own name and password there (trigger in `0017`).
- **Admin customers** (`/customers`, `db/customers.ts`): Phone lookup (`customers.check`) = `getCustomerHistory` (orders on the main or alt phone: total, delivered, cancelled, returned, unreachable, spent = delivered totals, `risky` = blocked or returned+cancelled > 50%) + the orders (needs `orders.view`, phones masked as usual) + a courier check placeholder. Blocked numbers tab (`customers.block`): list, block with reason, unblock. The order detail page shows the same history box (`CustomerHistory.astro`, `customers.check`).
- **Admin reports** (`/reports`, `reports.view`, `db/reports.ts`): range today / 7 days / 30 days / this month / custom (Dhaka days, ≤ 1 year, `resolveReportRange`), all from `getReport` = one batch of aggregate SQL on `orders_created`. Cards: orders, delivered, revenue (delivered totals), average order (revenue ÷ delivered), cancellation rate (÷ orders), return rate (÷ delivered + returned). Inline SVG bars of orders per day (no chart library). Top 10 products, sales by section (accessories = categories on its landing page, else the audience) and by payment method; products/sections count `SOLD_STATUSES` (confirmed → delivered) at item prices before discount.
- **Activity log** (`/logs`, `logs.view`, `listActivity` in `db/activityLogs.ts`): newest first, keyset pages of 50 (`?before=<at>~<id>`), filters person (admin or customer/system), action prefix (`order.` or `order.status`, an index range) and Dhaka days; indexes `activity_logs_admin`, `activity_logs_action`, `activity_logs_at`. Target links via `lib/logs.ts → targetHref`; before/after diff per top-level key on expand.
- **CSV export** (`/export`, sysadmin `data.export`, `db/exports.ts`): POST forms to `/export/orders.csv` (Dhaka-day range ≤ 1 year, full customer data, items as `SKU ×qty`) and `/export/products.csv` (one row per variant). Streamed in keyset chunks of 500 (`lib/csv-stream.ts`, UTF-8 BOM, formula-safe `csvLine`), logged as `data.export` before streaming.
- **Admin orders**: list `/orders` (status tabs incl. Problem, search order no / phone / name prefix, filters in the URL, keyset pages of 25); detail `/orders/:no` (items editable with `orders.edit` only while `placed`/`unreachable` → `editOrderItems`, courier required before `shipped`, verify with amount + TrxID + sender, `markCodCollected`); `/orders/:no/invoice` printable A5.
- **Admin catalog** (`packages/core/src/db/catalog.ts`): `/products` (search name word or exact SKU, filters, keyset pages of 25, Hot toggle), product form `components/ProductForm.astro` in tabs Basics / Images / Variants & stock / Details / SEO with a sticky save bar. `updateProduct` never changes stock of existing variants (only new SKUs get their stock); stock goes through `updateStock` (`POST /api/products/:id/stock`, `stock.edit`) with the value the admin saw, so a confirm in between is never overwritten. A stock.edit-only user sees just the Variants tab. Removed variants are deleted, or set to 0 if an order uses them (index `order_items_variant`). "Duplicate" (`duplicateProduct`) makes a draft in the same colour group with new SKUs, 0 stock, no images. `/categories` = list (name/slug/active, reorder → `reorderCategories`), home row, landing cards with image uploads (collapsible rows). **Delete** (sysadmin, `data.delete`; admins deactivate): dialog shows products / landing cards / home row (`getCategoryDeleteImpact`), needs a target category when it has products and the typed name; `deleteCategory` moves products + removes cards + deletes + writes `category_redirects` + log `category.delete` in one batch, then the route removes `categories/<id>/` from R2. The store 301s a deleted slug (`isDeletedCategorySlug`, only on a miss) to the section page (`/shop` for `/shop/<slug>`). `/size-charts` = list + form (table editor, image, attach/detach products).
- **Images (R2)**: rules in `packages/core/src/media.ts`. The browser (`ImageUploader.astro` + `lib/image-uploader.ts`) centre-crops (4:5 products/phone hero, 9:5 desktop hero, free for size charts) and encodes WebP at 400/800/1200; `POST /api/media` (multipart, the one non-JSON API; checks WebP bytes, ≤2 MB each) stores `<scope>/<owner>/<uuid>-<w>.webp` and returns the base key `<scope>/<owner>/<uuid>.webp`, which is what the database stores. Products/categories/size charts need a saved id first (owner); hero uses `home`. Store serves `/media/<key>` (immutable cache); `productImageUrl(key, w)` adds the width (no width = 1200; `dev/` keys stay static under `/images/`). Remove in the uploader only detaches; `DELETE /api/media` (sysadmin, `data.delete`) removes the files. Uploads/deletes are logged (`media.*`).
- Payment logos for the footer go in `apps/store/public/payments/` (`bkash`, `nagad`, `bank`, `visa`, `mastercard` as .svg or .png). The build lists them with their size (`astro.config.mjs`); a missing one shows a text badge.

## Database
- Schema lives in `packages/core/migrations/` as numbered `.sql` files. Never edit a migration that has been applied; add a new file.
- Apply: `pnpm db:migrate:local` / `pnpm db:migrate:remote`.
- Indexes, unique rules, `CHECK` constraints and triggers are all in migrations. There is no separate index script.
- Expiring rows ("TTL") are deleted by a daily Workers Cron Trigger on the admin Worker (`apps/admin/src/worker.ts` → `cleanupExpired`), 21:00 UTC = 03:00 Dhaka: expired sessions, phone checks older than 72h, activity logs older than 1 year. At most 5,000 rows per table per run (the rest goes the next day), to protect the daily write limit.
- Local dev: both apps share one local D1 in `.wrangler/state/` at the repo root.
- Timestamps are ISO-8601 UTC text. IDs are `INTEGER PRIMARY KEY`.
- Backups: `pnpm backup` (weekly, see README). Backup files contain customer data: never commit them (`backups/` is git-ignored).

## Data model (D1 tables)
- `categories` — name, slug (unique), sort_order, active, show_on_home, home_sort_order (home page row; partial index `categories_home`; `setHomeCategories`, logged `category.home`). Accessories is a category.
- `products` — slug (unique), name, description, audience (`men|women|unisex`), category_id, price, compare_at_price, currency, images (JSON `[{key, alt}]`), status (`draft|active|archived`), featured, timestamps. Archive, never hard-delete (except sysadmin).
  - Colours are **separate products**: products sharing `group_key` (nullable, partial index) are colour siblings, shown as swatches from `color_name` + `color_hex` (#RRGGBB). Also `fabric_care` (text).
  - Product page: `getProductPage(db, slug)` (product + variants + size chart + siblings, 4 statements in one batch) and `getRelatedProducts(db, {productId, categoryId, audience, limit})` (same category, then same audience; in stock first; no self/siblings).
  - SEO: `meta_title` (≤70), `meta_description` (≤170), NULL = defaults from the name/description.
  - Also: size_chart_id (nullable, `ON DELETE SET NULL`), is_hot (admin flag), sold_count (+= qty on `confirmed`, −= qty when that stock is put back, same batch as the stock change), in_stock (1 if any variant has stock; kept by triggers on `product_variants`, never written by code). "New" = created in the last `NEW_PRODUCT_DAYS` (30), computed, not stored.
  - Listings (`listProducts`): `/men` and `/women` include unisex. Two statements in one `db.batch()` (items with variants as a correlated subquery, then total + price range). Sold-out products sort last. Indexes: `(status, audience, category_id, price)`, `(status, in_stock, created_at)`, `(status, in_stock, sold_count)`.
- `hero_slides` — desktop_image_key, mobile_image_key, link (path or https), alt, sort_order, active, starts_at/ends_at (nullable), created_at. At most 5 active (code + triggers). Admin: `/hero` (`settings.edit`), logged `hero.*`. Settings: `heroInterval` (3–10 s), `heroSide {imageKey, link, alt}`.
- `category_redirects` — slug (PK, WITHOUT ROWID), deleted_at: slugs of deleted categories, for the store's 301s. Index `products_category (category_id)` counts/moves a category's products.
- `section_categories` — section (`men|women|unisex|accessories`), category_id, sort_order, image_key (NULL = newest product photo of that category), timestamps; PK (section, category_id), WITHOUT ROWID. The landing page cards. Admin replaces a section's whole list (`setSectionCards`, `POST /api/sections/:section/cards`, `products.edit`, logged `section.cards`). Accessories isn't an audience: its listing (`listProducts({ onlySection })`) is just the categories on its landing page.
- `size_charts` — name, image_key, note, rows_json (`{columns, rows}`), timestamps. One chart, many products. Store reads with `getSizeChart`; admin create/update/delete/attach (attach takes many product ids).
- `product_variants` — product_id, sku (unique), size, color, stock (`CHECK stock >= 0`). A variant that appears in an order can't be deleted (set stock to 0).
- `orders` — order_no (unique, random like `CBF-7K2Q`), idempotency_key (unique, nullable), customer_* (name, phone, alt_phone (staff only), email), address_* (zone, district, area (old orders only), full, postal_code, note), subtotal, delivery_charge, discount, coupon_code, total, currency, payment_* (method, status, sender_number, trx_id (unique, NULLs allowed), amount_paid, verified_by, verified_at, cod_amount (generated), cod_collected, cod_collected_at, cod_collected_by, courier_charge), status, courier_name, courier_tracking_id, flags (JSON), timestamps.
  - order status: `placed | confirmed | packed | shipped | delivered | cancelled | unreachable | returned`. Allowed moves are in `ORDER_STATUS_TRANSITIONS` (constants.ts).
  - payment method: `cod | bkash | nagad` (`card` reserved for later)
  - payment status: `unpaid | pending_verification | verified | rejected | refunded`
  - indexes: order_no, payment_trx_id, customer_phone, (status, created_at), created_at
  - `cancel_request` (JSON or NULL): `{requestedAt, reason?, note?, state: pending|resolved, resolvedBy?, resolvedAt?}`. Set by the customer on `/track` (`requestCancellation`, only while `placed`/`confirmed`, one pending at a time, log with `admin_id` NULL + `actor: "customer"`). Never changes the status: staff cancel the normal way. Admin: `listOrders({ cancelRequested })` / `?cancel=1` (badge flag `cancelRequested` on each summary), `resolveCancelRequest` via `POST /api/orders/:no/resolve-cancel` (`orders.update`; sets resolved/by/at + log `order.cancel_request_resolve`). Partial index `orders_cancel_pending` — query with the exact `json_extract(cancel_request, '$.state') = 'pending'`.
  - Tracking (`getOrderForTracking`) selects an explicit column list and returns only `TrackedOrder` (first name, masked phone, district, address cut to 25 chars, courier only from `shipped`). A test pins the exact keys: update it on purpose, never to make a leak pass.
- `coupons` — code (unique, uppercase), type (`percent|fixed`), value, min_subtotal, max_discount (percent only), starts_at/ends_at (nullable), usage_limit (nullable), used_count, active, created_at. Store: `validateCoupon`, `validateCouponForCart`; admin: `listCoupons({status})`, `couponStatus` (active/scheduled/expired (incl. used up)/disabled), `createCoupon`/`updateCoupon`/`deactivateCoupon`. Admin UI `/coupons` (`coupons.manage`): list + status filter, form (`CouponForm.astro`, dates in Dhaka time, code fixed after create), orders that used it (`listOrders({ couponCode })`, partial index `orders_coupon_created`). Inactive = "not found" to customers.
- `order_items` — snapshot per line: order_id, product_id, variant_id, sku, name, size, color, image, unit_price, qty.
- `order_status_history` — order_id, status, at, by (admin id or NULL).
- `order_call_notes` — order_id, text, at, by.
- `admins` — name, email (unique, case-insensitive), password_hash, role (`sysadmin|admin|mod`), permissions (JSON, mods only), active, must_change_password, last_login_at, created_at.
- `sessions` — id (HMAC-SHA256 of the cookie token with `SESSION_SECRET`), admin_id, expires_at, created_at. Expired rows deleted by the cleanup job.
- `activity_logs` — admin_id, action, target, before (JSON), after (JSON), at. Rows older than ~1 year deleted by the cleanup job.
- `settings` — one row (`id = 1`), `data` is a JSON document validated by zod: currency, deliveryZones[{id, label, charge}] (each zone once), paymentNumbers{bkash, nagad}, storeOpen, announcements[], contact{phone, whatsapp, email, address, mapUrl, messenger}, socials{facebook, instagram, tiktok}, paymentMethods{cod, bkash, nagad, bank, card} (footer badges; checkout offers a method when it's on here and, for bKash/Nagad, has a number: `checkoutPaymentMethods`), deliveryNote (product page), heroInterval, heroSide, homeSections. No row = defaults with the store closed. (Blocked phones are the `blocked_phones` table, not settings.)
- `blocked_phones` — phone (unique, normalised), reason, blocked_by, blocked_at. `createOrder` refuses a blocked phone (`isPhoneBlocked`) and checkout says only "Please contact us to place this order". Admin: `blockPhone` / `unblockPhone` (logged `customer.block` / `customer.unblock`).
- `product_search_terms` — term, product_id (PK term+product_id, WITHOUT ROWID): lowercase words of each product name, written in the same batch as product create/rename. Store search looks up the longest query word as an index range. Not FTS5 because `wrangler d1 export` (backups) can't export virtual tables.
- `phone_checks` — phone, results (JSON per courier), combined (JSON), checked_at. Table exists; the courier check that fills it is built later. Rows older than 72h deleted by the cleanup job.

## Roles and permissions
- **sysadmin**: exactly one, created only by `scripts/seed-sysadmin`. Can do everything. Cannot be edited, disabled, demoted or deleted by anyone through any endpoint. Enforced by the database (unique index `admins_one_sysadmin` + triggers in `0002_protect_sysadmin.sql`) and in code (`canManageAdmin`).
- **admin**: everything except sysadmin-only actions.
- **mod**: only the permissions in their `permissions` array.
- Sysadmin-only (`SYSADMIN_ONLY_PERMISSIONS`): `admins.manage`, `data.delete`, `data.export`, `settings.payments` (bKash/Nagad numbers, method toggles), `settings.delivery` (zones, charges, delivery note).
- Admin-only (`ADMIN_ONLY_PERMISSIONS`, a mod never has them even if stored): `mods.manage`, `settings.edit`, `reports.view`, `logs.view`, `coupons.manage`. So mods never touch team, settings, homepage, coupons, reports or logs.
- Mod permissions (`MOD_PERMISSIONS`): `orders.view`, `orders.view_contact`, `orders.update`, `orders.edit`, `payments.verify`, `payments.cod_collect`, `products.edit`, `stock.edit`, `customers.block`, `customers.check`.
- Admins can only grant mods permissions they have themselves (`canGrant`); mods can't manage anyone.
- `activity_logs` are append-only: triggers (`0015`) refuse UPDATE and DELETE, except the cleanup job's delete of rows older than ~1 year.
- Mod presets: **Order handler** (orders.view, orders.view_contact, orders.update, payments.verify, customers.block, customers.check), **Catalog manager** (products.edit, stock.edit).
- Without `orders.view_contact`, phone/sender numbers are masked and email is hidden. The address stays visible (needed for packing).
- Every admin write goes into `activity_logs`, in the same batch as the write.
- Enforcement is on the server. Hiding buttons is only for convenience.

## Security
- **Admin auth**: every page and API route needs a session except `/login` and `/api/health` (middleware). Every admin API route starts with `requirePermission(ctx, "<permission>")`; pages use `requirePagePermission`.
- **Session cookie** `cbf_admin_session`: httpOnly, secure (relaxed only on http://localhost), sameSite=lax, 7 days, host-only (no `Domain`, so the store never receives it). Logout is POST only.
- **CSRF**: admin rejects any non-GET request whose `Origin` isn't the admin site: same origin, and in production exactly `ADMIN_ORIGIN` (admin `wrangler.jsonc` var), so a workers.dev copy can't write. APIs accept only `application/json`.
- **Rate limits** (Cloudflare rate limiting binding, per key per 60s):
  - store: `ORDER_LIMITER` 5 orders/IP, `TRACK_LIMITER` 10 lookups/IP (`/api/track`, `/api/track/cancel-request` and the `/track` form share it), `SEARCH_LIMITER` 40 searches/IP (`/api/search` and `/search` share it), `CART_LIMITER` 30/IP (`/api/cart/validate` and `/api/coupon` share it)
- **Bots on checkout**: `/api/orders`, `/api/track` and `/api/track/cancel-request` need a Cloudflare Turnstile token (`lib/turnstile.ts`) and an empty honeypot field `website`. **Turnstile is switched off for now** (`TURNSTILE_DISABLED = "true"` in the store's `wrangler.jsonc` vars): no widget, orders pass the check, a warning is logged. Turn it on by setting both keys and deleting that var.
  - admin: `LOGIN_LIMITER` 5 attempts per IP and per email (brute-force limit)
- Login gives one message for every failure (unknown email, wrong password, disabled account) and takes the same time either way.
- Order tracking gives the same "not found" for a missing order and a wrong phone, so order numbers can't be probed.

## Environment and bindings
- Both apps: D1 binding `DB` in `wrangler.jsonc` (not a secret). D1 has no database users, so the store/admin split is enforced in code (separate db entry points + the store build guard).
- Store: rate limit bindings `ORDER_LIMITER`, `TRACK_LIMITER`, `SEARCH_LIMITER`, `CART_LIMITER`; `TURNSTILE_SITE_KEY` + secret `TURNSTILE_SECRET_KEY` (empty in `astro dev` = Cloudflare's always-pass test keys; missing in production = every order rejected).
- Admin: rate limit binding `LOGIN_LIMITER`; secret `SESSION_SECRET` (32+ random characters, `openssl rand -base64 32`). Changing it logs everyone out.
- Never commit `.env`. Keep `.env.example` up to date.
