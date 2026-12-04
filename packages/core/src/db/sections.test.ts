// Landing page category cards (section_categories) against a real local D1.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { categoryInput, productInput, sectionCardsInput } from "../schema/index.ts";
import { deleteCategory, getCategoryDeleteImpact, isDeletedCategorySlug, upsertCategory } from "./categories.ts";
import type { Database } from "./client.ts";
import { createProduct, listProducts } from "./products.ts";
import { getSectionCards, listSectionCards, removeSectionCard, setSectionCards } from "./sections.ts";
import { type TestDb, createTestDb, insertTestAdmin } from "./test-db.ts";

let t: TestDb;
let db: Database;
const me = { id: 1 };
const cat: Record<string, number> = {};

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  await insertTestAdmin(db);
  for (const [slug, active] of [["shirts", true], ["pants", true], ["caps", true], ["bags", true], ["old", false]] as const) {
    const r = await upsertCategory(db, { name: slug.toUpperCase(), slug, sortOrder: 0, active }, me);
    if (!r.ok) throw new Error(slug);
    cat[slug] = r.category.id;
  }
  const add = async (slug: string, audience: string, category: string, stock = 3) => {
    const r = await createProduct(
      db,
      productInput.parse({
        slug, name: slug, audience, categoryId: cat[category], price: 500, status: "active",
        images: [{ key: `dev/${slug}.webp`, alt: slug }],
        variants: [{ sku: slug.toUpperCase(), size: "M", stock }],
      }),
      me,
    );
    if (!r.ok) throw new Error(slug);
  };
  await add("m-shirt", "men", "shirts");
  await add("u-shirt-sold-out", "unisex", "shirts", 0);
  await add("w-pant", "women", "pants");
  await add("cap", "unisex", "caps");
  await add("bag", "unisex", "bags");
  await add("old-thing", "men", "old");
}, 60_000);

afterAll(async () => {
  await t?.dispose();
});

const save = (section: string, cards: { categoryId: number; imageKey?: string | null }[]) =>
  setSectionCards(db, sectionCardsInput.parse({ section, cards }), me);

describe("section cards", () => {
  it("saves order and images, replaces the whole list, and logs it", async () => {
    expect(await save("men", [{ categoryId: cat.pants! }, { categoryId: cat.shirts!, imageKey: "dev/hero.webp" }, { categoryId: cat.old! }])).toEqual({ ok: true, count: 3 });
    // Store: pants has no men/unisex product and "old" is inactive, so only shirts shows.
    expect(await getSectionCards(db, "men")).toEqual([{ name: "SHIRTS", slug: "shirts", image: { key: "dev/hero.webp", alt: "SHIRTS" } }]);
    // Admin sees all three, in order, with why they're hidden.
    expect((await listSectionCards(db, "men")).map((c) => [c.slug, c.hasProducts, c.categoryActive])).toEqual([
      ["pants", false, true],
      ["shirts", true, true],
      ["old", true, false],
    ]);

    await save("men", [{ categoryId: cat.shirts! }]); // remove two, drop the image
    expect(await listSectionCards(db, "men")).toHaveLength(1);
    // No image of its own: the newest in-stock product photo of that category.
    expect((await getSectionCards(db, "men"))[0]!.image).toEqual({ key: "dev/m-shirt.webp", alt: "m-shirt" });

    const logs = await db.prepare("SELECT target FROM activity_logs WHERE action = 'section.cards'").all<{ target: string }>();
    expect(logs.results.map((l) => l.target)).toEqual(["section:men", "section:men"]);
  });

  it("sections are independent; empty is allowed", async () => {
    await save("women", [{ categoryId: cat.pants! }, { categoryId: cat.shirts! }]);
    expect((await getSectionCards(db, "women")).map((c) => c.slug)).toEqual(["pants", "shirts"]);
    expect((await getSectionCards(db, "men")).map((c) => c.slug)).toEqual(["shirts"]);
    await save("women", []);
    expect(await getSectionCards(db, "women")).toEqual([]);
  });

  it("Remove deletes one card for good (survives a reload), leaves the others and other sections, and logs it", async () => {
    await save("men", [{ categoryId: cat.pants! }, { categoryId: cat.shirts!, imageKey: "dev/hero.webp" }]);
    await save("women", [{ categoryId: cat.shirts! }]); // same category on another page
    expect(await removeSectionCard(db, { section: "men", categoryId: cat.pants! }, me)).toEqual({ ok: true });
    // A fresh read (= the admin page after reload) no longer has it.
    expect((await listSectionCards(db, "men")).map((c) => [c.slug, c.imageKey])).toEqual([["shirts", "dev/hero.webp"]]);
    expect((await listSectionCards(db, "women")).map((c) => c.slug)).toEqual(["shirts"]);
    expect(await removeSectionCard(db, { section: "men", categoryId: cat.pants! }, me)).toEqual({ ok: false, error: "not_found" });
    const log = await db
      .prepare("SELECT before FROM activity_logs WHERE action = 'section.cards' ORDER BY id DESC LIMIT 1")
      .first<{ before: string }>();
    expect(JSON.parse(log!.before)).toEqual({ removed: { categoryId: cat.pants!, imageKey: null } });
    await save("men", [{ categoryId: cat.shirts! }]); // back to what the next tests expect
    await save("women", []);
  });

  it("rejects unknown categories, duplicates, bad image keys and the reserved slug", async () => {
    expect(await save("men", [{ categoryId: 9999 }])).toEqual({ ok: false, error: "category_not_found" });
    expect(sectionCardsInput.safeParse({ section: "men", cards: [{ categoryId: 1 }, { categoryId: 1 }] }).success).toBe(false);
    expect(sectionCardsInput.safeParse({ section: "men", cards: [{ categoryId: 1, imageKey: "../etc" }] }).success).toBe(false);
    expect(sectionCardsInput.safeParse({ section: "kids", cards: [] }).success).toBe(false);
    expect(sectionCardsInput.parse({ section: "men", cards: [{ categoryId: 1, imageKey: "" }] }).cards[0]!.imageKey).toBeNull();
    expect(categoryInput.safeParse({ name: "All", slug: "all" }).success).toBe(false);
  });

  it("accessories: the listing and its categories are only the section's categories", async () => {
    await save("accessories", [{ categoryId: cat.caps! }, { categoryId: cat.bags! }]);
    const r = await listProducts(db, { onlySection: "accessories", includeCategories: true });
    expect(r.items.map((p) => p.slug).sort()).toEqual(["bag", "cap"]);
    expect(r.categories!.map((c) => c.slug).sort()).toEqual(["bags", "caps"]);
    expect((await listProducts(db, { onlySection: "accessories", categorySlug: "caps" })).items.map((p) => p.slug)).toEqual(["cap"]);
    expect((await listProducts(db, { onlySection: "accessories", categorySlug: "shirts" })).items).toEqual([]);
  });

  it("uses indexes, not table scans", async () => {
    const plan = async (sql: string, ...params: (string | number)[]) =>
      (await db.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...params).all<{ detail: string }>()).results.map((r) => r.detail).join("\n");
    // The same statement cardRows() runs (men: 2 audiences; accessories: all 3).
    for (const audiences of [["men", "unisex"], ["men", "women", "unisex"]]) {
      const cards = await plan(
        `SELECT sc.category_id, (SELECT p.images FROM products p INDEXED BY products_listing
           WHERE p.status = 'active' AND p.audience IN (${audiences.map(() => "?").join(", ")})
           AND p.category_id = sc.category_id ORDER BY p.in_stock DESC, p.created_at DESC LIMIT 1)
         FROM section_categories sc JOIN categories c ON c.id = sc.category_id WHERE sc.section = ? ORDER BY sc.sort_order`,
        ...audiences, "men",
      );
      expect(cards).toMatch(/SEARCH sc USING PRIMARY KEY \(section=\?\)/);
      expect(cards).toMatch(/SEARCH p USING INDEX products_listing \(status=\? AND audience=\? AND category_id=\?\)/);
      expect(cards).not.toMatch(/^SCAN (p|sc)\b/m);
    }
  });
});

describe("delete category", () => {
  it("needs the name and a target while it has products, then moves, cleans up and logs in one go", async () => {
    await save("unisex", [{ categoryId: cat.bags!, imageKey: "dev/bag.webp" }, { categoryId: cat.caps! }]);
    await db.prepare("UPDATE categories SET show_on_home = 1 WHERE id = ?").bind(cat.bags!).run();
    expect(await getCategoryDeleteImpact(db, cat.bags!)).toMatchObject({
      products: 1,
      onHome: true,
      sectionCards: expect.arrayContaining([{ section: "unisex", imageKey: "dev/bag.webp" }, { section: "accessories", imageKey: null }]),
    });

    expect(await deleteCategory(db, cat.bags!, { moveTo: null, confirmName: "BAGS" }, me)).toEqual({ ok: false, error: "needs_target" });
    expect(await deleteCategory(db, cat.bags!, { moveTo: cat.caps!, confirmName: "bags" }, me)).toEqual({ ok: false, error: "name_mismatch" });
    expect(await deleteCategory(db, cat.bags!, { moveTo: cat.bags!, confirmName: "BAGS" }, me)).toEqual({ ok: false, error: "bad_target" });
    expect(await deleteCategory(db, cat.bags!, { moveTo: cat.caps!, confirmName: "BAGS" }, me)).toEqual({ ok: true, moved: 1 });

    expect(await getCategoryDeleteImpact(db, cat.bags!)).toBeNull();
    expect((await listProducts(db, { categorySlug: "caps" })).items.map((p) => p.slug).sort()).toEqual(["bag", "cap"]);
    expect((await listSectionCards(db, "unisex")).map((c) => c.slug)).toEqual(["caps"]);
    expect(await isDeletedCategorySlug(db, "bags")).toBe(true);
    expect(await isDeletedCategorySlug(db, "caps")).toBe(false);
    const log = await db.prepare("SELECT target, after FROM activity_logs WHERE action = 'category.delete'").first<{ target: string; after: string }>();
    expect(log).toEqual({ target: "category:bags", after: JSON.stringify({ movedTo: "caps" }) });
  });

  it("deletes an empty category with a simple confirm; counts and cards use indexes", async () => {
    const r = await upsertCategory(db, { name: "Empty", slug: "empty", sortOrder: 0, active: true }, me);
    if (!r.ok) throw new Error("setup");
    expect(await deleteCategory(db, r.category.id, { moveTo: null, confirmName: "Empty" }, me)).toEqual({ ok: true, moved: 0 });

    const plan = async (sql: string, ...params: (string | number)[]) =>
      (await db.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...params).all<{ detail: string }>()).results.map((x) => x.detail).join("\n");
    expect(await plan("SELECT COUNT(*) FROM products WHERE category_id = ?", 1)).toMatch(/USING COVERING INDEX products_category/);
    expect(await plan("SELECT section FROM section_categories WHERE section IN ('men','women','unisex','accessories') AND category_id = ?", 1)).toMatch(/USING PRIMARY KEY/);
  });
});
