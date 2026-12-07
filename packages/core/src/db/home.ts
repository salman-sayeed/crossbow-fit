// Home page (/): the sections admins build on Admin → Homepage (home_sections,
// migration 0028), in their order: hero (slides + side image), "Shop by
// category", product sections (new arrivals, best selling, collection / filter /
// on sale), banners and text bands. getHomePage reads it in TWO round trips:
// 1) sections, slides, category row, settings and the collections/categories the
// sections point to; 2) every product list in one batch. Admin writes for slides
// and the category row are here too (hero_slides, categories.show_on_home /
// home_sort_order; migration 0012).

import { AUDIENCES, type ProductSort, type Section, MAX_ACTIVE_HERO_SLIDES } from "../constants.ts";
import { homeItemsNeeded } from "../homeSections.ts";
import { collectionStatus, inWindow, navHref } from "../navigation.ts";
import type { HeroSlideInput, HomeCategoriesInput, HomeLink, HomeSectionConfig } from "../schema/index.ts";
import type { Settings } from "../schema/settings.ts";
import { logStatement } from "./activityLogs.ts";
import { type Actor, type Database, isConstraintError, nowIso, placeholders } from "./client.ts";
import { collectionListingInput } from "./collections.ts";
import { HOME_SECTIONS_SQL, type HomeSectionRecord, type HomeSectionRow, toHomeSection } from "./homeSections.ts";
import { LISTING_COLUMNS, type ListProductsInput, type ListedProduct, type ListingRow, type ProductImage, listingQueries, toListedProduct } from "./products.ts";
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

export interface HomeRows {
  desktopRows: number;
  phoneRows: number;
}

type Banner = Omit<HomeSectionConfig["banner_full"], "link"> & { href: string };
type SplitPanel = Omit<HomeSectionConfig["banner_split"]["panels"][number], "link"> & { href: string };

/** One home page section, as the store renders it. `id` = the home_sections row. */
export type HomeSection =
  | { type: "hero"; id: number }
  | { type: "category_row"; id: number; title: string; subtitle: string | null; carousel: boolean; categories: HomeCategory[] }
  | { type: "products"; id: number; title: string; subtitle: string | null; rows: HomeRows; products: ListedProduct[]; viewAllHref: string | null }
  | ({ type: "banner_full"; id: number; title: string } & Banner)
  | { type: "banner_split"; id: number; title: string | null; panels: SplitPanel[] }
  | { type: "text_band"; id: number; title: string; line: string; buttonText: string; href: string | null; tone: "dark" | "light" };

export interface HomePage {
  slides: HeroSlide[];
  /** null = no side image set. */
  heroSide: Settings["heroSide"] | null;
  heroInterval: number;
  /** Shown sections in order: visible, inside their dates, and not empty (no slides, no products). */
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
/** Extra candidates per list when "avoid repeating products" is on, so later sections still fill up. */
export const HOME_POOL_EXTRA = 15;
/** Most rows one product statement reads (listingQueries' own cap). */
const MAX_POOL = 60;

// Ids the visible sections point to (links anywhere in the config, product sections' collection / category).
// home_sections is ≤ 12 small rows; json_tree walks each config once.
const LINK_TARGETS = (type: "collection" | "category") => `SELECT CAST(json_extract(j.value, '$.target') AS INTEGER)
  FROM home_sections h, json_tree(h.config) j
  WHERE h.visible = 1 AND j.key = 'link' AND j.type = 'object' AND json_extract(j.value, '$.type') = '${type}'`;
const SECTION_REF = (path: string) => `SELECT CAST(json_extract(config, '${path}') AS INTEGER) FROM home_sections WHERE type = 'product_section' AND visible = 1`;

/** Round trip 1 (exported for the EXPLAIN QUERY PLAN test). */
export function homeQueries(now: Date) {
  const at = nowIso(now);
  return {
    sections: { sql: HOME_SECTIONS_SQL, params: [] as (string | number)[] },
    // Index hero_slides_active (active, sort_order).
    slides: {
      sql: `SELECT id, desktop_image_key, mobile_image_key, link, alt FROM hero_slides
            WHERE active = 1 AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at > ?)
            ORDER BY sort_order, id LIMIT ${MAX_ACTIVE_HERO_SLIDES}`,
      params: [at, at] as (string | number)[],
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
      params: [...CARD_IMAGE_PARAMS, ...AUDIENCES] as (string | number)[],
    },
    // Primary-key lookups only.
    collections: {
      sql: `SELECT id, slug, source, filter_section, filter_category_id, active, starts_at, ends_at FROM collections
            WHERE id IN (${SECTION_REF("$.collectionId")} UNION ${LINK_TARGETS("collection")})`,
      params: [] as (string | number)[],
    },
    linkCategories: {
      sql: `SELECT c.id, c.slug FROM categories c WHERE c.active = 1 AND c.id IN (${SECTION_REF("$.filterCategoryId")} UNION ${LINK_TARGETS("category")})`,
      params: [] as (string | number)[],
    },
  };
}

/** Round trip 2 statements for one product list (exported for the EXPLAIN QUERY PLAN test). */
export function homeProductQueries(kind: "sold" | "hot" | "sale", limit: number) {
  const n = Math.min(Math.max(Math.trunc(limit), 1), MAX_POOL);
  switch (kind) {
    // Index products_status_sold (status, in_stock, sold_count), walked backwards.
    case "sold":
      return {
        sql: `SELECT ${LISTING_COLUMNS} FROM products p
              WHERE p.status = 'active' AND p.in_stock = 1 AND p.sold_count > 0 AND ${ACTIVE_CATEGORY}
              ORDER BY p.sold_count DESC, p.id DESC LIMIT ${n}`,
        params: [] as (string | number)[],
      };
    // Partial index products_hot: reads only hot products.
    case "hot":
      return {
        sql: `SELECT ${LISTING_COLUMNS} FROM products p INDEXED BY products_hot
              WHERE p.status = 'active' AND p.is_hot = 1 AND p.in_stock = 1 AND ${ACTIVE_CATEGORY}
              ORDER BY p.created_at DESC LIMIT ${n}`,
        params: [] as (string | number)[],
      };
    // Partial index products_on_sale (migration 0025): only discounted products, biggest % off first.
    case "sale":
      return {
        sql: `SELECT ${LISTING_COLUMNS} FROM products p INDEXED BY products_on_sale
              WHERE p.status = 'active' AND p.in_stock = 1 AND p.compare_at_price > p.price AND ${ACTIVE_CATEGORY}
              ORDER BY (p.compare_at_price - p.price) * 1.0 / p.compare_at_price DESC, p.id DESC LIMIT ${n}`,
        params: [] as (string | number)[],
      };
  }
}

interface CollectionRef {
  id: number;
  slug: string;
  source: "manual" | "filter";
  filter_section: Section | null;
  filter_category_id: number | null;
  active: number;
  starts_at: string | null;
  ends_at: string | null;
}

const withSort = (path: string, sort: string, dflt = "newest") => (sort === dflt ? path : `${path}${path.includes("?") ? "&" : "?"}sort=${sort}`);

/** Everything the home page shows: two round trips (see the top of this file). */
export async function getHomePage(db: Database, opts: { now?: Date } = {}): Promise<HomePage> {
  const now = opts.now ?? new Date();
  const q = homeQueries(now);
  const [secRes, slidesRes, catRes, settingsRes, collRes, linkCatRes] = await db.batch(
    [q.sections, q.slides, q.categories, { sql: SETTINGS_SQL, params: [] }, q.collections, q.linkCategories].map((s) => db.prepare(s.sql).bind(...s.params)),
  );

  const settings = settingsFromRow((settingsRes?.results[0] as { data: string } | undefined) ?? null);
  const { avoidRepeats } = settings.homeLayout;
  const rowsOf = <T>(r: D1Result | undefined) => (r?.results ?? []) as unknown as T[];
  const shown = rowsOf<HomeSectionRow>(secRes)
    .map(toHomeSection)
    .filter((s) => s.visible && s.config !== null && inWindow(s.startsAt, s.endsAt, now));
  const collections = new Map(rowsOf<CollectionRef>(collRes).map((c) => [c.id, c]));
  const categorySlugs = new Map(rowsOf<{ id: number; slug: string }>(linkCatRes).map((c) => [c.id, c.slug]));
  const liveCollection = (id: number | null) => {
    const c = id ? collections.get(id) : undefined;
    return c && collectionStatus({ active: c.active === 1, startsAt: c.starts_at, endsAt: c.ends_at }, now) === "live" ? c : null;
  };
  // A link to something gone (deleted / hidden collection or category) goes to the full listing.
  const hrefOf = (l: HomeLink): string => {
    const slug = l.type === "collection" ? liveCollection(Number(l.target))?.slug : l.type === "category" ? categorySlugs.get(Number(l.target)) : undefined;
    return navHref(l.type, l.target, slug) ?? "/shop";
  };

  // ---- round trip 2: every product list in one batch ----
  type Plan = { section: HomeSectionRecord; needed: number; stmts: { sql: string; params: (string | number)[] }[]; viewAllHref: string | null };
  const plans: Plan[] = [];
  for (const s of shown) {
    if (s.type !== "new_arrivals" && s.type !== "best_selling" && s.type !== "product_section") continue;
    const c = s.config!;
    const needed = homeItemsNeeded(c);
    const pool = Math.min(avoidRepeats ? needed + HOME_POOL_EXTRA : needed, MAX_POOL);
    const listing = (input: ListProductsInput) => listingQueries({ ...input, perPage: pool, now }).items;
    let stmts: Plan["stmts"] = [];
    let href: string | null = null;
    if (s.type === "new_arrivals") {
      stmts = [listing({ sort: "newest" })];
      href = "/shop?sort=newest";
    } else if (s.type === "best_selling") {
      // By sales (in stock), filled up with hot products, then the newest.
      stmts = [homeProductQueries("sold", pool), homeProductQueries("hot", pool), listing({ sort: "newest" })];
      href = "/shop?sort=popular";
    } else if (s.type === "product_section") {
      const cfg = s.config as HomeSectionConfig["product_section"];
      if (cfg.source === "collection") {
        const coll = liveCollection(cfg.collectionId);
        if (!coll) continue;
        const input = collectionListingInput({ id: coll.id, source: coll.source, filterSection: coll.filter_section, filterCategoryId: coll.filter_category_id });
        const sort = cfg.sort === "featured" && coll.source !== "manual" ? "newest" : (cfg.sort as ProductSort | "featured");
        stmts = [listing({ ...input, sort })];
        href = `/collections/${coll.slug}`;
      } else if (cfg.source === "on_sale") {
        stmts = [cfg.sort === "discount" ? homeProductQueries("sale", pool) : listing({ onSale: true, stock: "in", sort: cfg.sort as ProductSort })];
        href = withSort("/shop?sale=1", cfg.sort, "discount");
      } else {
        const section = cfg.filterSection;
        const catSlug = cfg.filterCategoryId ? categorySlugs.get(cfg.filterCategoryId) : undefined;
        if (cfg.filterCategoryId && !catSlug) continue; // category gone or inactive
        const input: ListProductsInput = {
          ...(section === "accessories" ? { onlySection: section } : section ? { audience: section } : {}),
          ...(cfg.filterCategoryId ? { categoryId: cfg.filterCategoryId } : {}),
          sort: cfg.sort as ProductSort,
        };
        stmts = [listing(input)];
        href = withSort(section ? `/${section}/${catSlug ?? "all"}` : `/shop/${catSlug}`, cfg.sort);
      }
    }
    plans.push({ section: s, needed, stmts, viewAllHref: c.viewAll ? href : null });
  }
  const flat = plans.flatMap((p) => p.stmts);
  const results = flat.length ? await db.batch(flat.map((st) => db.prepare(st.sql).bind(...st.params))) : [];
  const listed = new Map<number, ListedProduct[]>();
  let at = 0;
  for (const p of plans) {
    const rows = results.slice(at, at + p.stmts.length).flatMap((r) => rowsOf<ListingRow>(r));
    at += p.stmts.length;
    listed.set(p.section.id, rows.map((r) => toListedProduct(r, now)));
  }
  const planOf = new Map(plans.map((p) => [p.section.id, p]));

  type CatRow = { name: string; slug: string; home_image_key: string | null; card_image_key: string | null; sample_images: string | null };
  const categories = rowsOf<CatRow>(catRes)
    .filter((c) => c.sample_images !== null)
    .map((c) => ({ name: c.name, slug: c.slug, image: resolveCategoryImage(c.name, [c.home_image_key, c.card_image_key], c.sample_images) }));
  const slides = rowsOf<SlideRow>(slidesRes).map((r) => ({
    id: r.id,
    desktopImageKey: r.desktop_image_key,
    mobileImageKey: r.mobile_image_key,
    link: r.link,
    alt: r.alt,
  }));

  // Sections in order. With avoidRepeats a product shown in an earlier section is
  // skipped in later ones; a section left empty is dropped.
  const seen = new Set<number>();
  const pick = (list: ListedProduct[], max: number) => {
    const out: ListedProduct[] = [];
    const own = new Set<number>();
    for (const p of list) {
      if (out.length >= max) break;
      if (own.has(p.id) || (avoidRepeats && seen.has(p.id))) continue;
      own.add(p.id);
      out.push(p);
    }
    for (const p of out) seen.add(p.id);
    return out;
  };

  const sections: HomeSection[] = [];
  for (const s of shown) {
    switch (s.type) {
      case "hero":
        if (slides.length) sections.push({ type: "hero", id: s.id });
        break;
      case "category_row":
        if (categories.length)
          sections.push({ type: "category_row", id: s.id, title: s.title ?? "Shop by category", subtitle: s.subtitle, carousel: s.config!.carousel, categories });
        break;
      case "new_arrivals":
      case "best_selling":
      case "product_section": {
        const plan = planOf.get(s.id);
        if (!plan) break;
        const products = pick(listed.get(s.id) ?? [], plan.needed);
        if (products.length)
          sections.push({
            type: "products",
            id: s.id,
            title: s.title ?? "",
            subtitle: s.subtitle,
            rows: { desktopRows: s.config!.desktopRows, phoneRows: s.config!.phoneRows },
            products,
            viewAllHref: plan.viewAllHref,
          });
        break;
      }
      case "banner_full": {
        const { link, ...rest } = s.config!;
        sections.push({ type: "banner_full", id: s.id, title: s.title ?? "", ...rest, href: hrefOf(link) });
        break;
      }
      case "banner_split":
        sections.push({ type: "banner_split", id: s.id, title: s.title, panels: s.config!.panels.map(({ link, ...p }) => ({ ...p, href: hrefOf(link) })) });
        break;
      case "text_band": {
        const c = s.config!;
        sections.push({ type: "text_band", id: s.id, title: s.title ?? "", line: c.line, buttonText: c.buttonText, href: c.link && c.buttonText ? hrefOf(c.link) : null, tone: c.tone });
        break;
      }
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
