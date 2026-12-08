import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { productInput } from "../schema/index.ts";
import { duplicateProduct, getAdminProduct, listAdminProducts, listColorGroups, setProductHot, updateStock } from "./catalog.ts";
import { upsertCategory } from "./categories.ts";
import type { Database } from "./client.ts";
import { createProduct, updateProduct } from "./products.ts";
import { type TestDb, createTestDb, insertTestAdmin } from "./test-db.ts";

let t: TestDb;
let db: Database;
const me = { id: 1 };
let id = 0;
const base = (over: Record<string, unknown> = {}) =>
  productInput.parse({
    slug: "cat-tee", name: "Catalog Tee", audience: "men", categoryId: 1, price: 500,
    variants: [{ sku: "CAT-M", size: "M", stock: 5 }, { sku: "CAT-L", size: "L", stock: 3 }], ...over,
  });

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  await insertTestAdmin(db);
  await upsertCategory(db, { name: "Tees", slug: "tees", sortOrder: 0, active: true }, me);
  const r = await createProduct(db, base({ metaTitle: "Best tee", sizeChartId: null }), me);
  if (!r.ok) throw new Error(r.error);
  id = r.id;
}, 60_000);
afterAll(() => t?.dispose());

describe("admin catalog", () => {
  it("lists and searches by name word or SKU", async () => {
    expect((await listAdminProducts(db, { q: "catal" })).products.map((p) => p.id)).toEqual([id]);
    expect((await listAdminProducts(db, { q: "cat-l" })).products[0]).toMatchObject({ id, stockTotal: 8, variantCount: 2 });
    expect((await listAdminProducts(db, { q: "nothing" })).products).toEqual([]);
  });

  it("keeps stock on product save, updates it only through updateStock with the seen value", async () => {
    await updateProduct(db, id, base({ metaTitle: "Best tee", variants: [{ sku: "CAT-M", size: "M", stock: 99 }] }), me);
    let p = await getAdminProduct(db, id);
    expect(p!.variants.map((v) => [v.sku, v.stock])).toEqual([["CAT-M", 5]]); // CAT-L removed (unused), stock kept
    expect(p!.metaTitle).toBe("Best tee");
    const v = p!.variants[0]!;
    expect(await updateStock(db, id, { lines: [{ variantId: v.id, from: 4, to: 10 }] }, me)).toEqual({ ok: false, error: "conflict" });
    expect(await updateStock(db, id, { lines: [{ variantId: v.id, from: 5, to: 15 }] }, me)).toEqual({ ok: true });
    p = await getAdminProduct(db, id);
    expect(p!.variants[0]!.stock).toBe(15);
  });

  it("toggles hot and duplicates into the same colour group", async () => {
    expect(await setProductHot(db, id, true, me)).toEqual({ ok: true });
    expect((await getAdminProduct(db, id))!.isHot).toBe(true);
    const d = await duplicateProduct(db, id, me);
    expect(d.ok).toBe(true);
    const copy = await getAdminProduct(db, (d as { id: number }).id);
    expect(copy).toMatchObject({ status: "draft", groupKey: "cat-tee", images: [] });
    expect(copy!.variants[0]!.stock).toBe(0);
    expect(copy!.siblings.map((s) => s.id)).toEqual([id]);
    expect(await listColorGroups(db)).toEqual([{ key: "cat-tee", names: expect.any(String) }]);
  });
});
