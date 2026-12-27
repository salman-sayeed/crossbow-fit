<!--
  README SCREENSHOT GUIDE (delete this block when all images are added)
  ─────────────────────────────────────────────────────────────────────
  1. Put every image in:  docs/screenshots/
     Logo for the header:  docs/brand/logo.png  (copy the transparent badge PNG, ~400px)
  2. Format: .webp or .png. Desktop shots ~1600px wide, phone shots ~420px wide.
  3. Use the LIVE site or local dev with demo products only.
     Never show real customer names, phones or addresses in admin shots.
  4. Each image below has a comment saying which page to capture.
     Delete that comment once the image is in place.
  Tip: Chrome DevTools → Ctrl/Cmd+Shift+P → "Capture full size screenshot"
       (desktop) or toggle device toolbar → iPhone 14 Pro (phone shots).
-->

<div align="center">

<img src="docs/brand/logo-transparent.png" alt="Crossbow Fit" width="140" />

# Crossbow Fit

**Retro-inspired clothing, made in Bangladesh: the store and the system behind it.**

[![Astro](https://img.shields.io/badge/Astro-BC52EE?style=flat-square&logo=astro&logoColor=white)](https://astro.build)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare_Workers-F38020?style=flat-square&logo=cloudflare&logoColor=white)](https://workers.cloudflare.com)
[![Cloudflare D1](https://img.shields.io/badge/D1-SQLite-F38020?style=flat-square&logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/d1)
[![Cloudflare R2](https://img.shields.io/badge/R2-Storage-F38020?style=flat-square&logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/r2)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)](https://tailwindcss.com)

[**Visit the store →**](https://crossbowfit.studio)

</div>

<br />

<!-- 📸 HERO: Store homepage on desktop, top of page (navbar + hero slider + category row). File: docs/screenshots/store-home.webp -->
<p align="center">
  <img src="docs/screenshots/store-home.webp" alt="Crossbow Fit storefront homepage" width="100%" />
</p>

## About

Crossbow Fit is a clothing brand from Dhaka that brings old-school style to a new generation: clothes you can wear to the office and still wear out after. This repository holds everything that runs it: a fast, mobile-first storefront and a full admin system for orders, products, couriers and reporting.

It's built to fit how online shopping works in Bangladesh: no customer accounts, cash on delivery, orders confirmed by phone, and courier booking straight from the admin. The whole stack runs on Cloudflare's free tier.

## Screenshots

### Store

<table>
  <tr>
    <td width="50%">
      <!-- 📸 Product page on desktop: gallery with left thumbnails, title, price, sizes, Buy now. File: docs/screenshots/store-product.webp -->
      <img src="docs/screenshots/store-product.webp" alt="Product page" />
      <p align="center"><sub><b>Product page</b>: gallery, size chart, quick buy</sub></p>
    </td>
    <td width="50%">
      <!-- 📸 Category page (e.g. /men/all) with filter sidebar and product grid. File: docs/screenshots/store-category.webp -->
      <img src="docs/screenshots/store-category.webp" alt="Category page" />
      <p align="center"><sub><b>Category page</b>: filters, sorting, product cards</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <!-- 📸 Checkout page with filled demo data + order summary card. File: docs/screenshots/store-checkout.webp -->
      <img src="docs/screenshots/store-checkout.webp" alt="Checkout" />
      <p align="center"><sub><b>Checkout</b>: COD, bKash and Nagad, coupons, delivery zones</sub></p>
    </td>
    <td width="50%">
      <!-- 📸 Track order result for a demo order: red status stamp + parcel timeline. File: docs/screenshots/store-track.webp -->
      <img src="docs/screenshots/store-track.webp" alt="Order tracking" />
      <p align="center"><sub><b>Order tracking</b>: shipping-label lookup, live status</sub></p>
    </td>
  </tr>
</table>

<p align="center">
  <!-- 📸 PHONE: homepage on mobile. File: docs/screenshots/mobile-home.webp -->
  <img src="docs/screenshots/mobile-home.webp" alt="Mobile homepage" width="24%" />
  <!-- 📸 PHONE: product page on mobile with the bottom Buy now bar. File: docs/screenshots/mobile-product.webp -->
  <img src="docs/screenshots/mobile-product.webp" alt="Mobile product page" width="24%" />
  <!-- 📸 PHONE: side cart open with 2 items. File: docs/screenshots/mobile-cart.webp -->
  <img src="docs/screenshots/mobile-cart.webp" alt="Mobile side cart" width="24%" />
  <!-- 📸 PHONE: admin dashboard installed as app (PWA). File: docs/screenshots/mobile-admin.webp -->
  <img src="docs/screenshots/mobile-admin.webp" alt="Admin on mobile" width="24%" />
</p>

### Admin

<table>
  <tr>
    <td width="50%">
      <!-- 📸 Admin dashboard, light mode (stat cards + latest orders). File: docs/screenshots/admin-dashboard.webp -->
      <img src="docs/screenshots/admin-dashboard.webp" alt="Admin dashboard" />
      <p align="center"><sub><b>Dashboard</b>: what needs action today</sub></p>
    </td>
    <td width="50%">
      <!-- 📸 Order detail page: timeline, customer card, risk badge, courier card. Demo data only. File: docs/screenshots/admin-order.webp -->
      <img src="docs/screenshots/admin-order.webp" alt="Order detail" />
      <p align="center"><sub><b>Order detail</b>: status flow, phone check, courier booking</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <!-- 📸 Homepage builder: section list with a few expanded. File: docs/screenshots/admin-homepage.webp -->
      <img src="docs/screenshots/admin-homepage.webp" alt="Homepage builder" />
      <p align="center"><sub><b>Homepage builder</b>: sections, banners, rows</sub></p>
    </td>
    <td width="50%">
      <!-- 📸 Reports, Profit or Size-wise tab with chart. File: docs/screenshots/admin-reports.webp -->
      <img src="docs/screenshots/admin-reports.webp" alt="Reports" />
      <p align="center"><sub><b>Reports</b>: profit, sources, size-wise sales</sub></p>
    </td>
  </tr>
</table>

<!-- 📸 Admin dashboard in DARK mode, full width. File: docs/screenshots/admin-dark.webp -->
<p align="center">
  <img src="docs/screenshots/admin-dark.webp" alt="Admin dark mode" width="100%" />
  <sub>Admin in dark mode</sub>
</p>

## Core features

### Storefront

- **Fast, mobile-first pages**: server-rendered, almost no JavaScript, self-hosted fonts, responsive images
- **Homepage built from the admin**: hero slider, category row, product sections, full-width and split banners, brand story
- **Catalog**: Men, Women, Unisex and Accessories sections, category landing pages, collections (e.g. seasonal drops), filters and sorting
- **Product pages**: gallery with zoom viewer, colour variants, size charts, rich-text details, related products
- **Quick buy**: pick a size and buy straight from any product card
- **Side cart and checkout**: live stock and price checks, delivery zones by district, coupons, COD, bKash and Nagad
- **Order tracking**: order number + phone lookup, status timeline, cancellation requests before shipping
- **Brand pages**: About, Contact (WhatsApp topic shortcuts, live "open now" pickup badge), FAQ with search, readable policies
- **SEO ready**: structured data for products, breadcrumbs, FAQ and organization; clean URLs; social share images

### Admin

- **Roles and permissions**: one protected sysadmin, admins, and mods with fine-grained permissions and presets
- **Order workflow**: placed → confirmed → packed → shipped → delivered, with call notes, payment verification and valid-next-step actions only
- **Manual orders**: record orders from Facebook, Instagram, WhatsApp, phone and walk-ins, with source tracking
- **Courier integration**: book parcels, request return pickups and create exchanges with Carrybee, Steadfast and Pathao; automatic status updates via webhooks; a manual fallback always available
- **Phone check**: delivery history from courier records + the store's own history, shown as a risk badge on every order
- **Bulk actions and printing**: update, book and print invoices or packing labels (with QR codes) for many orders at once
- **Products and inventory**: image upload with in-browser resizing, variants and stock, stock history, low-stock alerts, scheduled launches
- **Store management**: homepage builder, navigation menu editor, collections, categories, size charts, coupons, settings
- **Customers and messages**: phone profiles, blocklist, contact inbox with auto-cleanup
- **Finance and reports**: cost prices, order profit, expenses, net profit, sales by source, size-wise sales
- **Installable app with push notifications**: new orders, cancel requests, payments to verify, courier problems
- **Audit trail**: every admin action recorded in an activity log

### Safety and reliability

- All prices, totals and delivery charges calculated on the server
- Bot protection with Cloudflare Turnstile, honeypots and rate limits
- Courier integrations fail safely with timeouts, a circuit breaker and a manual fallback
- Admin behind Cloudflare Access, server-side permission checks, sanitized rich text
- Automatic cleanup of expired data to stay within free-tier limits

## Tech stack

| Layer                | Technology                                                                  |
| -------------------- | --------------------------------------------------------------------------- |
| Framework            | [Astro](https://astro.build) (server-rendered), Preact islands where needed |
| Language             | TypeScript                                                                  |
| Styling              | Tailwind CSS, design tokens, light and dark themes                          |
| Runtime              | Cloudflare Workers                                                          |
| Database             | Cloudflare D1 (SQLite) with SQL migrations                                  |
| File storage         | Cloudflare R2                                                               |
| Security             | Cloudflare Access, Turnstile, rate limiting                                 |
| Integrations         | Carrybee, Steadfast, Pathao APIs · Web Push                                 |
| Validation and tests | zod · Vitest                                                                |
| Tooling              | pnpm workspaces monorepo, Wrangler                                          |

```
crossbow-fit/
├── apps/
│   ├── store/      # public storefront
│   └── admin/      # admin dashboard (installable app)
├── packages/
│   └── core/       # shared database layer, business rules, permissions, couriers
├── scripts/        # seeding, brand assets, backups
└── docs/           # architecture, database, screenshots
```

<br />

<div align="center">
  <sub>Handcrafted by <a href="https://github.com/salman-sayeed"><b>&lt;/ SALMAN&gt;</b></a></sub>
</div>
