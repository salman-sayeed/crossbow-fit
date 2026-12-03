// Store search against a real local D1 (fresh temp database per run).

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { productInput } from "../schema/index.ts";
import { upsertCategory } from "./categories.ts";
import type { Database } from "./client.ts";
import { archiveProduct, createProduct, searchActiveProducts, searchTerms, updateProduct } from "./products.ts";
import { type TestDb, createTestDb, insertTestAdmin } from "./test-db.ts";

let t: TestDb;
let db: Database;
let categoryId: number;
const me = { id: 1 };

const product = (slug: string, name: string, extra: Record<string, unknown> = {}) =>
  productInput.parse({
    slug,
    name,
    audience: "unisex",
    categoryId,
    price: 900,
    status: "active",
    variants: [{ sku: slug.toUpperCase(), size: "M", stock: 5 }],
    ...extra,
  });

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  await insertTestAdmin(db);
  const cat = await upsertCategory(db, { name: "Clothing", slug: "clothing", sortOrder: 0, active: true }, me);
  if (!cat.ok) throw new Error("category");
  categoryId = cat.category.id;
  for (const [slug, name] of [
    ["classic-tee", "Classic Tee (Black)"],
    ["retro-polo", "Retro Polo-Shirt"],
    ["mens-cap", "Men's Cap"],
  ] as const) {
    const r = await createProduct(db, product(slug, name), me);
    if (!r.ok) throw new Error(slug);
  }
}, 60_000);

afterAll(async () => {
  await t?.dispose();
});

const names = async (q: string) => (await searchActiveProducts(db, q)).map((r) => r.name);

describe("searchTerms", () => {
  it("lowercases, splits on punctuation, drops apostrophes, dedupes", () => {
    expect(searchTerms("Men's Polo-Shirt (Black) black")).toEqual(["mens", "polo", "shirt", "black"]);
    expect(searchTerms("  ")).toEqual([]);
  });
});

describe("searchActiveProducts", () => {
  it("matches the start of any word in the name", async () => {
    expect(await names("cla")).toEqual(["Classic Tee (Black)"]);
    expect(await names("TEE")).toEqual(["Classic Tee (Black)"]);
    expect(await names("shirt")).toEqual(["Retro Polo-Shirt"]);
    expect(await names("mens")).toEqual(["Men's Cap"]);
    expect(await names("xyz")).toEqual([]);
  });

  it("needs every word", async () => {
    expect(await names("tee black")).toEqual(["Classic Tee (Black)"]);
    expect(await names("tee red")).toEqual([]);
  });

  it("treats % and _ as plain text", async () => {
    expect(await names("tee %")).toEqual(["Classic Tee (Black)"]); // "%" is not a word
    expect(await names("tee _")).toEqual(["Classic Tee (Black)"]);
  });

  it("follows renames and hides archived products", async () => {
    const row = await db.prepare("SELECT id FROM products WHERE slug = 'retro-polo'").first<{ id: number }>();
    await updateProduct(db, row!.id, product("retro-polo", "Vintage Polo"), me);
    expect(await names("retro")).toEqual([]);
    expect(await names("vint")).toEqual(["Vintage Polo"]);
    await archiveProduct(db, row!.id, me);
    expect(await names("vint")).toEqual([]);
  });

  it("uses the index, not a table scan", async () => {
    const { results } = await db
      .prepare("EXPLAIN QUERY PLAN SELECT product_id FROM product_search_terms WHERE term >= ? AND term < ?")
      .bind("te", "te￿")
      .all<{ detail: string }>();
    expect(results.map((r) => r.detail).join(" ")).toMatch(/SEARCH product_search_terms USING PRIMARY KEY/);
  });
});
