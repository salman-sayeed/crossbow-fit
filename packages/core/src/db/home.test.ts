// Home page data (getHomePage), hero slides and the category row against a real local D1.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SETTINGS_TABS, collectionInput, heroSlideInput, homeCategoriesInput, homeSectionInput, productInput, sectionCardsInput } from "../schema/index.ts";
import { upsertCategory } from "./categories.ts";
import type { Database } from "./client.ts";
import {
  createHeroSlide,
  deleteHeroSlide,
  type HomeCategory,
  type HomePage,
  getHomePage,
  homeProductQueries,
  homeQueries,
  listHeroSlides,
  reorderHeroSlides,
  setHomeCategories,
  updateHeroSlide,
} from "./home.ts";
import { type ListedProduct, createProduct, listingQueries } from "./products.ts";
import { createCollection, setCollectionProducts } from "./collections.ts";
import { createHomeSection, deleteHomeSection, listHomeSections, reorderHomeSections, updateHomeSection } from "./homeSections.ts";
import { getSectionCards, setSectionCards } from "./sections.ts";
import { getLastChanges, updateSettings } from "./settings.ts";
import { type TestDb, createTestDb, insertTestAdmin } from "./test-db.ts";

type Products = Extract<HomePage["sections"][number], { type: "products" }>;
const named = (home: HomePage, title: string) => home.sections.find((x) => "title" in x && x.title === title);
const slugs = (home: HomePage, title: string) => (named(home, title) as Products | undefined)?.products.map((p) => p.slug) ?? [];
/** Shown sections by title (hero and the category row left out: earlier tests add slides and a category row). */
const ids = (home: HomePage) => home.sections.filter((x) => x.type !== "hero" && x.type !== "category_row").map((x) => ("title" in x && x.title ? x.title : x.type));
const categoriesOf = (home: HomePage) => (home.sections.find((x) => x.type === "category_row") as { categories: HomeCategory[] } | undefined)?.categories ?? [];
/** The section row of a type (first one). */
const rowOf = async (type: string) => (await listHomeSections(db)).find((x) => x.type === type)!;
/** Save a section's config/title changes (the rest kept). */
async function edit(type: string, change: { title?: string; visible?: boolean; config?: Record<string, unknown>; startsAt?: string | null; endsAt?: string | null }) {
  const r = await rowOf(type);
  const input = homeSectionInput.parse({ type, title: r.title, subtitle: r.subtitle, visible: r.visible, startsAt: r.startsAt, endsAt: r.endsAt, ...change, config: { ...r.config, ...change.config } });
  const res = await updateHomeSection(db, r.id, input, me);
  if (!res.ok) throw new Error(res.error);
}

let t: TestDb;
let db: Database;
const me = { id: 1 };
const NOW = new Date("2026-06-01T00:00:00Z");
const cat: Record<string, number> = {};

const slide = (n: number, extra: Record<string, unknown> = {}) =>
  heroSlideInput.parse({ desktopImageKey: `dev/h${n}-d.webp`, mobileImageKey: `dev/h${n}-m.webp`, link: "/men", alt: `Slide ${n}`, ...extra });

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  await insertTestAdmin(db);
  for (const slug of ["tees", "caps", "empty", "off"]) {
    const r = await upsertCategory(db, { name: slug.toUpperCase(), slug, sortOrder: 0, active: slug !== "off" }, me);
    if (!r.ok) throw new Error(slug);
    cat[slug] = r.category.id;
  }
  // 14 tees: p0 is oldest. Some sold, some hot, one sold out.
  for (let i = 0; i < 14; i++) {
    const r = await createProduct(
      db,
      productInput.parse({
        slug: `p${i}`, name: `P${i}`, audience: "unisex", categoryId: cat.tees, price: 500, status: "active",
        isHot: i === 2 || i === 3,
        images: [{ key: `dev/p${i}.webp`, alt: `P${i}` }],
        variants: [{ sku: `P${i}`, size: "M", stock: i === 13 ? 0 : 5 }],
      }),
      me,
    );
    if (!r.ok) throw new Error(`p${i}`);
    await db.prepare("UPDATE products SET created_at = ?, sold_count = ? WHERE slug = ?")
      .bind(new Date(Date.UTC(2026, 0, 1 + i)).toISOString(), i === 5 ? 9 : i === 7 ? 4 : i === 13 ? 50 : 0, `p${i}`).run();
  }
  const cap = await createProduct(
    db,
    productInput.parse({ slug: "cap", name: "Cap", audience: "unisex", categoryId: cat.off, price: 300, status: "active", variants: [{ sku: "CAP", size: "", stock: 9 }] }),
    me,
  );
  if (!cap.ok) throw new Error("cap");
}, 60_000);

afterAll(async () => {
  await t?.dispose();
});

describe("getHomePage", () => {
  it("new arrivals: 10, newest first, sold out last; best selling: sold, then hot, then newest", async () => {
    await updateSettings(db, { homeLayout: { avoidRepeats: false } }, me);
    const home = await getHomePage(db, { now: NOW });
    expect(slugs(home, "New arrivals")).toEqual(["p12", "p11", "p10", "p9", "p8", "p7", "p6", "p5", "p4", "p3"]);
    // p13 sold the most but is sold out: left out. Cap is in an inactive category.
    expect(slugs(home, "Best selling")).toEqual(["p5", "p7", "p3", "p2", "p12", "p11", "p10", "p9", "p8", "p6"]);
    expect(named(home, "New arrivals")).toMatchObject({ rows: { desktopRows: 2, phoneRows: 3 }, viewAllHref: "/shop?sort=newest" });
    expect(home.slides).toEqual([]);
    // No slides: no hero. Nothing on sale: left out. The brand band always shows.
    expect(ids(home)).toEqual(["New arrivals", "Best selling", "Made for the street. Sharp enough for the room."]);
    expect(home.sections.at(-1)).toMatchObject({ type: "text_band", href: "/about", buttonText: "Our story", tone: "dark" });
    await updateSettings(db, { homeLayout: { avoidRepeats: true } }, me);
    expect(home.heroSide).toBeNull();
    expect(home.heroInterval).toBe(5);
  });

  it("categories: only show_on_home, active, with products, in home order", async () => {
    const r = await setHomeCategories(
      db,
      homeCategoriesInput.parse({
        categories: [
          { categoryId: cat.tees, showOnHome: true, homeSortOrder: 2 },
          { categoryId: cat.empty, showOnHome: true, homeSortOrder: 1 },
          { categoryId: cat.off, showOnHome: true, homeSortOrder: 0 },
          { categoryId: cat.caps, showOnHome: false, homeSortOrder: 0 },
        ],
      }),
      me,
    );
    expect(r).toEqual({ ok: true });
    const home = await getHomePage(db, { now: NOW });
    expect(categoriesOf(home)).toEqual([{ name: "TEES", slug: "tees", image: { key: "dev/p12.webp", alt: "P12" } }]);
    const log = await db.prepare("SELECT action FROM activity_logs WHERE action = 'category.home'").all();
    expect(log.results).toHaveLength(1);
    expect(await setHomeCategories(db, homeCategoriesInput.parse({ categories: [{ categoryId: 999, showOnHome: true, homeSortOrder: 0 }] }), me))
      .toEqual({ ok: false, error: "category_not_found" });
  });

  it("category image: home image, else card image (unisex, men, women, accessories), else newest product", async () => {
    const tees = { name: "TEES", slug: "tees", sortOrder: 0, active: true, id: cat.tees! };
    const homeImage = async () => categoriesOf(await getHomePage(db, { now: NOW })).find((c) => c.slug === "tees")?.image;
    const cards = (section: string, imageKey: string | null) =>
      setSectionCards(db, sectionCardsInput.parse({ section, cards: [{ categoryId: cat.tees!, imageKey }] }), me);

    // Cards without an image don't count; unisex's image beats accessories' (section order).
    await cards("men", null);
    await cards("accessories", "categories/1/acc.webp");
    await cards("unisex", "categories/1/unisex.webp");
    expect(await homeImage()).toEqual({ key: "categories/1/unisex.webp", alt: "TEES" });
    // The landing page keeps its own card image, and falls back to the same chain.
    expect((await getSectionCards(db, "accessories"))[0]?.image?.key).toBe("categories/1/acc.webp");
    expect((await getSectionCards(db, "men"))[0]?.image?.key).toBe("categories/1/unisex.webp");
    // Unisex comes before men; men before women and accessories.
    await cards("men", "categories/1/men.webp");
    await cards("women", "categories/1/women.webp");
    expect((await homeImage())?.key).toBe("categories/1/unisex.webp");
    await cards("unisex", null);
    expect((await homeImage())?.key).toBe("categories/1/men.webp");
    await cards("men", null);
    expect((await homeImage())?.key).toBe("categories/1/women.webp");
    await cards("women", null);
    await cards("unisex", "categories/1/unisex.webp");

    expect((await upsertCategory(db, { ...tees, homeImageKey: "categories/1/home.webp" }, me)).ok).toBe(true);
    expect(await homeImage()).toEqual({ key: "categories/1/home.webp", alt: "TEES" });
    // Saving without homeImageKey keeps it; null removes it.
    await upsertCategory(db, tees, me);
    expect((await homeImage())?.key).toBe("categories/1/home.webp");
    await upsertCategory(db, { ...tees, homeImageKey: null }, me);
    expect((await homeImage())?.key).toBe("categories/1/unisex.webp");

    for (const s of ["men", "women", "unisex", "accessories"]) await setSectionCards(db, sectionCardsInput.parse({ section: s, cards: [] }), me);
    expect(await homeImage()).toEqual({ key: "dev/p12.webp", alt: "P12" });
  });

  it("slides: active, inside their dates, in order; side image and interval from settings", async () => {
    const a = await createHeroSlide(db, slide(1), me);
    const b = await createHeroSlide(db, slide(2, { startsAt: "2026-07-01T00:00:00Z" }), me);
    const c = await createHeroSlide(db, slide(3, { endsAt: "2026-05-01T00:00:00Z" }), me);
    const d = await createHeroSlide(db, slide(4, { active: false }), me);
    const e = await createHeroSlide(db, slide(5, { startsAt: "2026-05-01T00:00:00+06:00", endsAt: "2026-07-01T00:00:00Z" }), me);
    if (!a.ok || !b.ok || !c.ok || !d.ok || !e.ok) throw new Error("create");
    await updateSettings(db, { heroInterval: 7, heroSide: { imageKey: "dev/side.webp", link: "/women", alt: "Side" } }, me);

    const home = await getHomePage(db, { now: NOW });
    expect(home.slides.map((s) => s.alt)).toEqual(["Slide 1", "Slide 5"]);
    expect(home.heroSide).toEqual({ imageKey: "dev/side.webp", link: "/women", alt: "Side" });
    expect(home.heroInterval).toBe(7);

    expect(await reorderHeroSlides(db, [e.slide.id, d.slide.id, c.slide.id, b.slide.id, a.slide.id], me)).toEqual({ ok: true });
    expect((await getHomePage(db, { now: NOW })).slides.map((s) => s.alt)).toEqual(["Slide 5", "Slide 1"]);
    expect(await reorderHeroSlides(db, [a.slide.id], me)).toEqual({ ok: false, error: "list_changed" });
  });

  it("at most 5 active slides (code and trigger)", async () => {
    // 4 active from the test above; one more is fine, the sixth is refused.
    const f = await createHeroSlide(db, slide(6), me);
    expect(f.ok).toBe(true);
    expect(await createHeroSlide(db, slide(7), me)).toEqual({ ok: false, error: "too_many_active" });
    const inactive = (await listHeroSlides(db)).find((s) => !s.active)!;
    expect(await updateHeroSlide(db, inactive.id, slide(4, { active: true }), me)).toEqual({ ok: false, error: "too_many_active" });
    await expect(db.prepare("UPDATE hero_slides SET active = 1 WHERE id = ?").bind(inactive.id).run()).rejects.toThrow(/hero_slides_max_active/);
    // Inactive ones can still be added; deleting frees a place.
    expect((await createHeroSlide(db, slide(8, { active: false }), me)).ok).toBe(true);
    expect(await deleteHeroSlide(db, f.ok ? f.slide.id : 0, me)).toEqual({ ok: true });
    expect((await updateHeroSlide(db, inactive.id, slide(4, { active: true }), me)).ok).toBe(true);
    const actions = (await db.prepare("SELECT action FROM activity_logs WHERE action LIKE 'hero.%'").all<{ action: string }>()).results.map((r) => r.action);
    expect(new Set(actions)).toEqual(new Set(["hero.create", "hero.reorder", "hero.delete", "hero.update"]));
  });

  it("avoid repeats (default on): no product twice; a section left empty hides itself", async () => {
    // p4 50% off, p3 ~17% off, p13 sold out (never on sale on the home page), p0 10% off.
    for (const [slug, compare] of [["p4", 1000], ["p3", 600], ["p13", 1000], ["p0", 555]] as const)
      await db.prepare("UPDATE products SET compare_at_price = ? WHERE slug = ?").bind(compare, slug).run();
    let home = await getHomePage(db, { now: NOW });
    const all = home.sections.flatMap((x) => (x.type === "products" ? x.products.map((p) => p.slug) : []));
    expect(all.length).toBeGreaterThan(0);
    expect(new Set(all).size).toBe(all.length);
    expect(slugs(home, "New arrivals")).toHaveLength(10);
    // p4 and p3 are in New arrivals, p0 fills up Best selling: On sale is left empty and hides itself.
    expect(slugs(home, "Best selling")).toContain("p0");
    expect(named(home, "On sale")).toBeUndefined();

    // Repeats allowed: biggest % off first, sold out left out.
    await updateSettings(db, { homeLayout: { avoidRepeats: false } }, me);
    home = await getHomePage(db, { now: NOW });
    expect(slugs(home, "On sale")).toEqual(["p4", "p3", "p0"]);
    expect(named(home, "On sale")).toMatchObject({ viewAllHref: "/shop?sale=1" });

    // On sale first, Best selling hidden, New arrivals 1 desktop row / 2 phone rows = 5: they take nothing from each other.
    await updateSettings(db, { homeLayout: { avoidRepeats: true } }, me);
    const sale = await rowOf("product_section");
    const others = (await listHomeSections(db)).filter((x) => x.type !== "hero" && x.id !== sale.id).map((x) => x.id);
    await reorderHomeSections(db, [sale.id, ...others], me);
    await edit("best_selling", { visible: false });
    await edit("new_arrivals", { title: "Just in", config: { desktopRows: 1, phoneRows: 2, viewAll: false } });
    home = await getHomePage(db, { now: NOW });
    expect(ids(home)).toEqual(["On sale", "Just in", "Made for the street. Sharp enough for the room."]);
    expect(slugs(home, "On sale")).toEqual(["p4", "p3", "p0"]);
    expect(slugs(home, "Just in")).toEqual(["p12", "p11", "p10", "p9", "p8"]);
    expect(named(home, "Just in")).toMatchObject({ subtitle: "Fresh from the latest drop.", viewAllHref: null });

    await db.prepare("UPDATE products SET compare_at_price = NULL").run();
    await edit("best_selling", { visible: true });
    await edit("new_arrivals", { title: "New arrivals", config: { desktopRows: 2, phoneRows: 3, viewAll: true } });
    await reorderHomeSections(db, [...others.slice(0, 3), sale.id, ...others.slice(3)], me);
  });

  it("product sections from a collection or a filter; banners, split banners and bands with their links and dates", async () => {
    const coll = await createCollection(db, collectionInput.parse({ name: "EID 27", slug: "eid-27", source: "manual" }), me);
    if (!coll.ok) throw new Error(coll.error);
    const ids3 = (await db.prepare("SELECT id FROM products WHERE slug IN ('p1', 'p0', 'p2') ORDER BY slug").all<{ id: number }>()).results.map((r) => r.id);
    await setCollectionProducts(db, coll.id, { productIds: [ids3[1]!, ids3[0]!, ids3[2]!] }, me); // p1, p0, p2
    const add = async (input: unknown) => {
      const r = await createHomeSection(db, homeSectionInput.parse(input), me);
      if (!r.ok) throw new Error(r.error);
      return r.section.id;
    };
    const eid = await add({ type: "product_section", title: "EID 27", config: { source: "collection", collectionId: coll.id, sort: "featured", desktopRows: 2, phoneRows: 3 } });
    const tees = await add({ type: "product_section", title: "Tees", config: { source: "filter", filterSection: "men", filterCategoryId: cat.tees, sort: "price_asc", desktopRows: 1, phoneRows: 1 } });
    const banner = await add({
      type: "banner_full", title: "Eid sale", startsAt: "2026-05-01T00:00:00Z", endsAt: "2026-07-01T00:00:00Z",
      config: { desktopImageKey: "hero/home/b.webp", line: "Up to 30% off", link: { type: "collection", target: String(coll.id) } },
    });
    const panel = (title: string, link: unknown) => ({ desktopImageKey: "hero/home/s.webp", title, link });
    const split = await add({ type: "banner_split", config: { panels: [panel("Men", { type: "section", target: "men" }), panel("Gone", { type: "category", target: "999" })] } });
    const band = await add({ type: "text_band", title: "Hello", config: { line: "x", tone: "light" } });

    await updateSettings(db, { homeLayout: { avoidRepeats: false } }, me);
    let home = await getHomePage(db, { now: NOW });
    // The collection's own order.
    expect(slugs(home, "EID 27")).toEqual(["p1", "p0", "p2"]);
    expect(named(home, "EID 27")).toMatchObject({ viewAllHref: "/collections/eid-27" });
    expect(named(home, "Tees")).toMatchObject({ viewAllHref: "/men/tees?sort=price_asc" });
    expect(home.sections.find((x) => x.id === banner)).toMatchObject({ type: "banner_full", title: "Eid sale", line: "Up to 30% off", href: "/collections/eid-27", textColor: "light" });
    // A link to a category that doesn't exist goes to /shop.
    expect(home.sections.find((x) => x.id === split)).toMatchObject({ panels: [{ title: "Men", href: "/men" }, { title: "Gone", href: "/shop" }] });
    expect(home.sections.find((x) => x.id === band)).toMatchObject({ type: "text_band", tone: "light", href: null });
    expect(home.sections.map((x) => x.id).indexOf(band)).toBe(home.sections.length - 1); // added at the end

    // Outside its dates: hidden. Collection ended: its section hides, links to it go to /shop.
    home = await getHomePage(db, { now: new Date("2026-07-02T00:00:00Z") });
    expect(home.sections.some((x) => x.id === banner)).toBe(false);
    await db.prepare("UPDATE collections SET ends_at = '2026-05-01T00:00:00.000Z' WHERE id = ?").bind(coll.id).run();
    home = await getHomePage(db, { now: NOW });
    expect(named(home, "EID 27")).toBeUndefined();
    expect(home.sections.find((x) => x.id === banner)).toMatchObject({ href: "/shop" });

    expect(slugs(home, "Tees")).toEqual(["p0", "p1", "p2", "p3", "p4"]);
    for (const id of [eid, tees, banner, split, band]) await deleteHomeSection(db, id, me);
    await updateSettings(db, { homeLayout: { avoidRepeats: true } }, me);
  });

  it("two round trips: sections and links, then every product list in one batch", async () => {
    let batches = 0;
    let single = 0;
    const counting = new Proxy(db, {
      get(target, key) {
        if (key === "batch") return (...a: Parameters<Database["batch"]>) => (batches++, target.batch(...a));
        if (key === "prepare")
          return (sql: string) =>
            new Proxy(target.prepare(sql), {
              get(st, k) {
                const v = Reflect.get(st, k);
                if (k === "first" || k === "all" || k === "run" || k === "raw") single++;
                return typeof v === "function" ? v.bind(st) : v;
              },
            });
        const v = Reflect.get(target, key);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
    await getHomePage(counting, { now: NOW });
    expect({ batches, single }).toEqual({ batches: 2, single: 0 });
  });

  it("settings tabs: logs only the changed fields; last change per tab", async () => {
    expect((await getLastChanges(db, ["settings.general"]))["settings.general"]).toBeNull();
    await updateSettings(db, { storeOpen: true, announcements: ["Hi"] }, me, "settings.general");
    const log = await db.prepare("SELECT before, after FROM activity_logs WHERE action = 'settings.general'").first<{ before: string; after: string }>();
    expect(Object.keys(JSON.parse(log!.after)).sort()).toEqual(["announcements", "storeOpen"]);
    const last = await getLastChanges(db, ["settings.general", "settings.payments"]);
    expect(last["settings.general"]).toMatchObject({ by: expect.any(String), at: expect.any(String) });
    expect(last["settings.payments"]).toBeNull();
    const plan = await db.prepare("EXPLAIN QUERY PLAN SELECT at FROM activity_logs WHERE action = ? ORDER BY at DESC LIMIT 1").bind("x").all<{ detail: string }>();
    expect(plan.results.map((r) => r.detail).join(" ")).toContain("activity_logs_action");
  });

  it("settings tab inputs: delivery/payments need the sysadmin permissions", () => {
    expect(SETTINGS_TABS.delivery.permission).toBe("settings.delivery");
    expect(SETTINGS_TABS.payments.permission).toBe("settings.payments");
    expect(SETTINGS_TABS.contact.input.safeParse({ contact: { phone: "abc" }, socials: {} }).success).toBe(false);
    expect(SETTINGS_TABS.contact.input.safeParse({ contact: {}, socials: { facebook: "javascript:alert(1)" } }).success).toBe(false);
    expect(SETTINGS_TABS.contact.input.safeParse({ contact: { phone: "+880 1895 681526" }, socials: { facebook: "https://facebook.com/x" } }).success).toBe(true);
  });

  it("schema: links and dates", () => {
    expect(heroSlideInput.safeParse({ ...slide(1), link: "//evil.com" }).success).toBe(false);
    expect(heroSlideInput.safeParse({ ...slide(1), link: "javascript:alert(1)" }).success).toBe(false);
    expect(heroSlideInput.safeParse({ ...slide(1), link: "https://facebook.com/x" }).success).toBe(true);
    expect(heroSlideInput.safeParse({ ...slide(1), startsAt: "2026-02-01T00:00:00Z", endsAt: "2026-01-01T00:00:00Z" }).success).toBe(false);
  });
});

describe("home query plans", () => {
  it("no full scan of products or categories", async () => {
    const q = homeQueries(NOW);
    const products = [homeProductQueries("sold", 25), homeProductQueries("hot", 25), homeProductQueries("sale", 25), listingQueries({ sort: "newest", perPage: 25 }).items];
    for (const { sql, params } of [q.slides, q.categories, q.collections, q.linkCategories, ...products]) {
      const details = (await db.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...params).all<{ detail: string }>()).results.map((r) => r.detail);
      const scans = details.filter((d) => /^SCAN (p|c|hero_slides|collections)\b/.test(d) && !/USING (COVERING )?INDEX/.test(d));
      expect(scans, details.join("\n")).toEqual([]);
    }
  });
});
