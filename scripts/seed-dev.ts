// Sample data for LOCAL development only: 2 categories, 4 products with
// variants, and a settings document. Safe to run again (skips what exists).
//
//   pnpm seed:dev
//
// Refuses --remote on purpose: this must never touch the real store.

import { searchTerms } from "../packages/core/src/utils/search.ts";
import { categoryInput, productInput, settingsSchema } from "../packages/core/src/schema/index.ts";
import { describe, exec, lit, targetFromArgs } from "./lib/d1.ts";

if (process.argv.includes("--remote")) {
  console.error("seed-dev is for local development only. Refusing --remote.");
  process.exit(1);
}
const target = targetFromArgs();
console.log(`Target: ${describe(target)}`);

const categories = [
  { name: "Clothing", slug: "clothing", sortOrder: 1, active: true },
  { name: "Accessories", slug: "accessories", sortOrder: 2, active: true },
].map((c) => categoryInput.parse(c));

// categoryId is filled from categorySlug at insert time.
const products = [
  {
    categorySlug: "clothing",
    slug: "classic-crew-tee",
    name: "Classic Crew Tee",
    description: "Sample product. 180 GSM cotton crew neck tee.",
    audience: "men",
    price: 690,
    compareAtPrice: 850,
    featured: true,
    variants: [
      { sku: "CCT-BLK-M", size: "M", color: "Black", stock: 12 },
      { sku: "CCT-BLK-L", size: "L", color: "Black", stock: 8 },
      { sku: "CCT-WHT-M", size: "M", color: "White", stock: 5 },
      { sku: "CCT-WHT-L", size: "L", color: "White", stock: 0 },
    ],
  },
  {
    categorySlug: "clothing",
    slug: "relaxed-linen-shirt",
    name: "Relaxed Linen Shirt",
    description: "Sample product. Loose fit, breathable linen blend.",
    audience: "women",
    price: 1450,
    compareAtPrice: null,
    featured: false,
    variants: [
      { sku: "RLS-SND-S", size: "S", color: "Sand", stock: 6 },
      { sku: "RLS-SND-M", size: "M", color: "Sand", stock: 4 },
      { sku: "RLS-OLV-M", size: "M", color: "Olive", stock: 3 },
    ],
  },
  {
    categorySlug: "clothing",
    slug: "oversized-hoodie",
    name: "Oversized Hoodie",
    description: "Sample product. Brushed fleece, drop shoulder.",
    audience: "unisex",
    price: 1890,
    compareAtPrice: 2290,
    featured: true,
    variants: [
      { sku: "OSH-GRY-M", size: "M", color: "Grey", stock: 10 },
      { sku: "OSH-GRY-L", size: "L", color: "Grey", stock: 7 },
      { sku: "OSH-GRY-XL", size: "XL", color: "Grey", stock: 2 },
    ],
  },
  {
    categorySlug: "accessories",
    slug: "logo-cap",
    name: "Logo Cap",
    description: "Sample product. Adjustable cotton twill cap.",
    audience: "unisex",
    price: 490,
    compareAtPrice: null,
    featured: false,
    variants: [
      { sku: "CAP-BLK", size: "", color: "Black", stock: 20 },
      { sku: "CAP-NVY", size: "", color: "Navy", stock: 15 },
    ],
  },
].map(({ categorySlug, ...p }) => ({
  categorySlug,
  // categoryId is a placeholder only for validation; the INSERT looks it up by slug.
  product: productInput.parse({ ...p, categoryId: 1, status: "active" }),
}));

// Placeholder business values for dev: change them in admin → settings later.
const settings = settingsSchema.parse({
  currency: "BDT",
  deliveryCharge: { insideDhaka: 70, outsideDhaka: 130 },
  paymentNumbers: { bkash: "01700000000", nagad: "01800000000" },
  storeOpen: true,
  announcements: ["Cash on delivery all over Bangladesh"],
  contact: {
    phone: "+880 1895 681526",
    email: "getcrossbow@gmail.com",
    address: "West Kafrul, Agargaon, Dhaka 1207",
    mapUrl: "https://maps.app.goo.gl/9oka1ZL5PWhXBoD9A",
  },
  paymentMethods: { cod: true, bkash: true, nagad: true, bank: false, card: false },
  blockedPhones: [],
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

for (const { categorySlug, product: p } of products) {
  statements.push(
    `INSERT INTO products (slug, name, description, audience, category_id, price, compare_at_price, currency,
       images, status, featured, created_at, updated_at)
     VALUES (${lit(p.slug)}, ${lit(p.name)}, ${lit(p.description)}, ${lit(p.audience)},
       (SELECT id FROM categories WHERE slug = ${lit(categorySlug)}),
       ${lit(p.price)}, ${lit(p.compareAtPrice)}, ${lit(p.currency)}, ${lit(JSON.stringify(p.images))},
       ${lit(p.status)}, ${lit(p.featured)}, ${lit(now)}, ${lit(now)})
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

statements.push(
  `INSERT INTO settings (id, data, updated_at) VALUES (1, ${lit(JSON.stringify(settings))}, ${lit(now)})
   ON CONFLICT (id) DO NOTHING`,
);

exec(target, statements);
console.log(`Seeded ${categories.length} categories, ${products.length} products and default settings (existing rows were left alone).`);
