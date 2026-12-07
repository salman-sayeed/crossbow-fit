// Product page data (getProductPage, getRelatedProducts) against a real local D1.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_LINE_QTY } from "../constants.ts";
import { productInput } from "../schema/index.ts";
import { upsertCategory } from "./categories.ts";
import type { Database } from "./client.ts";
import { createProduct, getProductPage, getRelatedProducts, relatedQueries } from "./products.ts";
import { attachSizeChart, createSizeChart } from "./sizeCharts.ts";
import { type TestDb, createTestDb, insertTestAdmin } from "./test-db.ts";

let t: TestDb;
let db: Database;
const me = { id: 1 };
const ids: Record<string, number> = {};
const cats: Record<string, number> = {};

// slug, audience, category, stocks, group, colour, sold, status
const PRODUCTS = [
  ["polo-black", "men", "tees", [3, 20], "polo", "Black", 5, "active"],
  ["polo-white", "men", "tees", [0, 0], "polo", "White", 9, "active"],
  ["polo-navy", "men", "tees", [1], "polo", "Navy", 1, "draft"], // not shown
  ["m-tee", "men", "tees", [0], null, null, 50, "active"], // sold out: after in-stock ones
  ["u-tee", "unisex", "tees", [4], null, null, 2, "active"],
  ["w-tee", "women", "tees", [4], null, null, 99, "active"], // other audience
  ["m-shirt", "men", "shirts", [2], null, null, 1, "active"],
  ["m-hidden", "men", "hidden", [2], null, null, 1, "active"], // inactive category
] as const;

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  await insertTestAdmin(db);
  for (const [slug, active] of [["tees", true], ["shirts", true], ["hidden", false]] as const) {
    const r = await upsertCategory(db, { name: slug.toUpperCase(), slug, sortOrder: 0, active }, me);
    if (!r.ok) throw new Error(slug);
    cats[slug] = r.category.id;
  }
  for (const [slug, audience, cat, stocks, group, color, sold, status] of PRODUCTS) {
    const r = await createProduct(
      db,
      productInput.parse({
        slug,
        name: slug,
        audience,
        categoryId: cats[cat],
        price: 1000,
        compareAtPrice: 1400,
        status,
        groupKey: group,
        colorName: color,
        colorHex: color ? "#1a1a1a" : null,
        fabricCare: slug === "polo-black" ? "Cotton. Wash cold." : "",
        images: [{ key: `${slug}.webp`, alt: slug }],
        variants: stocks.map((stock, i) => ({ sku: `${slug}-${i}`, size: ["M", "L"][i], stock })),
      }),
      me,
    );
    if (!r.ok) throw new Error(`${slug}: ${r.error}`);
    ids[slug] = r.id;
    await db.prepare("UPDATE products SET sold_count = ? WHERE id = ?").bind(sold, r.id).run();
  }
  const chart = await createSizeChart(db, { name: "Polo", imageKey: null, note: null, rows: null }, me);
  if (!chart.ok) throw new Error("chart");
  await attachSizeChart(db, { chartId: chart.id, productIds: [ids["polo-black"]!] }, me);
}, 60_000);

afterAll(async () => {
  await t?.dispose();
});

describe("getProductPage", () => {
  it("returns product, variants, chart and active siblings", async () => {
    const p = await getProductPage(db, "polo-black");
    expect(p).not.toBeNull();
    expect(p!.category).toEqual({ id: cats.tees, name: "TEES", slug: "tees" });
    expect(p!.fabricCare).toBe("<p>Cotton. Wash cold.</p>"); // plain text is saved as a paragraph
    expect(p!.colorName).toBe("Black");
    expect(p!.colorHex).toBe("#1A1A1A");
    expect(p!.inStock).toBe(true);
    expect(p!.variants.map((v) => [v.size, v.maxQty])).toEqual([["M", 3], ["L", MAX_LINE_QTY]]);
    expect(p!.sizeChart?.name).toBe("Polo");
    expect(p!.siblings.map((s) => [s.slug, s.inStock])).toEqual([["polo-black", true], ["polo-white", false]]);
    expect(p!.siblings[1]!.image).toEqual({ key: "polo-white.webp", alt: "polo-white" });
  });

  it("ungrouped product has no siblings and no chart", async () => {
    const p = await getProductPage(db, "m-tee");
    expect(p!.siblings).toEqual([]);
    expect(p!.sizeChart).toBeNull();
    expect(p!.inStock).toBe(false);
  });

  it("null for unknown, draft or inactive-category products", async () => {
    expect(await getProductPage(db, "nope")).toBeNull();
    expect(await getProductPage(db, "polo-navy")).toBeNull();
    expect(await getProductPage(db, "m-hidden")).toBeNull();
  });
});

describe("getRelatedProducts", () => {
  const related = async (slug: string, audience: "men" | "women" | "unisex", cat: string, limit?: number) =>
    (await getRelatedProducts(db, { productId: ids[slug]!, categoryId: cats[cat]!, audience, limit })).map((p) => p.slug);

  it("same category first (in stock first), then same audience; no self, siblings, other audiences or hidden", async () => {
    expect(await related("polo-black", "men", "tees")).toEqual(["u-tee", "m-tee", "m-shirt"]);
  });

  it("ungrouped product still sees grouped ones", async () => {
    expect(await related("m-tee", "men", "tees")).toEqual(["polo-black", "u-tee", "polo-white", "m-shirt"]);
  });

  it("respects the limit", async () => {
    expect(await related("m-tee", "men", "tees", 2)).toEqual(["polo-black", "u-tee"]);
  });
});

describe("product page query plans", () => {
  const plan = async (sql: string, params: (string | number)[]) =>
    (await db.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...params).all<{ detail: string }>()).results.map((r) => r.detail);

  it("related: no full scan of products", async () => {
    for (const { sql, params } of relatedQueries({ productId: ids["polo-black"]!, categoryId: cats.tees!, audience: "men" })) {
      const details = await plan(sql, params);
      expect(details.filter((d) => /^SCAN p\b/.test(d) && !/USING (COVERING )?INDEX/.test(d))).toEqual([]);
    }
  });

  it("siblings use the group_key index", async () => {
    const details = await plan(
      `SELECT p.id FROM products p
       WHERE p.group_key = (SELECT group_key FROM products WHERE slug = ? AND status = 'active')
         AND p.status = 'active' AND p.category_id IN (SELECT id FROM categories WHERE active = 1)
       ORDER BY p.id`,
      ["polo-black"],
    );
    expect(details.some((d) => d.includes("products_group_key"))).toBe(true);
  });
});
