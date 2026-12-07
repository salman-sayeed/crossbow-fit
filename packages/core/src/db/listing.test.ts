// Category listings, in_stock triggers and size charts against a real local D1.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_LINE_QTY } from "../constants.ts";
import { parseListingQuery, productInput, sizeChartInput } from "../schema/index.ts";
import { upsertCategory } from "./categories.ts";
import type { Database } from "./client.ts";
import { type ListProductsInput, createProduct, listActiveProducts, listProducts, listingQueries, updateProduct } from "./products.ts";
import { attachSizeChart, createSizeChart, deleteSizeChart, getSizeChart, updateSizeChart } from "./sizeCharts.ts";
import { type TestDb, createTestDb, insertTestAdmin } from "./test-db.ts";

let t: TestDb;
let db: Database;
const me = { id: 1 };
const NOW = new Date("2026-06-01T00:00:00Z");
const ids: Record<string, number> = {};
const cats: Record<string, number> = {};

// slug, audience, category, price, stocks per variant, days old
const PRODUCTS = [
  ["m-tee", "men", "tees", 500, [3, 0], 5],
  ["w-tee", "women", "tees", 700, [2], 40],
  ["u-tee", "unisex", "tees", 900, [0, 0], 10], // sold out
  ["m-shirt", "men", "shirts", 1500, [20], 60],
  ["hidden-tee", "men", "hidden", 100, [5], 1], // inactive category
] as const;

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  await insertTestAdmin(db);
  for (const [slug, active] of [["tees", true], ["shirts", true], ["hidden", false]] as const) {
    const r = await upsertCategory(db, { name: slug, slug, sortOrder: 0, active }, me);
    if (!r.ok) throw new Error(slug);
    cats[slug] = r.category.id;
  }
  for (const [slug, audience, cat, price, stocks, days] of PRODUCTS) {
    const r = await createProduct(
      db,
      productInput.parse({
        slug,
        name: slug.toUpperCase(),
        audience,
        categoryId: cats[cat],
        price,
        status: "active",
        isHot: slug === "w-tee",
        variants: stocks.map((stock, i) => ({ sku: `${slug}-${i}`, size: ["M", "L"][i], stock })),
      }),
      me,
    );
    if (!r.ok) throw new Error(slug);
    ids[slug] = r.id;
    const created = new Date(NOW.getTime() - days * 86_400_000).toISOString();
    await db.prepare("UPDATE products SET created_at = ? WHERE id = ?").bind(created, r.id).run();
  }
  await db.prepare("UPDATE products SET sold_count = 9 WHERE slug = 'm-shirt'").run();
}, 60_000);

afterAll(async () => {
  await t?.dispose();
});

const list = (input: ListProductsInput = {}) => listProducts(db, { now: NOW, ...input });
const slugs = async (input: ListProductsInput = {}) => (await list(input)).items.map((p) => p.slug);

describe("listProducts", () => {
  it("men and women include unisex; inactive categories are hidden", async () => {
    expect(await slugs({ audience: "men" })).toEqual(["m-tee", "m-shirt", "u-tee"]);
    expect(await slugs({ audience: "women" })).toEqual(["w-tee", "u-tee"]);
    expect(await slugs({ audience: "unisex" })).toEqual(["u-tee"]);
    expect(await slugs()).toEqual(["m-tee", "w-tee", "m-shirt", "u-tee"]);
  });

  it("listActiveProducts (/api/products) follows the same rule", async () => {
    const active = async (audience: "men" | "women" | "unisex") =>
      (await listActiveProducts(db, { audience })).map((p) => p.slug).sort();
    expect(await active("men")).toEqual(["m-shirt", "m-tee", "u-tee"]);
    expect(await active("women")).toEqual(["u-tee", "w-tee"]);
    expect(await active("unisex")).toEqual(["u-tee"]);
  });

  it("filters by category slug", async () => {
    expect(await slugs({ audience: "men", categorySlug: "tees" })).toEqual(["m-tee", "u-tee"]);
    expect(await slugs({ categorySlug: "hidden" })).toEqual([]);
    expect(await slugs({ categorySlug: "nope" })).toEqual([]);
  });

  it("price filter narrows total, not the price range", async () => {
    const r = await list({ audience: "men", minPrice: 600, maxPrice: 1000 });
    expect(r.items.map((p) => p.slug)).toEqual(["u-tee"]);
    expect(r.total).toBe(1);
    expect(r.priceRange).toEqual({ min: 500, max: 1500 });
    expect((await list({ audience: "men", minPrice: 1000, maxPrice: 600 })).total).toBe(1); // swapped
  });

  it("stock filter, and sold-out products last", async () => {
    expect(await slugs({ audience: "men", stock: "in" })).toEqual(["m-tee", "m-shirt"]);
    expect(await slugs({ audience: "men", stock: "out" })).toEqual(["u-tee"]);
    expect(await slugs({ audience: "men", sort: "price_asc" })).toEqual(["m-tee", "m-shirt", "u-tee"]);
    expect(await slugs({ audience: "men", sort: "price_desc" })).toEqual(["m-shirt", "m-tee", "u-tee"]);
  });

  it("sorts by popular and name", async () => {
    expect(await slugs({ audience: "men", sort: "popular" })).toEqual(["m-shirt", "m-tee", "u-tee"]);
    expect(await slugs({ sort: "name_asc" })).toEqual(["m-shirt", "m-tee", "w-tee", "u-tee"]);
    expect(await slugs({ sort: "name_desc" })).toEqual(["w-tee", "m-tee", "m-shirt", "u-tee"]);
  });

  it("pages", async () => {
    const p1 = await list({ perPage: 3 });
    const p2 = await list({ perPage: 3, page: 2 });
    expect([p1.total, p1.pageCount, p1.items.length, p2.items.length]).toEqual([4, 2, 3, 1]);
    expect(new Set([...p1.items, ...p2.items].map((p) => p.slug)).size).toBe(4);
    expect((await list({ page: 99 })).items).toEqual([]);
  });

  it("card fields: new, hot, sold out, variants", async () => {
    const { items } = await list();
    const by = Object.fromEntries(items.map((p) => [p.slug, p]));
    expect(by["m-tee"]).toMatchObject({ isNew: true, isHot: false, soldOut: false });
    expect(by["w-tee"]).toMatchObject({ isNew: false, isHot: true });
    expect(by["u-tee"]!.soldOut).toBe(true);
    expect(by["m-tee"]!.variants).toEqual([
      { sku: "M-TEE-0", size: "M", color: "", maxQty: 3 },
      { sku: "M-TEE-1", size: "L", color: "", maxQty: 0 },
    ]);
    expect(by["m-shirt"]!.variants[0]!.maxQty).toBe(MAX_LINE_QTY); // never the real 20
  });

  it("category chips: only categories with products in the audience, same batch", async () => {
    expect((await list({ audience: "women", includeCategories: true })).categories).toEqual([{ name: "tees", slug: "tees" }]);
    expect((await list({ audience: "men", includeCategories: true })).categories!.map((c) => c.slug)).toEqual(["shirts", "tees"]); // same sort_order: by name
    expect((await list({ audience: "men" })).categories).toBeUndefined();
  });

  it("parses the URL query, never failing", () => {
    const q = (s: string) => parseListingQuery(new URLSearchParams(s));
    expect(q("")).toEqual({ min: undefined, max: undefined, stock: "all", sort: "newest", page: 1, sale: false });
    expect(q("sale=1").sale).toBe(true);
    expect(q("sale=yes").sale).toBe(false);
    expect(q("min=500&max=&stock=in&sort=price_asc&page=2")).toEqual({ min: 500, max: undefined, stock: "in", sort: "price_asc", page: 2, sale: false });
    expect(q("stock=in&stock=out").stock).toBe("all");
    expect(q("min=abc&sort=bogus&page=-3&stock=x")).toEqual({ min: undefined, max: undefined, stock: "all", sort: "newest", page: 1, sale: false });
  });

  it("sale filter: only compare-at price above the price", async () => {
    const all = await list();
    const [a, b] = all.items;
    await db.prepare("UPDATE products SET compare_at_price = price + 100 WHERE id = ?").bind(a!.id).run();
    await db.prepare("UPDATE products SET compare_at_price = price WHERE id = ?").bind(b!.id).run(); // not a discount
    const r = await list({ onSale: true });
    expect(r.items.map((p) => p.id)).toEqual([a!.id]);
    expect(r.total).toBe(1);
    await db.prepare("UPDATE products SET compare_at_price = NULL WHERE id IN (?, ?)").bind(a!.id, b!.id).run();
  });

  it("empty listing", async () => {
    const r = await list({ audience: "women", categorySlug: "shirts" });
    expect(r).toMatchObject({ items: [], total: 0, priceRange: null, pageCount: 0 });
  });

  it("updateProduct keeps is_hot unless it is sent", async () => {
    const base = {
      slug: "w-tee", name: "W-TEE", audience: "women", categoryId: cats.tees, price: 700, status: "active",
      variants: [{ sku: "W-TEE-0", size: "M", stock: 2 }],
    };
    await updateProduct(db, ids["w-tee"]!, productInput.parse(base), me);
    expect((await list()).items.find((p) => p.slug === "w-tee")!.isHot).toBe(true);
    await updateProduct(db, ids["w-tee"]!, productInput.parse({ ...base, isHot: false }), me);
    expect((await list()).items.find((p) => p.slug === "w-tee")!.isHot).toBe(false);
  });
});

describe("in_stock trigger", () => {
  const inStock = async (slug: string) =>
    (await db.prepare("SELECT in_stock FROM products WHERE slug = ?").bind(slug).first<{ in_stock: number }>())!.in_stock;
  const setStock = (sku: string, n: number) => db.prepare("UPDATE product_variants SET stock = ? WHERE sku = ?").bind(n, sku).run();

  it("follows variant stock", async () => {
    expect(await inStock("u-tee")).toBe(0);
    await setStock("U-TEE-1", 4);
    expect(await inStock("u-tee")).toBe(1);
    await setStock("U-TEE-0", 1);
    await setStock("U-TEE-1", 0);
    expect(await inStock("u-tee")).toBe(1); // another variant still has stock
    await setStock("U-TEE-0", 0);
    expect(await inStock("u-tee")).toBe(0);
  });
});

describe("listing query plans", () => {
  const plan = async (sql: string, params: (string | number)[]) =>
    (await db.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...params).all<{ detail: string }>()).results.map((r) => r.detail);

  const cases: ListProductsInput[] = [
    {},
    { audience: "men" },
    { audience: "men", categorySlug: "tees" },
    { audience: "women", minPrice: 500, maxPrice: 1000, stock: "in", sort: "price_asc" },
    { audience: "men", sort: "popular" },
    { categorySlug: "tees", sort: "name_asc", stock: "out" },
    { onSale: true, sort: "popular" },
    { audience: "men", onSale: true, stock: "in" },
  ];

  it.each(cases)("no full scan of products: %j", async (input) => {
    const q = listingQueries(input);
    for (const { sql, params } of [q.items, q.totals, q.categories]) {
      const details = await plan(sql, params);
      const productScans = details.filter((d) => /^SCAN p\b/.test(d) && !/USING (COVERING )?INDEX/.test(d));
      expect(productScans, details.join("\n")).toEqual([]);
    }
  });
});

describe("size charts", () => {
  it("create, get, update, attach to many, delete detaches", async () => {
    const input = sizeChartInput.parse({
      name: "Drop shoulder tee",
      note: "Model is 5'10, wears L",
      rows: { columns: ["Size", "Chest", "Length"], rows: [["M", "42", "28"], ["L", "44", "29"]] },
    });
    const c = await createSizeChart(db, input, me);
    expect(c.ok).toBe(true);
    const id = (c as { id: number }).id;
    expect(await getSizeChart(db, id)).toEqual({ id, name: "Drop shoulder tee", imageKey: null, note: input.note, rows: input.rows });

    await updateSizeChart(db, id, sizeChartInput.parse({ name: "Tee", note: "Runs small" }), me);
    expect(await getSizeChart(db, id)).toMatchObject({ name: "Tee", rows: null });

    const attach = await attachSizeChart(db, { chartId: id, productIds: [ids["m-tee"]!, ids["w-tee"]!, 9999] }, me);
    expect(attach).toEqual({ ok: true, updated: 2 });
    expect((await list()).items.filter((p) => p.sizeChartId === id).map((p) => p.slug).sort()).toEqual(["m-tee", "w-tee"]);

    expect(await attachSizeChart(db, { chartId: null, productIds: [ids["w-tee"]!] }, me)).toEqual({ ok: true, updated: 1 });
    expect(await attachSizeChart(db, { chartId: 9999, productIds: [ids["w-tee"]!] }, me)).toEqual({ ok: false, error: "not_found" });

    await deleteSizeChart(db, id, me);
    expect(await getSizeChart(db, id)).toBeNull();
    expect((await list()).items.every((p) => p.sizeChartId === null)).toBe(true);

    const logs = await db.prepare("SELECT action FROM activity_logs WHERE action LIKE 'size_chart.%' ORDER BY id").all<{ action: string }>();
    expect(logs.results.map((l) => l.action)).toEqual([
      "size_chart.create", "size_chart.update", "size_chart.attach", "size_chart.detach", "size_chart.delete",
    ]);
  });

  it("validates the table shape and needs some content", () => {
    expect(sizeChartInput.safeParse({ name: "x" }).success).toBe(false);
    expect(sizeChartInput.safeParse({ name: "x", rows: { columns: ["Size", "Chest"], rows: [["M"]] } }).success).toBe(false);
  });
});
