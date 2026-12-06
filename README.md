<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="apps/store/public/brand/badge-light-240.webp">
  <img src="apps/store/public/brand/badge-square-240.webp" alt="Crossbow Fit badge" width="120">
</picture>

# Crossbow Fit

**Retro-inspired clothing, made in Bangladesh: the store and the system behind it.**

[![Astro](https://img.shields.io/badge/Astro-BC52EE?logo=astro&logoColor=white)](https://astro.build)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare_Workers-F38020?logo=cloudflareworkers&logoColor=white)](https://workers.cloudflare.com)
[![Cloudflare D1](https://img.shields.io/badge/D1-F38020?logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/d1/)
[![Cloudflare R2](https://img.shields.io/badge/R2-F38020?logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/r2/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com)

[**Visit the store → crossbowfit.studio**](https://crossbowfit.studio)

</div>

---

## Screenshots

![Store home page](docs/screenshots/store-home.webp)

| Store | Admin |
| --- | --- |
| ![Product page](docs/screenshots/store-product.webp)<br><sub>Product page: sizes, size chart, buy now</sub> | ![Admin dashboard](docs/screenshots/admin-dashboard.webp)<br><sub>Dashboard: what needs attention today</sub> |
| ![Checkout](docs/screenshots/store-checkout.webp)<br><sub>Guest checkout with COD, bKash or Nagad</sub> | ![Orders list](docs/screenshots/admin-orders.webp)<br><sub>Orders by status, with risk and payment</sub> |
| ![Track order](docs/screenshots/store-track.webp)<br><sub>Order tracking with order number + phone</sub> | ![Order detail](docs/screenshots/admin-order-detail.webp)<br><sub>Order detail: next step, items, customer history</sub> |
| | ![Dashboard in dark mode](docs/screenshots/admin-dashboard-dark.webp)<br><sub>Dark mode</sub> |

<p align="center">
  <img src="docs/screenshots/store-home-phone.webp" alt="Store home on a phone" width="280">
  &nbsp;&nbsp;
  <img src="docs/screenshots/store-product-phone.webp" alt="Product page on a phone" width="280">
</p>

## About

Crossbow Fit is the online store and back office of a small clothing brand from Bangladesh, selling menswear, womenswear, unisex pieces and accessories. It is built for local shoppers on phones and slow mobile data, and for a small team that confirms every order with a phone call before it ships. The idea is to stay lightweight: two small Astro apps on Cloudflare's free tier, no customer accounts, and no payment gateway: cash on delivery, bKash and Nagad are verified by the team.

## Core features

### Store
- **Catalog** by section and category, with filters, sort and search that work without JavaScript
- **Quick buy** and add to bag from every product card
- **Size charts** on the product page
- **Side cart** that re-checks prices and stock with the server
- **Checkout** as a guest with **COD, bKash or Nagad** (partial advance allowed)
- **Coupons** on the subtotal
- **Order tracking** with order number + phone
- **Cancellation requests** from the tracking page

### Admin
- **Roles & permissions**: sysadmin, admins and mods with fine-grained access
- **Order workflow**: placed → confirmed → packed → shipped → delivered, with call notes and payment verification
- **Products & images**: variants, stock, colour siblings, WebP uploads to R2
- **Homepage editor**: hero slides, side image and sections
- **Customers & phone check**: order history, blocked numbers, delivery risk score
- **Courier booking** with **Carrybee, Steadfast and Pathao**, status updates by webhook or polling
- **Reports**: orders, revenue, return rate, top products
- **Activity log** of every admin action

### Built-in safety
- **Server-side pricing**: totals, delivery and discounts always come from the database
- **Turnstile** and a honeypot on checkout and tracking
- **Rate limits** per IP on orders, tracking, search and login
- **Fail-safe courier integrations** with timeouts and a circuit breaker
- **Audit log** that is append-only, enforced by the database

## Tech stack

| Layer | Tech |
| --- | --- |
| Framework | Astro (server-rendered, vanilla JS islands) |
| Language | TypeScript |
| Styling | Tailwind CSS |
| Hosting | Cloudflare Workers (store + admin) |
| Database | Cloudflare D1 (SQLite) |
| Media | Cloudflare R2 |
| Validation | zod |
| Bot protection | Cloudflare Turnstile + rate limiting |
| Monorepo | pnpm workspaces |

```
crossbow-fit/
├── apps/
│   ├── store/      # public storefront
│   └── admin/      # team dashboard
├── packages/
│   └── core/       # database, schemas, permissions, couriers
├── content/        # policies, privacy and FAQ in markdown
└── scripts/        # seeding, brand assets, backups
```

---

<p align="center">Handcrafted by <a href="https://github.com/salman-sayeed">&lt;/ SALMAN&gt;</a></p>
