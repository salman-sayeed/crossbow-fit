// Collections: a named, dated set of products at /collections/<slug>.
// Manual = picked products in an order (collection_products); filter = a
// section and/or category, always current. The store reuses the listing query
// (products.ts → listingQueries) with collectionId / categoryId / audience.

import type { Section } from "../constants.ts";
import { type CollectionSortMode, type CollectionStatus, collectionStatus } from "../navigation.ts";
import type { CollectionInput, CollectionProductsInput } from "../schema/navigation.ts";
import { richTextHtml } from "../utils/richText.ts";
import { logStatement } from "./activityLogs.ts";
import { type Actor, type Database, isConstraintError, nowIso, parseJson } from "./client.ts";
import { type ListProductsInput, type ProductImage, listingQueries } from "./products.ts";

export interface Collection {
  id: number;
  name: string;
  slug: string;
  /** Sanitized HTML. */
  description: string;
  coverDesktopKey: string | null;
  coverMobileKey: string | null;
  source: "manual" | "filter";
  filterSection: Section | null;
  filterCategoryId: number | null;
  startsAt: string | null;
  endsAt: string | null;
  active: boolean;
  sortMode: CollectionSortMode;
  createdAt: string;
  updatedAt: string;
}

interface CollectionRow {
  id: number;
  name: string;
  slug: string;
  description: string;
  cover_desktop_key: string | null;
  cover_mobile_key: string | null;
  source: "manual" | "filter";
  filter_section: Section | null;
  filter_category_id: number | null;
  starts_at: string | null;
  ends_at: string | null;
  active: number;
  sort_mode: CollectionSortMode;
  created_at: string;
  updated_at: string;
}

const COLUMNS = `id, name, slug, description, cover_desktop_key, cover_mobile_key, source, filter_section, filter_category_id,
  starts_at, ends_at, active, sort_mode, created_at, updated_at`;

const toCollection = (r: CollectionRow): Collection => ({
  id: r.id,
  name: r.name,
  slug: r.slug,
  description: richTextHtml(r.description),
  coverDesktopKey: r.cover_desktop_key,
  coverMobileKey: r.cover_mobile_key,
  source: r.source,
  filterSection: r.filter_section,
  filterCategoryId: r.filter_category_id,
  startsAt: r.starts_at,
  endsAt: r.ends_at,
  active: r.active === 1,
  sortMode: r.sort_mode,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** What the listing query needs to show this collection's products. */
export function collectionListingInput(c: Pick<Collection, "id" | "source" | "filterSection" | "filterCategoryId">): ListProductsInput {
  if (c.source === "manual") return { collectionId: c.id };
  const section = c.filterSection;
  return {
    ...(section === "accessories" ? { onlySection: section } : section ? { audience: section } : {}),
    ...(c.filterCategoryId ? { categoryId: c.filterCategoryId } : {}),
  };
}

/** One collection by slug, whatever its state (the store page answers 404 unless it is live). */
export async function getCollectionBySlug(db: Database, slug: string): Promise<Collection | null> {
  const row = await db.prepare(`SELECT ${COLUMNS} FROM collections WHERE slug = ?`).bind(slug).first<CollectionRow>();
  return row ? toCollection(row) : null;
}

// ---- admin ----

export interface AdminCollectionSummary extends Collection {
  status: CollectionStatus;
  /** Manual: picked products; filter: active products matching now. */
  productCount: number;
}

/**
 * Every collection (a small table) with its product count, newest first.
 * Two round trips: the rows + manual counts, then one count per filter collection in one batch.
 */
export async function listCollections(db: Database, now: Date = new Date()): Promise<AdminCollectionSummary[]> {
  const [rows, counts] = await db.batch([
    db.prepare(`SELECT ${COLUMNS} FROM collections ORDER BY created_at DESC, id DESC LIMIT 500`),
    db.prepare("SELECT collection_id, COUNT(*) AS n FROM collection_products GROUP BY collection_id"),
  ]);
  const manualCount = new Map((counts!.results as { collection_id: number; n: number }[]).map((r) => [r.collection_id, r.n]));
  const list = (rows!.results as unknown as CollectionRow[]).map(toCollection);
  const filters = list.filter((c) => c.source === "filter");
  const filterCounts = filters.length
    ? await db.batch(
        filters.map((c) => {
          const t = listingQueries(collectionListingInput(c)).totals;
          return db.prepare(t.sql).bind(...t.params);
        }),
      )
    : [];
  const filterCount = new Map(filters.map((c, i) => [c.id, (filterCounts[i]!.results[0] as { total: number | null } | undefined)?.total ?? 0]));
  return list.map((c) => ({
    ...c,
    status: collectionStatus(c, now),
    productCount: (c.source === "manual" ? manualCount.get(c.id) : filterCount.get(c.id)) ?? 0,
  }));
}

/** Active products a filter would show right now (the live count on the form). */
export async function countCollectionFilter(db: Database, filter: { section?: Section; categoryId?: number }): Promise<number> {
  const t = listingQueries(collectionListingInput({ id: 0, source: "filter", filterSection: filter.section ?? null, filterCategoryId: filter.categoryId ?? null })).totals;
  const row = await db.prepare(t.sql).bind(...t.params).first<{ total: number | null }>();
  return row?.total ?? 0;
}

export interface CollectionProduct {
  id: number;
  name: string;
  image: ProductImage | null;
  status: string;
  inStock: boolean;
}

export interface AdminCollection extends Collection {
  status: CollectionStatus;
  /** Manual list in order (empty for filter collections). */
  products: CollectionProduct[];
}

export async function getCollection(db: Database, id: number, now: Date = new Date()): Promise<AdminCollection | null> {
  const [row, products] = await db.batch([
    db.prepare(`SELECT ${COLUMNS} FROM collections WHERE id = ?`).bind(id),
    db
      .prepare(
        `SELECT p.id, p.name, p.images, p.status, p.in_stock FROM collection_products cp JOIN products p ON p.id = cp.product_id
         WHERE cp.collection_id = ? ORDER BY cp.position, p.id`,
      )
      .bind(id),
  ]);
  const r = row!.results[0] as CollectionRow | undefined;
  if (!r) return null;
  const c = toCollection(r);
  return {
    ...c,
    status: collectionStatus(c, now),
    products: (products!.results as { id: number; name: string; images: string; status: string; in_stock: number }[]).map((p) => ({
      id: p.id,
      name: p.name,
      image: parseJson<ProductImage[]>(p.images, [])[0] ?? null,
      status: p.status,
      inStock: p.in_stock === 1,
    })),
  };
}

/** Collections for pickers (menu items): id, name, slug, status. */
export async function listCollectionOptions(db: Database, now: Date = new Date()): Promise<{ id: number; name: string; slug: string; status: CollectionStatus }[]> {
  const { results } = await db
    .prepare("SELECT id, name, slug, active, starts_at, ends_at FROM collections ORDER BY name COLLATE NOCASE LIMIT 500")
    .all<{ id: number; name: string; slug: string; active: number; starts_at: string | null; ends_at: string | null }>();
  return results.map((r) => ({
    id: r.id,
    name: r.name,
    slug: r.slug,
    status: collectionStatus({ active: r.active === 1, startsAt: r.starts_at, endsAt: r.ends_at }, now),
  }));
}

export type CollectionWriteResult = { ok: true; id: number } | { ok: false; error: "not_found" | "slug_taken" | "bad_category" };

const values = (i: CollectionInput) => [
  i.name,
  i.slug,
  i.description,
  i.coverDesktopKey,
  i.coverMobileKey,
  i.source,
  i.filterSection,
  i.filterCategoryId,
  i.startsAt,
  i.endsAt,
  i.active ? 1 : 0,
  i.sortMode,
];

async function categoryExists(db: Database, id: number | null): Promise<boolean> {
  return id === null || !!(await db.prepare("SELECT 1 FROM categories WHERE id = ?").bind(id).first());
}

export async function createCollection(db: Database, input: CollectionInput, actor: Actor): Promise<CollectionWriteResult> {
  if (!(await categoryExists(db, input.filterCategoryId))) return { ok: false, error: "bad_category" };
  const at = nowIso();
  try {
    const [insert] = await db.batch([
      db
        .prepare(
          `INSERT INTO collections (name, slug, description, cover_desktop_key, cover_mobile_key, source, filter_section,
             filter_category_id, starts_at, ends_at, active, sort_mode, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        )
        .bind(...values(input), at, at),
      db
        .prepare(
          `INSERT INTO activity_logs (admin_id, action, target, before, after, at)
           VALUES (?, 'collection.create', 'collection:' || last_insert_rowid(), NULL, ?, ?)`,
        )
        .bind(actor.id, JSON.stringify(input), at),
    ]);
    return { ok: true, id: (insert!.results[0] as { id: number }).id };
  } catch (e) {
    if (isConstraintError(e, "UNIQUE", "slug")) return { ok: false, error: "slug_taken" };
    throw e;
  }
}

export async function updateCollection(db: Database, id: number, input: CollectionInput, actor: Actor): Promise<CollectionWriteResult> {
  const before = await db.prepare(`SELECT ${COLUMNS} FROM collections WHERE id = ?`).bind(id).first<CollectionRow>();
  if (!before) return { ok: false, error: "not_found" };
  if (!(await categoryExists(db, input.filterCategoryId))) return { ok: false, error: "bad_category" };
  const at = nowIso();
  try {
    await db.batch([
      db
        .prepare(
          `UPDATE collections SET name = ?, slug = ?, description = ?, cover_desktop_key = ?, cover_mobile_key = ?, source = ?,
             filter_section = ?, filter_category_id = ?, starts_at = ?, ends_at = ?, active = ?, sort_mode = ?, updated_at = ?
           WHERE id = ?`,
        )
        .bind(...values(input), at, id),
      logStatement(db, actor, { action: "collection.update", target: `collection:${id}`, before: toCollection(before), after: input }, at),
    ]);
    return { ok: true, id };
  } catch (e) {
    if (isConstraintError(e, "UNIQUE", "slug")) return { ok: false, error: "slug_taken" };
    throw e;
  }
}

/** Replace the manual product list (order = position). Unknown product ids are refused by the foreign key. */
export async function setCollectionProducts(
  db: Database,
  id: number,
  input: CollectionProductsInput,
  actor: Actor,
): Promise<{ ok: true; count: number } | { ok: false; error: "not_found" | "bad_product" }> {
  const exists = await db.prepare("SELECT 1 FROM collections WHERE id = ?").bind(id).first();
  if (!exists) return { ok: false, error: "not_found" };
  const { results: beforeRows } = await db
    .prepare("SELECT product_id FROM collection_products WHERE collection_id = ? ORDER BY position")
    .bind(id)
    .all<{ product_id: number }>();
  const at = nowIso();
  try {
    await db.batch([
      db.prepare("DELETE FROM collection_products WHERE collection_id = ?").bind(id),
      ...input.productIds.map((pid, i) =>
        db.prepare("INSERT INTO collection_products (collection_id, product_id, position) VALUES (?, ?, ?)").bind(id, pid, i),
      ),
      db.prepare("UPDATE collections SET updated_at = ? WHERE id = ?").bind(at, id),
      logStatement(
        db,
        actor,
        { action: "collection.products", target: `collection:${id}`, before: beforeRows.map((r) => r.product_id), after: input.productIds },
        at,
      ),
    ]);
  } catch (e) {
    if (isConstraintError(e, "FOREIGN KEY")) return { ok: false, error: "bad_product" };
    throw e;
  }
  return { ok: true, count: input.productIds.length };
}

export interface CollectionDeleteImpact {
  name: string;
  /** Menu items removed with it. */
  navItems: { id: number; label: string }[];
  /** Home hero slides linking to it: switched off. */
  heroSlides: { id: number; alt: string }[];
  /** Featured drop / side image linking to it: their link becomes /shop. */
  banners: ("featuredDrop" | "heroSide")[];
}

const linkMatch = "(link = ?1 OR link LIKE ?1 || '?%' OR link LIKE ?1 || '#%')";

export async function getCollectionDeleteImpact(db: Database, id: number): Promise<CollectionDeleteImpact | null> {
  const c = await db.prepare("SELECT name, slug FROM collections WHERE id = ?").bind(id).first<{ name: string; slug: string }>();
  if (!c) return null;
  const path = `/collections/${c.slug}`;
  const [nav, slides, settings] = await db.batch([
    db.prepare("SELECT id, label FROM nav_items WHERE link_type = 'collection' AND target = ? ORDER BY position").bind(String(id)),
    db.prepare(`SELECT id, alt FROM hero_slides WHERE active = 1 AND ${linkMatch}`).bind(path),
    db
      .prepare(
        `SELECT json_extract(data, '$.featuredDrop.link') AS drop_link, json_extract(data, '$.heroSide.link') AS side_link FROM settings WHERE id = 1`,
      ),
  ]);
  const s = settings!.results[0] as { drop_link: string | null; side_link: string | null } | undefined;
  const hits = (l: string | null | undefined) => !!l && (l === path || l.startsWith(`${path}?`) || l.startsWith(`${path}#`));
  return {
    name: c.name,
    navItems: nav!.results as { id: number; label: string }[],
    heroSlides: slides!.results as { id: number; alt: string }[],
    banners: [...(hits(s?.drop_link) ? (["featuredDrop"] as const) : []), ...(hits(s?.side_link) ? (["heroSide"] as const) : [])],
  };
}

/**
 * Delete a collection in one batch: its menu items go, hero slides linking to it are
 * switched off, banner links to it become /shop, its product list cascades, logged
 * collection.delete. The route then removes collections/<id>/ from R2.
 */
export async function deleteCollection(db: Database, id: number, actor: Actor): Promise<{ ok: true; impact: CollectionDeleteImpact } | { ok: false; error: "not_found" }> {
  const impact = await getCollectionDeleteImpact(db, id);
  if (!impact) return { ok: false, error: "not_found" };
  const before = await db.prepare(`SELECT ${COLUMNS} FROM collections WHERE id = ?`).bind(id).first<CollectionRow>();
  const path = `/collections/${before!.slug}`;
  const at = nowIso();
  const bannerFix = (key: "featuredDrop" | "heroSide") =>
    db
      .prepare(`UPDATE settings SET data = json_set(data, '$.${key}.link', '/shop'), updated_at = ? WHERE id = 1`)
      .bind(at);
  await db.batch([
    db.prepare("DELETE FROM nav_items WHERE link_type = 'collection' AND target = ?").bind(String(id)),
    db.prepare(`UPDATE hero_slides SET active = 0 WHERE active = 1 AND ${linkMatch}`).bind(path),
    ...impact.banners.map(bannerFix),
    db.prepare("DELETE FROM collections WHERE id = ?").bind(id),
    logStatement(db, actor, { action: "collection.delete", target: `collection:${id}`, before: toCollection(before!), after: impact }, at),
  ]);
  return { ok: true, impact };
}
