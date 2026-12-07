// Home page (/): sections in the order admins save (settings.homeLayout): hero
// slides + side image, "Shop by category", New arrivals, the featured drop
// banner, Best selling, On sale and the brand story band. getHomePage reads
// everything in ONE batch (one round trip). Admin writes for slides and the
// category row are here too (hero_slides, categories.show_on_home /
// home_sort_order; migration 0012).

import { AUDIENCES, HOME_SECTION_ITEMS, type HomeProductSectionId, MAX_ACTIVE_HERO_SLIDES } from "../constants.ts";
import type { HeroSlideInput, HomeCategoriesInput } from "../schema/home.ts";
import type { Settings } from "../schema/settings.ts";
import { logStatement } from "./activityLogs.ts";
import { type Actor, type Database, isConstraintError, nowIso, placeholders } from "./client.ts";
import { LISTING_COLUMNS, type ListedProduct, type ListingRow, type ProductImage, listingQueries, toListedProduct } from "./products.ts";
import { CARD_IMAGE_PARAMS, firstCardImageSql, resolveCategoryImage } from "./categoryImage.ts";
import { SETTINGS_SQL, settingsFromRow } from "./settings.ts";

export interface HeroSlide {
  id: number;
  desktopImageKey: string;
  mobileImageKey: string;
  link: string;
  alt: string;
}

export interface HomeCategory {
  name: string;
  slug: string;
  /** Newest product photo of the category (in stock first). */
  image: ProductImage | null;
}

export type FeaturedDrop = Omit<Settings["featuredDrop"], "startsAt" | "endsAt">;

/** One home page section, as the store renders it. */
export type HomeSection =
  | { id: "hero" }
  | { id: "categories"; categories: HomeCategory[] }
  | { id: HomeProductSectionId; title: string; subtitle: string; products: ListedProduct[] }
  | { id: "featuredDrop"; drop: FeaturedDrop }
  | { id: "brandStory"; title: string; line: string; buttonText: string };

export interface HomePage {
  slides: HeroSlide[];
  /** null = no side image set. */
  heroSide: Settings["heroSide"] | null;
  heroInterval: number;
  /**
   * Shown sections in the saved order. Hidden ones and empty ones (no slides,
   * no products, banner without image or outside its dates) are left out.
   */
  sections: HomeSection[];
}

interface SlideRow {
  id: number;
  desktop_image_key: string;
  mobile_image_key: string;
  link: string;
  alt: string;
}

const ACTIVE_CATEGORY = "p.category_id IN (SELECT id FROM categories WHERE active = 1)";
/**
 * Candidates read per product list: more than one section shows, so later
 * sections still fill up when "avoid repeating products" skips the ones shown earlier.
 */
export const HOME_POOL = 24;

/** The home page statements (exported for the EXPLAIN QUERY PLAN test). */
export function homeQueries(now: Date) {
  const at = nowIso(now);
  const N = HOME_POOL;
  const newest = listingQueries({ sort: "newest", perPage: N });
  return {
    // Index hero_slides_active (active, sort_order).
    slides: {
      sql: `SELECT id, desktop_image_key, mobile_image_key, link, alt FROM hero_slides
            WHERE active = 1 AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at > ?)
            ORDER BY sort_order, id LIMIT ${MAX_ACTIVE_HERO_SLIDES}`,
      params: [at, at],
    },
    // Partial index categories_home; image: db/categoryImage.ts. The photo is one probe on products_listing per category
    // (audiences listed so the index gets category_id, as in db/sections.ts).
    categories: {
      sql: `SELECT c.name, c.slug, c.home_image_key, ${firstCardImageSql("c.id")} AS card_image_key,
              (SELECT p.images FROM products p INDEXED BY products_listing
                 WHERE p.status = 'active' AND p.audience IN (${placeholders(AUDIENCES.length)}) AND p.category_id = c.id
                 ORDER BY p.in_stock DESC, p.created_at DESC LIMIT 1) AS sample_images
            FROM categories c
            WHERE c.show_on_home = 1 AND c.active = 1
            ORDER BY c.home_sort_order, c.name`,
      params: [...CARD_IMAGE_PARAMS, ...AUDIENCES],
    },
    newest: newest.items,
    // Index products_status_sold (status, in_stock, sold_count), walked backwards.
    sold: {
      sql: `SELECT ${LISTING_COLUMNS} FROM products p
            WHERE p.status = 'active' AND p.in_stock = 1 AND p.sold_count > 0 AND ${ACTIVE_CATEGORY}
            ORDER BY p.sold_count DESC, p.id DESC LIMIT ${N}`,
      params: [],
    },
    // Partial index products_hot: reads only hot products. (Left alone, SQLite walks
    // products_status_created through every in-stock product until it finds enough hot ones.)
    hot: {
      sql: `SELECT ${LISTING_COLUMNS} FROM products p INDEXED BY products_hot
            WHERE p.status = 'active' AND p.is_hot = 1 AND p.in_stock = 1 AND ${ACTIVE_CATEGORY}
            ORDER BY p.created_at DESC LIMIT ${N}`,
      params: [],
    },
    // Partial index products_on_sale (migration 0025): reads only discounted products,
    // then sorts that handful by the biggest % off.
    sale: {
      sql: `SELECT ${LISTING_COLUMNS} FROM products p INDEXED BY products_on_sale
            WHERE p.status = 'active' AND p.in_stock = 1 AND p.compare_at_price > p.price AND ${ACTIVE_CATEGORY}
            ORDER BY (p.compare_at_price - p.price) * 1.0 / p.compare_at_price DESC, p.id DESC LIMIT ${N}`,
      params: [],
    },
  };
}

/** The featured drop banner if it is set up and inside its dates, else null. */
export function activeFeaturedDrop(d: Settings["featuredDrop"], now: Date): FeaturedDrop | null {
  const at = nowIso(now);
  if (!d.desktopImageKey || !d.link || !d.title) return null;
  if ((d.startsAt && d.startsAt > at) || (d.endsAt && d.endsAt <= at)) return null;
  const { startsAt: _s, endsAt: _e, ...drop } = d;
  return drop;
}

/** Everything the home page shows, in one batch of 7 small statements. */
export async function getHomePage(db: Database, opts: { now?: Date } = {}): Promise<HomePage> {
  const now = opts.now ?? new Date();
  const q = homeQueries(now);
  const [slidesRes, catRes, newestRes, soldRes, hotRes, saleRes, settingsRes] = await db.batch([
    db.prepare(q.slides.sql).bind(...q.slides.params),
    db.prepare(q.categories.sql).bind(...q.categories.params),
    db.prepare(q.newest.sql).bind(...q.newest.params),
    db.prepare(q.sold.sql),
    db.prepare(q.hot.sql),
    db.prepare(q.sale.sql),
    db.prepare(SETTINGS_SQL),
  ]);

  const products = (r: D1Result | undefined) => ((r?.results ?? []) as unknown as ListingRow[]).map((row) => toListedProduct(row, now));
  const newest = products(newestRes);
  const candidates: Record<HomeProductSectionId, ListedProduct[]> = {
    newArrivals: newest,
    // By sales (in stock), filled up with hot products, then the newest.
    bestSelling: [...products(soldRes), ...products(hotRes), ...newest],
    onSale: products(saleRes),
  };

  const settings = settingsFromRow((settingsRes?.results[0] as { data: string } | undefined) ?? null);
  type CatRow = { name: string; slug: string; home_image_key: string | null; card_image_key: string | null; sample_images: string | null };
  const categories = ((catRes?.results ?? []) as unknown as CatRow[])
    .filter((c) => c.sample_images !== null)
    .map((c) => ({ name: c.name, slug: c.slug, image: resolveCategoryImage(c.name, [c.home_image_key, c.card_image_key], c.sample_images) }));
  const slides = ((slidesRes?.results ?? []) as unknown as SlideRow[]).map((r) => ({
    id: r.id,
    desktopImageKey: r.desktop_image_key,
    mobileImageKey: r.mobile_image_key,
    link: r.link,
    alt: r.alt,
  }));

  // Sections in the saved order. With avoidRepeats a product shown in an
  // earlier section is skipped in later ones; a section left empty is dropped.
  const { avoidRepeats } = settings.homeLayout;
  const shown = new Set<number>();
  const pick = (list: ListedProduct[], max: number) => {
    const out: ListedProduct[] = [];
    const own = new Set<number>();
    for (const p of list) {
      if (out.length >= max) break;
      if (own.has(p.id) || (avoidRepeats && shown.has(p.id))) continue;
      own.add(p.id);
      out.push(p);
    }
    for (const p of out) shown.add(p.id);
    return out;
  };

  const sections: HomeSection[] = [];
  for (const { id, visible } of settings.homeLayout.sections) {
    if (!visible) continue;
    if (id === "hero") {
      if (slides.length) sections.push({ id });
    } else if (id === "categories") {
      if (categories.length) sections.push({ id, categories });
    } else if (id === "featuredDrop") {
      const drop = activeFeaturedDrop(settings.featuredDrop, now);
      if (drop) sections.push({ id, drop });
    } else if (id === "brandStory") {
      sections.push({ id, ...settings.brandStory });
    } else {
      const cfg = settings.homeProducts[id];
      const list = pick(candidates[id], Math.min(cfg.maxItems, HOME_SECTION_ITEMS.max));
      if (list.length) sections.push({ id, title: cfg.title, subtitle: cfg.subtitle, products: list });
    }
  }

  return {
    slides,
    heroSide: settings.heroSide.imageKey ? settings.heroSide : null,
    heroInterval: settings.heroInterval,
    sections,
  };
}

// ---- admin: hero slides ----

export interface AdminHeroSlide extends HeroSlide {
  sortOrder: number;
  active: boolean;
  startsAt: string | null;
  endsAt: string | null;
  createdAt: string;
}

interface AdminSlideRow extends SlideRow {
  sort_order: number;
  active: number;
  starts_at: string | null;
  ends_at: string | null;
  created_at: string;
}

const SLIDE_COLUMNS = "id, desktop_image_key, mobile_image_key, link, alt, sort_order, active, starts_at, ends_at, created_at";

const toAdminSlide = (r: AdminSlideRow): AdminHeroSlide => ({
  id: r.id,
  desktopImageKey: r.desktop_image_key,
  mobileImageKey: r.mobile_image_key,
  link: r.link,
  alt: r.alt,
  sortOrder: r.sort_order,
  active: r.active === 1,
  startsAt: r.starts_at,
  endsAt: r.ends_at,
  createdAt: r.created_at,
});

/** Every slide (active or not) in display order. A handful of rows. */
export async function listHeroSlides(db: Database): Promise<AdminHeroSlide[]> {
  const { results } = await db.prepare(`SELECT ${SLIDE_COLUMNS} FROM hero_slides ORDER BY sort_order, id`).all<AdminSlideRow>();
  return results.map(toAdminSlide);
}

export type HeroSlideWriteResult = { ok: true; slide: AdminHeroSlide } | { ok: false; error: "not_found" | "too_many_active" };

const activeCount = async (db: Database) =>
  (await db.prepare("SELECT COUNT(*) AS n FROM hero_slides WHERE active = 1").first<{ n: number }>())?.n ?? 0;

const isMaxActiveError = (err: unknown) => String(err instanceof Error ? `${err.message} ${String(err.cause ?? "")}` : err).includes("hero_slides_max_active");

const getSlide = (db: Database, id: number) => db.prepare(`SELECT ${SLIDE_COLUMNS} FROM hero_slides WHERE id = ?`).bind(id).first<AdminSlideRow>();

/** New slide at the end of the list. Logged. */
export async function createHeroSlide(db: Database, input: HeroSlideInput, actor: Actor): Promise<HeroSlideWriteResult> {
  if (input.active && (await activeCount(db)) >= MAX_ACTIVE_HERO_SLIDES) return { ok: false, error: "too_many_active" };
  const at = nowIso();
  try {
    const [res] = await db.batch([
      db
        .prepare(
          `INSERT INTO hero_slides (desktop_image_key, mobile_image_key, link, alt, sort_order, active, starts_at, ends_at, created_at)
           VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order) + 1, 0) FROM hero_slides), ?, ?, ?, ?)`,
        )
        .bind(input.desktopImageKey, input.mobileImageKey, input.link, input.alt, input.active ? 1 : 0, input.startsAt, input.endsAt, at),
      logStatement(db, actor, { action: "hero.create", target: "hero", after: input }, at),
    ]);
    const row = await getSlide(db, res!.meta.last_row_id);
    return { ok: true, slide: toAdminSlide(row!) };
  } catch (err) {
    if (isMaxActiveError(err)) return { ok: false, error: "too_many_active" };
    throw err;
  }
}

/** Change a slide's images, link, text, dates or active flag. Logged with before/after. */
export async function updateHeroSlide(db: Database, id: number, input: HeroSlideInput, actor: Actor): Promise<HeroSlideWriteResult> {
  const before = await getSlide(db, id);
  if (!before) return { ok: false, error: "not_found" };
  if (input.active && before.active === 0 && (await activeCount(db)) >= MAX_ACTIVE_HERO_SLIDES) return { ok: false, error: "too_many_active" };
  const at = nowIso();
  try {
    await db.batch([
      db
        .prepare(
          `UPDATE hero_slides SET desktop_image_key = ?, mobile_image_key = ?, link = ?, alt = ?, active = ?, starts_at = ?, ends_at = ?
           WHERE id = ?`,
        )
        .bind(input.desktopImageKey, input.mobileImageKey, input.link, input.alt, input.active ? 1 : 0, input.startsAt, input.endsAt, id),
      logStatement(db, actor, { action: "hero.update", target: `hero:${id}`, before: toAdminSlide(before), after: input }, at),
    ]);
  } catch (err) {
    if (isMaxActiveError(err)) return { ok: false, error: "too_many_active" };
    throw err;
  }
  return { ok: true, slide: toAdminSlide((await getSlide(db, id))!) };
}

export async function deleteHeroSlide(db: Database, id: number, actor: Actor): Promise<{ ok: boolean }> {
  const before = await getSlide(db, id);
  if (!before) return { ok: false };
  await db.batch([
    db.prepare("DELETE FROM hero_slides WHERE id = ?").bind(id),
    logStatement(db, actor, { action: "hero.delete", target: `hero:${id}`, before: toAdminSlide(before) }),
  ]);
  return { ok: true };
}

export type ReorderHeroResult = { ok: true } | { ok: false; error: "list_changed" };

/** Save the order of every slide. `ids` must be exactly the current slides. Logged. */
export async function reorderHeroSlides(db: Database, ids: number[], actor: Actor): Promise<ReorderHeroResult> {
  const current = await listHeroSlides(db);
  const known = new Set(current.map((s) => s.id));
  if (ids.length !== known.size || ids.some((id) => !known.has(id))) return { ok: false, error: "list_changed" };
  const at = nowIso();
  await db.batch([
    ...ids.map((id, i) => db.prepare("UPDATE hero_slides SET sort_order = ? WHERE id = ? AND sort_order <> ?").bind(i, id, i)),
    logStatement(db, actor, { action: "hero.reorder", target: "hero", before: current.map((s) => s.id), after: ids }, at),
  ]);
  return { ok: true };
}

// ---- admin: "Shop by category" row ----

export type SetHomeCategoriesResult = { ok: true } | { ok: false; error: "category_not_found" };

/** Set show_on_home / home_sort_order for the given categories in one batch. Logged. */
export async function setHomeCategories(db: Database, input: HomeCategoriesInput, actor: Actor): Promise<SetHomeCategoriesResult> {
  const ids = input.categories.map((c) => c.categoryId);
  if (!ids.length) return { ok: true };
  const { results: before } = await db
    .prepare(`SELECT id, show_on_home, home_sort_order FROM categories WHERE id IN (${placeholders(ids.length)})`)
    .bind(...ids)
    .all<{ id: number; show_on_home: number; home_sort_order: number }>();
  if (before.length !== ids.length) return { ok: false, error: "category_not_found" };
  const old = new Map(before.map((r) => [r.id, r]));
  const changed = input.categories.filter((c) => {
    const o = old.get(c.categoryId)!;
    return o.show_on_home !== (c.showOnHome ? 1 : 0) || o.home_sort_order !== c.homeSortOrder;
  });
  if (!changed.length) return { ok: true };
  const at = nowIso();
  try {
    await db.batch([
      ...changed.map((c) =>
        db
          .prepare("UPDATE categories SET show_on_home = ?, home_sort_order = ?, updated_at = ? WHERE id = ?")
          .bind(c.showOnHome ? 1 : 0, c.homeSortOrder, at, c.categoryId),
      ),
      logStatement(
        db,
        actor,
        {
          action: "category.home",
          target: "home",
          before: changed.map((c) => {
            const o = old.get(c.categoryId)!;
            return { categoryId: c.categoryId, showOnHome: o.show_on_home === 1, homeSortOrder: o.home_sort_order };
          }),
          after: changed,
        },
        at,
      ),
    ]);
  } catch (err) {
    if (isConstraintError(err, "FOREIGN KEY")) return { ok: false, error: "category_not_found" };
    throw err;
  }
  return { ok: true };
}
