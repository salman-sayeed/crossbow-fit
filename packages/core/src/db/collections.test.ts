// Collections + header menu (nav_items) against a real local D1.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { currentNavHrefs } from "../navigation.ts";
import { categoryInput, collectionInput, navItemInput, productInput } from "../schema/index.ts";
import { upsertCategory } from "./categories.ts";
import type { Database } from "./client.ts";
import {
  collectionListingInput,
  createCollection,
  deleteCollection,
  getCollection,
  getCollectionBySlug,
  getCollectionDeleteImpact,
  listCollections,
  setCollectionProducts,
  updateCollection,
} from "./collections.ts";
import { createNavItem, getStoreNav, listNavItems, reorderNavItems, setNavItemVisible } from "./navigation.ts";
import { createProduct, listProducts, listingQueries } from "./products.ts";
import { type TestDb, createTestDb, insertTestAdmin } from "./test-db.ts";

let t: TestDb;
let db: Database;
const me = { id: 1 };
const ids: Record<string, number> = {};
let tees = 0;

const PAST = "2026-01-01T00:00:00.000Z";
const FUTURE = "2099-01-01T00:00:00.000Z";

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  await insertTestAdmin(db);
  const c = await upsertCategory(db, categoryInput.parse({ name: "Tees", slug: "tees" }), me);
  if (!c.ok) throw new Error("category");
  tees = c.category.id;
  for (const [slug, audience, price, stock] of [
    ["a", "men", 500, 3],
    ["b", "women", 900, 0],
    ["c", "unisex", 700, 2],
    ["d", "men", 300, 1],
  ] as const) {
    const r = await createProduct(
      db,
      productInput.parse({ slug, name: slug, audience, categoryId: tees, price, status: "active", variants: [{ sku: slug.toUpperCase(), size: "M", stock }] }),
      me,
    );
    if (!r.ok) throw new Error(slug);
    ids[slug] = r.id;
  }
}, 60_000);

afterAll(async () => {
  await t?.dispose();
});

const eid = (over: Record<string, unknown> = {}) =>
  collectionInput.parse({ name: "EID 27", slug: "eid-27", source: "manual", startsAt: PAST, endsAt: FUTURE, description: "<p>Eid <script>x</script>drop</p>", ...over });

describe("collections", () => {
  let id = 0;

  it("manual: create, pick 3 products in order, featured order puts sold-out last", async () => {
    const r = await createCollection(db, eid(), me);
    expect(r.ok).toBe(true);
    id = (r as { id: number }).id;
    expect(await createCollection(db, eid(), me)).toEqual({ ok: false, error: "slug_taken" });

    expect(await setCollectionProducts(db, id, { productIds: [ids.b!, ids.d!, ids.a!] }, me)).toEqual({ ok: true, count: 3 });
    expect(await setCollectionProducts(db, id, { productIds: [99_999] }, me)).toEqual({ ok: false, error: "bad_product" });

    const c = await getCollectionBySlug(db, "eid-27");
    expect(c?.description).toBe("<p>Eid drop</p>"); // sanitized
    const featured = await listProducts(db, { ...collectionListingInput(c!), sort: "featured" });
    expect(featured.items.map((p) => p.slug)).toEqual(["d", "a", "b"]); // b is sold out → last
    const cheap = await listProducts(db, { ...collectionListingInput(c!), sort: "price_asc" });
    expect(cheap.items.map((p) => p.slug)).toEqual(["d", "a", "b"]);
    expect(cheap.total).toBe(3);

    const admin = await getCollection(db, id);
    expect(admin?.products.map((p) => p.id)).toEqual([ids.b, ids.d, ids.a]);
    expect(admin?.status).toBe("live");
  });

  it("filter: section + category, count, status from dates", async () => {
    const r = await createCollection(db, eid({ name: "Men tees", slug: "men-tees", source: "filter", filterSection: "men", filterCategoryId: tees, startsAt: FUTURE, endsAt: null }), me);
    const fid = (r as { id: number }).id;
    const list = await listCollections(db);
    const men = list.find((c) => c.id === fid)!;
    expect(men).toMatchObject({ status: "scheduled", productCount: 3, sortMode: "newest" }); // a, c (unisex), d
    expect(list.find((c) => c.id === id)).toMatchObject({ status: "live", productCount: 3 });

    await updateCollection(db, fid, eid({ name: "Men tees", slug: "men-tees", source: "filter", filterSection: "men", endsAt: PAST, startsAt: null }), me);
    expect((await listCollections(db)).find((c) => c.id === fid)?.status).toBe("ended");
  });

  it("collection listings use indexes, not a scan of products", async () => {
    for (const input of [
      { collectionId: 1, sort: "featured" as const },
      { audience: "men" as const, categoryId: tees },
      { onlySection: "accessories" as const, categoryId: tees },
    ]) {
      const q = listingQueries(input);
      for (const { sql, params } of [q.items, q.totals]) {
        const details = (await db.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...params).all<{ detail: string }>()).results.map((r) => r.detail);
        expect(details.filter((d) => /^SCAN (p|cp)\b/.test(d) && !/USING (COVERING )?INDEX/.test(d)), details.join("\n")).toEqual([]);
      }
    }
  });

  it("delete warns about and removes menu items, switches off hero slides", async () => {
    const c = await createCollection(db, eid({ name: "Gone", slug: "gone" }), me);
    const cid = (c as { id: number }).id;
    await createNavItem(db, navItemInput.parse({ label: "Gone", linkType: "collection", target: String(cid) }), me);
    await db
      .prepare("INSERT INTO hero_slides (desktop_image_key, mobile_image_key, link, alt, sort_order, active, created_at) VALUES ('d', 'm', '/collections/gone?x=1', 'Gone slide', 0, 1, ?)")
      .bind(PAST)
      .run();
    const impact = await getCollectionDeleteImpact(db, cid);
    expect(impact).toMatchObject({ name: "Gone", navItems: [{ label: "Gone" }], heroSlides: [{ alt: "Gone slide" }] });

    expect((await deleteCollection(db, cid, me)).ok).toBe(true);
    expect(await getCollectionBySlug(db, "gone")).toBeNull();
    expect((await listNavItems(db)).some((n) => n.label === "Gone")).toBe(false);
    expect(await db.prepare("SELECT active FROM hero_slides WHERE alt = 'Gone slide'").first("active")).toBe(0);
    const log = await db.prepare("SELECT action FROM activity_logs WHERE target = ?").bind(`collection:${cid}`).all<{ action: string }>();
    expect(log.results.map((r) => r.action)).toEqual(["collection.create", "collection.delete"]);
  });
});

describe("header menu", () => {
  it("is seeded with the four sections", async () => {
    expect((await listNavItems(db)).slice(0, 4).map((n) => [n.label, n.href])).toEqual([
      ["Men", "/men"],
      ["Women", "/women"],
      ["Unisex", "/unisex"],
      ["Accessories", "/accessories"],
    ]);
  });

  it("store shows only visible items in their dates whose collection is live", async () => {
    const live = await getCollectionBySlug(db, "eid-27");
    const add = (over: Record<string, unknown>) => createNavItem(db, navItemInput.parse({ label: "X", linkType: "page", target: "sale", ...over }), me);
    await add({ label: "EID 27", linkType: "collection", target: String(live!.id), highlight: "badge_new", showDesktop: true, showMobile: true });
    await add({ label: "Later", startsAt: FUTURE });
    await add({ label: "Ended col", linkType: "collection", target: String((await getCollectionBySlug(db, "men-tees"))!.id) });
    const hidden = await add({ label: "Hidden" });
    await setNavItemVisible(db, (hidden as { id: number }).id, false, me);

    const nav = await getStoreNav(db);
    expect(nav.map((n) => n.label)).toEqual(["Men", "Women", "Unisex", "Accessories", "EID 27"]);
    expect(nav[4]).toEqual({ label: "EID 27", href: "/collections/eid-27", highlight: "badge_new", desktop: true, mobile: true, external: false });

    // Collection ends → the item disappears.
    await updateCollection(db, live!.id, eid({ startsAt: PAST, endsAt: "2026-02-01T00:00:00.000Z" }), me);
    expect((await getStoreNav(db)).map((n) => n.label)).not.toContain("EID 27");
    expect((await listNavItems(db)).find((n) => n.label === "EID 27")?.targetProblem).toBe("Collection has ended");
  });

  it("rejects bad targets and reorders", async () => {
    expect(navItemInput.safeParse({ label: "Bad", linkType: "custom", target: "javascript:alert(1)" }).success).toBe(false);
    expect(navItemInput.safeParse({ label: "Bad", linkType: "custom", target: "http://x.com" }).success).toBe(false);
    expect(navItemInput.safeParse({ label: "Way too long a label", linkType: "page", target: "sale" }).success).toBe(false);
    expect(await createNavItem(db, navItemInput.parse({ label: "Gone", linkType: "category", target: "9999" }), me)).toEqual({ ok: false, error: "bad_target" });

    const order = (await listNavItems(db)).map((n) => n.id).reverse();
    expect(await reorderNavItems(db, order, me)).toEqual({ ok: true });
    expect((await listNavItems(db)).map((n) => n.id)).toEqual(order);
    expect(await reorderNavItems(db, order.slice(1), me)).toEqual({ ok: false, error: "mismatch" });
  });

  it("marks the current link for every link type", () => {
    const hrefs = ["/", "/men", "/shop", "/shop?sale=1", "/collections/eid-27", "https://fb.com/x"];
    const cur = (u: string) => [...currentNavHrefs(hrefs, new URL(u, "https://crossbowfit.studio"))];
    expect(cur("/men/all")).toEqual(["/men"]);
    expect(cur("/shop?sale=1&sort=popular")).toEqual(["/shop?sale=1"]);
    expect(cur("/shop/tees")).toEqual(["/shop"]);
    expect(cur("/collections/eid-27")).toEqual(["/collections/eid-27"]);
    expect(cur("/")).toEqual(["/"]);
    expect(cur("/about")).toEqual([]);
  });
});
