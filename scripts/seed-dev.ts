// Sample data for LOCAL development only: 5 categories, 17 products with
// variants (two colour-sibling groups), 2 size charts, a settings document, 3 home page
// hero slides + side image, and placeholder images (solid tiles with the product name)
// until R2 upload exists.
// Safe to run again (skips what exists; images are only written if missing).
//
//   pnpm seed:dev
//
// Refuses --remote on purpose: this must never touch the real store.
// Images go to apps/store/public/images/dev/ (git-ignored and in .assetsignore,
// so they're never deployed).

import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import opentype from "opentype.js";
import sharp from "sharp";
import { searchTerms } from "../packages/core/src/utils/search.ts";
import { categoryInput, couponInput, heroSlideInput, productInput, settingsSchema, sizeChartInput } from "../packages/core/src/schema/index.ts";
import { ROOT, describe, exec, lit, targetFromArgs } from "./lib/d1.ts";

if (process.argv.includes("--remote")) {
  console.error("seed-dev is for local development only. Refusing --remote.");
  process.exit(1);
}
const target = targetFromArgs();
console.log(`Target: ${describe(target)}`);

const categories = [
  { name: "T-Shirts", slug: "t-shirts", sortOrder: 1, active: true },
  { name: "Shirts", slug: "shirts", sortOrder: 2, active: true },
  { name: "Hoodies", slug: "hoodies", sortOrder: 3, active: true },
  { name: "Pants", slug: "pants", sortOrder: 4, active: true },
  { name: "Accessories", slug: "accessories", sortOrder: 5, active: true },
].map((c) => categoryInput.parse(c));

const sizeCharts = [
  {
    name: "Drop shoulder tee",
    note: "Measurements in inches. Model is 5'10\" and wears L.",
    rows: {
      columns: ["Size", "Chest", "Length", "Shoulder"],
      rows: [
        ["S", "40", "27", "20"],
        ["M", "42", "28", "21"],
        ["L", "44", "29", "22"],
        ["XL", "46", "30", "23"],
      ],
    },
  },
  { name: "Cropped tee", note: "Fits true to size. Model is 5'5\" and wears S." },
].map((c) => sizeChartInput.parse(c));

type Seed = {
  categorySlug: string;
  sizeChart?: string; // size chart name
  daysOld: number; // < 30 shows the "New" badge
  soldCount?: number;
  tile: string; // placeholder tile colour
  [key: string]: unknown;
};

const sizes = (prefix: string, color: string, stocks: number[], names = ["S", "M", "L", "XL"]) =>
  stocks.map((stock, i) => ({ sku: `${prefix}-${names[i]}`, size: names[i], color, stock }));

const EXTRA_VIEWS = ["back", "detail"] as const;

// categoryId is filled from categorySlug at insert time.
const products = ([
  {
    categorySlug: "t-shirts", sizeChart: "Drop shoulder tee", daysOld: 90, soldCount: 42, tile: "#2B2B2B",
    slug: "classic-crew-tee", name: "Classic Crew Tee", audience: "men", price: 690, compareAtPrice: 850, featured: true,
    description: "Sample product. 180 GSM cotton crew neck tee.",
    variants: [...sizes("CCT-BLK", "Black", [4, 12, 8, 0]), ...sizes("CCT-WHT", "White", [2, 5, 0, 0])],
  },
  {
    categorySlug: "t-shirts", sizeChart: "Drop shoulder tee", daysOld: 5, soldCount: 18, tile: "#5B6B5A",
    slug: "drop-shoulder-tee", name: "Drop Shoulder Tee", audience: "unisex", price: 790, isHot: true,
    description: "Sample product. Boxy fit, dropped shoulders, 220 GSM.",
    variants: [...sizes("DST-OLV", "Olive", [3, 6, 6, 2]), ...sizes("DST-BLK", "Black", [0, 4, 5, 1])],
  },
  {
    categorySlug: "t-shirts", daysOld: 45, soldCount: 60, tile: "#8C2F39",
    slug: "crossbow-graphic-tee", name: "Crossbow Graphic Tee", audience: "men", price: 750, compareAtPrice: 990,
    description: "Sample product. Front print, sold out.",
    variants: sizes("CGT-MRN", "Maroon", [0, 0, 0]),
  },
  {
    categorySlug: "t-shirts", sizeChart: "Cropped tee", daysOld: 12, soldCount: 7, tile: "#C9B8A6",
    slug: "cropped-rib-tee", name: "Cropped Rib Tee", audience: "women", price: 590,
    description: "Sample product. Ribbed cotton, cropped length.",
    variants: sizes("CRT-SND", "Sand", [5, 8, 3], ["XS", "S", "M"]),
  },
  {
    categorySlug: "shirts", daysOld: 50, soldCount: 11, tile: "#A89F86",
    slug: "relaxed-linen-shirt", name: "Relaxed Linen Shirt", audience: "women", price: 1450,
    description: "Sample product. Loose fit, breathable linen blend.",
    variants: [...sizes("RLS-SND", "Sand", [6, 4]), ...sizes("RLS-OLV", "Olive", [0, 3])],
  },
  {
    categorySlug: "shirts", daysOld: 70, soldCount: 30, tile: "#3E5C76",
    slug: "oxford-button-down", name: "Oxford Button-Down Shirt with a Longer Name", audience: "men", price: 1650,
    compareAtPrice: 1990, isHot: true,
    description: "Sample product. Long name to test the 2-line title clamp.",
    variants: sizes("OBD-BLU", "Blue", [2, 7, 4, 1]),
  },
  {
    categorySlug: "hoodies", sizeChart: "Drop shoulder tee", daysOld: 35, soldCount: 25, tile: "#6E6E6E",
    slug: "oversized-hoodie", name: "Oversized Hoodie", audience: "unisex", price: 1890, compareAtPrice: 2290,
    featured: true, isHot: true,
    description: "Sample product. Brushed fleece, drop shoulder.",
    variants: sizes("OSH-GRY", "Grey", [0, 10, 7, 2]),
  },
  {
    categorySlug: "hoodies", daysOld: 3, tile: "#1F3A33",
    slug: "zip-up-hoodie", name: "Zip-Up Hoodie", audience: "women", price: 2190,
    description: "Sample product. New and already sold out (SOLD OUT beats NEW).",
    variants: sizes("ZUH-GRN", "Green", [0, 0, 0]),
  },
  {
    categorySlug: "pants", daysOld: 20, soldCount: 4, tile: "#7A6A4F",
    slug: "cargo-pants", name: "Cargo Pants", audience: "men", price: 1790,
    description: "Sample product. One variant only (quick buy skips the modal).",
    variants: [{ sku: "CRG-KHK-32", size: "32", color: "Khaki", stock: 6 }],
  },
  {
    categorySlug: "pants", daysOld: 80, soldCount: 9, tile: "#4A4458",
    slug: "wide-leg-trousers", name: "Wide Leg Trousers", audience: "women", price: 1590, compareAtPrice: 1890,
    description: "Sample product. High rise, wide leg.",
    variants: [
      ...sizes("WLT-BLK", "Black", [3, 5, 2], ["26", "28", "30"]),
      ...sizes("WLT-CRM", "Cream", [1, 0, 0], ["26", "28", "30"]),
    ],
  },
  // Colour siblings: each colour is its own product, linked by groupKey.
  ...([
    ["black", "Black", "#1A1A1A", "#1E1E1E", [3, 8, 6, 2]],
    ["white", "White", "#F4F4F2", "#BEBEB8", [5, 0, 4, 1]],
    ["navy", "Navy", "#1F2A44", "#1F2A44", [0, 0, 0, 0]], // sold out: swatch gets a diagonal line
  ] as const).map(([key, colorName, colorHex, tile, stocks], i) => ({
    categorySlug: "t-shirts", sizeChart: "Drop shoulder tee", daysOld: 15 + i, soldCount: 20 - i * 5, tile,
    slug: `retro-polo-${key}`, name: `Retro Polo ${colorName}`, audience: "men", price: 1290, compareAtPrice: 1690,
    groupKey: "retro-polo", colorName, colorHex,
    description: "Sample product. Knit collar polo in 220 GSM piqué cotton, regular fit.",
    fabricCare: "100% cotton piqué, 220 GSM.\nMachine wash cold, inside out. Do not bleach. Dry in shade.",
    variants: sizes(`RP-${key.slice(0, 3).toUpperCase()}`, colorName, [...stocks]),
  })),
  ...([
    ["olive", "Olive", "#5B6B47", "#5B6B47", [4, 6, 3, 0]],
    ["sand", "Sand", "#CDBB9C", "#B8A584", [2, 5, 5, 1]],
  ] as const).map(([key, colorName, colorHex, tile, stocks], i) => ({
    categorySlug: "t-shirts", sizeChart: "Drop shoulder tee", daysOld: 60 + i, soldCount: 12 - i * 4, tile,
    slug: `heavyweight-tee-${key}`, name: `Heavyweight Tee ${colorName}`, audience: "unisex", price: 890,
    groupKey: "heavyweight-tee", colorName, colorHex,
    description: "Sample product. 260 GSM boxy tee with a thick rib collar.",
    fabricCare: "100% combed cotton, 260 GSM.\nWash with similar colours. Iron on reverse.",
    variants: sizes(`HWT-${key.slice(0, 3).toUpperCase()}`, colorName, [...stocks]),
  })),
  {
    categorySlug: "accessories", daysOld: 100, soldCount: 50, tile: "#1A1A1A",
    slug: "logo-cap", name: "Logo Cap", audience: "unisex", price: 490,
    description: "Sample product. Adjustable cotton twill cap. One variant.",
    variants: [{ sku: "CAP-BLK", size: "", color: "Black", stock: 20 }],
  },
  {
    categorySlug: "accessories", daysOld: 8, soldCount: 2, tile: "#B5A58C",
    slug: "canvas-tote", name: "Canvas Tote Bag", audience: "unisex", price: 390,
    description: "Sample product. Heavy canvas tote. One variant.",
    variants: [{ sku: "TOTE-NAT", size: "", color: "Natural", stock: 15 }],
  },
] satisfies Seed[]).map(({ categorySlug, sizeChart, daysOld, soldCount, tile, ...p }) => ({
  categorySlug,
  sizeChart,
  daysOld,
  soldCount: soldCount ?? 0,
  tile,
  // categoryId is a placeholder only for validation; the INSERT looks it up by slug.
  product: productInput.parse({
    ...p,
    categoryId: 1,
    status: "active",
    // Grouped products get front/back/detail shots to exercise the product page gallery.
    images: [
      { key: `dev/${p.slug}.webp`, alt: p.name },
      ...("groupKey" in p
        ? EXTRA_VIEWS.map((view) => ({ key: `dev/${p.slug}-${view}.webp`, alt: `${p.name}, ${view}` }))
        : []),
    ],
  }),
}));

// ---- placeholder images: 4:5 tiles, 400w, 800w and 1200w (+ an unsized copy) ----

const IMAGES = join(ROOT, "apps/store/public/images/dev");
const MONTSERRAT_700 = join(ROOT, "apps/store/node_modules/@fontsource/montserrat/files/montserrat-latin-700-normal.woff");
const woff = readFileSync(MONTSERRAT_700);
const font = opentype.parse(woff.buffer.slice(woff.byteOffset, woff.byteOffset + woff.byteLength));

/** Name as SVG paths (no system fonts needed), wrapped to lines that fit. */
function titlePaths(text: string, width: number, fontSize: number, centerY: number): string {
  const measure = (s: string) => font.getAdvanceWidth(s, fontSize, { letterSpacing: 0.08 });
  const lines: string[] = [];
  for (const word of text.toUpperCase().split(/\s+/)) {
    const last = lines[lines.length - 1];
    if (last && measure(`${last} ${word}`) <= width * 0.8) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  const lineHeight = fontSize * 1.3;
  const top = centerY - ((lines.length - 1) * lineHeight) / 2 + fontSize * 0.35;
  return lines
    .map((line, i) => {
      const x = (width - measure(line)) / 2;
      return font.getPath(line, x, top + i * lineHeight, fontSize, { letterSpacing: 0.08 }).toPathData(1);
    })
    .join("");
}

async function placeholder(slug: string, name: string, tile: string): Promise<number> {
  const files = [400, 800, 1200].map((w) => join(IMAGES, `${slug}-${w}.webp`));
  const plain = join(IMAGES, `${slug}.webp`);
  if ([...files, plain].every(existsSync)) return 0;
  const W = 800;
  const H = 1000;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}">` +
    `<rect width="${W}" height="${H}" fill="${tile}"/>` +
    `<path fill="#FFFFFF" fill-opacity="0.92" d="${titlePaths(name, W, 44, H / 2)}"/></svg>`;
  const png = await sharp(Buffer.from(svg), { density: 144 }).png().toBuffer(); // 1600×2000, sharp at 1200w
  for (const [w, file] of [[400, files[0]!], [800, files[1]!], [1200, files[2]!], [800, plain]] as const) {
    await sharp(png).resize(w, (w * 5) / 4).webp({ quality: 80 }).toFile(file);
  }
  return 4;
}

/** Home page banner placeholder (one file, no sizes): a tile with a title. */
async function banner(file: string, w: number, h: number, title: string, tile: string): Promise<number> {
  const out = join(IMAGES, file);
  if (existsSync(out)) return 0;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">` +
    `<rect width="${w}" height="${h}" fill="${tile}"/>` +
    `<path fill="#FFFFFF" fill-opacity="0.92" d="${titlePaths(title, w, Math.round(w / 16), h / 2)}"/></svg>`;
  await sharp(Buffer.from(svg)).webp({ quality: 80 }).toFile(out);
  return 1;
}

// Hero slides: desktop 1800×1000 (the carousel is ~1.8:1 on wide screens), phone 800×1000 (4:5).
const heroSlides = [
  { n: 1, title: "New drop", tile: "#2B2B2B", link: "/shop?sort=newest", alt: "New drop: shop the latest arrivals" },
  { n: 2, title: "Retro essentials", tile: "#8C2F39", link: "/men", alt: "Retro essentials for men" },
  { n: 3, title: "Cash on delivery", tile: "#3E5C76", link: "/women", alt: "Shop women's clothing, cash on delivery all over Bangladesh" },
].map((s) => ({
  ...s,
  input: heroSlideInput.parse({
    desktopImageKey: `dev/hero-${s.n}-desktop.webp`,
    mobileImageKey: `dev/hero-${s.n}-mobile.webp`,
    link: s.link,
    alt: s.alt,
  }),
}));
const heroSide = { imageKey: "dev/hero-side.webp", link: "/accessories", alt: "Accessories: caps and bags" };

mkdirSync(IMAGES, { recursive: true });
let written = 0;
for (const s of heroSlides) {
  written += await banner(`hero-${s.n}-desktop.webp`, 1800, 1000, s.title, s.tile);
  written += await banner(`hero-${s.n}-mobile.webp`, 800, 1000, s.title, s.tile);
}
written += await banner("hero-side.webp", 640, 800, "Accessories", "#5B6B47");
for (const { product: p, tile } of products) {
  written += await placeholder(p.slug, p.name, tile);
  if (p.groupKey) for (const view of EXTRA_VIEWS) written += await placeholder(`${p.slug}-${view}`, `${p.name} ${view}`, tile);
}

// Placeholder business values for dev: change them in admin → settings later.
const settings = settingsSchema.parse({
  currency: "BDT",
  paymentNumbers: { bkash: "01700000000", nagad: "01800000000" },
  storeOpen: true,
  announcements: ["Cash on delivery all over Bangladesh"],
  contact: {
    phone: "+880 1895 681526",
    whatsapp: "+880 1895 681526",
    messenger: "https://m.me/crossbowfit", // placeholder page name
    email: "getcrossbow@gmail.com",
    address: "West Kafrul, Agargaon, Dhaka 1207",
    mapUrl: "https://maps.app.goo.gl/9oka1ZL5PWhXBoD9A",
  },
  paymentMethods: { cod: true, bkash: true, nagad: true, bank: false, card: false },
  blockedPhones: [],
  heroSide,
});

const now = new Date().toISOString();
const statements: string[] = [];

for (const c of categories) {
  statements.push(
    `INSERT INTO categories (name, slug, sort_order, active, created_at, updated_at)
     VALUES (${lit(c.name)}, ${lit(c.slug)}, ${lit(c.sortOrder)}, ${lit(c.active)}, ${lit(now)}, ${lit(now)})
     ON CONFLICT (slug) DO NOTHING`,
  );
}

// size_charts has no unique column: skip a chart whose name already exists.
for (const c of sizeCharts) {
  statements.push(
    `INSERT INTO size_charts (name, image_key, note, rows_json, created_at, updated_at)
     SELECT ${lit(c.name)}, ${lit(c.imageKey)}, ${lit(c.note)}, ${lit(c.rows ? JSON.stringify(c.rows) : null)}, ${lit(now)}, ${lit(now)}
     WHERE NOT EXISTS (SELECT 1 FROM size_charts WHERE name = ${lit(c.name)})`,
  );
}

for (const { categorySlug, sizeChart, daysOld, soldCount, product: p } of products) {
  const created = new Date(Date.now() - daysOld * 86_400_000).toISOString();
  const chart = sizeChart ? `(SELECT id FROM size_charts WHERE name = ${lit(sizeChart)} ORDER BY id LIMIT 1)` : "NULL";
  statements.push(
    `INSERT INTO products (slug, name, description, fabric_care, group_key, color_name, color_hex, audience, category_id,
       price, compare_at_price, currency, images, status, featured, is_hot, sold_count, size_chart_id, created_at, updated_at)
     VALUES (${lit(p.slug)}, ${lit(p.name)}, ${lit(p.description)}, ${lit(p.fabricCare)}, ${lit(p.groupKey)},
       ${lit(p.colorName)}, ${lit(p.colorHex)}, ${lit(p.audience)},
       (SELECT id FROM categories WHERE slug = ${lit(categorySlug)}),
       ${lit(p.price)}, ${lit(p.compareAtPrice)}, ${lit(p.currency)}, ${lit(JSON.stringify(p.images))},
       ${lit(p.status)}, ${lit(p.featured)}, ${lit(p.isHot ?? false)}, ${lit(soldCount)}, ${chart}, ${lit(created)}, ${lit(created)})
     ON CONFLICT (slug) DO NOTHING`,
  );
  for (const v of p.variants) {
    statements.push(
      `INSERT INTO product_variants (product_id, sku, size, color, stock)
       VALUES ((SELECT id FROM products WHERE slug = ${lit(p.slug)}), ${lit(v.sku)}, ${lit(v.size)}, ${lit(v.color)}, ${lit(v.stock)})
       ON CONFLICT (sku) DO NOTHING`,
    );
  }
  statements.push(
    `INSERT OR IGNORE INTO product_search_terms (term, product_id)
     SELECT value, (SELECT id FROM products WHERE slug = ${lit(p.slug)}) FROM json_each(${lit(JSON.stringify(searchTerms(p.name)))})`,
  );
}

// Landing page cards (/men, /women, /unisex, /accessories): every category with
// products for that section, in category order (same rule as migration 0011,
// which runs before this seed on a fresh database). Existing cards are kept.
statements.push(
  `INSERT OR IGNORE INTO section_categories (section, category_id, sort_order, created_at, updated_at)
   WITH sections (section) AS (VALUES ('men'), ('women'), ('unisex'))
   SELECT s.section, c.id, c.sort_order, ${lit(now)}, ${lit(now)}
   FROM sections s JOIN categories c
   WHERE c.active = 1 AND c.slug <> 'accessories'
     AND EXISTS (SELECT 1 FROM products p WHERE p.status = 'active' AND p.category_id = c.id
       AND (p.audience = s.section OR (s.section <> 'unisex' AND p.audience = 'unisex')))`,
  `INSERT OR IGNORE INTO section_categories (section, category_id, sort_order, created_at, updated_at)
   SELECT 'accessories', id, 0, ${lit(now)}, ${lit(now)} FROM categories WHERE slug = 'accessories'`,
);

statements.push(
  `INSERT INTO settings (id, data, updated_at) VALUES (1, ${lit(JSON.stringify(settings))}, ${lit(now)})
   ON CONFLICT (id) DO NOTHING`,
);

// Home page: an existing local settings row gets the side image if it has none.
statements.push(
  `UPDATE settings SET data = json_set(data, '$.heroSide', json(${lit(JSON.stringify(heroSide))}))
   WHERE id = 1 AND COALESCE(json_extract(data, '$.heroSide.imageKey'), '') = ''`,
);
// Floating contact button: WhatsApp and Messenger for an existing local row that has none.
statements.push(
  `UPDATE settings SET data = json_set(data, '$.contact.whatsapp', ${lit(settings.contact.whatsapp)}, '$.contact.messenger', ${lit(settings.contact.messenger)})
   WHERE id = 1 AND COALESCE(json_extract(data, '$.contact.whatsapp'), '') = '' AND COALESCE(json_extract(data, '$.contact.messenger'), '') = ''`,
);
// Hero slides (skipped if that image is already used by a slide).
for (const { input: h } of heroSlides) {
  statements.push(
    `INSERT INTO hero_slides (desktop_image_key, mobile_image_key, link, alt, sort_order, active, created_at)
     SELECT ${lit(h.desktopImageKey)}, ${lit(h.mobileImageKey)}, ${lit(h.link)}, ${lit(h.alt)},
       (SELECT COALESCE(MAX(sort_order) + 1, 0) FROM hero_slides), 1, ${lit(now)}
     WHERE NOT EXISTS (SELECT 1 FROM hero_slides WHERE desktop_image_key = ${lit(h.desktopImageKey)})`,
  );
}
// "Shop by category": every seeded category, in category order (only if none is chosen yet).
statements.push(
  `UPDATE categories SET show_on_home = 1, home_sort_order = sort_order
   WHERE slug IN (${categories.map((c) => lit(c.slug)).join(", ")})
     AND NOT EXISTS (SELECT 1 FROM categories WHERE show_on_home = 1)`,
);

// Dev coupons: WELCOME10 = 10% off (at most 200), FLAT100 = 100 off from a 1,000 subtotal.
const coupons = [
  couponInput.parse({ code: "WELCOME10", type: "percent", value: 10, maxDiscount: 200 }),
  couponInput.parse({ code: "FLAT100", type: "fixed", value: 100, minSubtotal: 1000 }),
];
for (const c of coupons) {
  statements.push(
    `INSERT INTO coupons (code, type, value, min_subtotal, max_discount, starts_at, ends_at, usage_limit, active, created_at)
     VALUES (${lit(c.code)}, ${lit(c.type)}, ${lit(c.value)}, ${lit(c.minSubtotal)}, ${lit(c.maxDiscount)},
       ${lit(c.startsAt)}, ${lit(c.endsAt)}, ${lit(c.usageLimit)}, ${lit(c.active)}, ${lit(now)})
     ON CONFLICT (code) DO NOTHING`,
  );
}

exec(target, statements);
console.log(
  `Seeded ${categories.length} categories, ${sizeCharts.length} size charts, ${products.length} products, ` +
    `${coupons.length} coupons, ${heroSlides.length} hero slides and default settings ` +
    `(existing rows were left alone). Wrote ${written} placeholder images.`,
);
