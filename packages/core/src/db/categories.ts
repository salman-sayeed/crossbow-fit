import { SECTIONS } from "../constants.ts";
import type { CategoryInput, DeleteCategoryInput } from "../schema/category.ts";
import { logStatement } from "./activityLogs.ts";
import { type Actor, type Database, isConstraintError, nowIso, placeholders } from "./client.ts";

export interface Category {
  id: number;
  name: string;
  slug: string;
  sortOrder: number;
  active: boolean;
  /** Home page "Shop by category" row. */
  showOnHome: boolean;
  homeSortOrder: number;
  /** Home row image (null = first section card image, then newest product photo; db/categoryImage.ts). */
  homeImageKey: string | null;
}

interface CategoryRow {
  id: number;
  name: string;
  slug: string;
  sort_order: number;
  active: number;
  show_on_home: number;
  home_sort_order: number;
  home_image_key: string | null;
}

const COLUMNS = "id, name, slug, sort_order, active, show_on_home, home_sort_order, home_image_key";

const toCategory = (r: CategoryRow): Category => ({
  id: r.id,
  name: r.name,
  slug: r.slug,
  sortOrder: r.sort_order,
  active: r.active === 1,
  showOnHome: r.show_on_home === 1,
  homeSortOrder: r.home_sort_order,
  homeImageKey: r.home_image_key,
});

/** Categories in display order. The store passes activeOnly (the default). */
export async function listCategories(db: Database, opts: { activeOnly?: boolean } = {}): Promise<Category[]> {
  const activeOnly = opts.activeOnly ?? true;
  const { results } = await db
    .prepare(
      `SELECT ${COLUMNS} FROM categories
       ${activeOnly ? "WHERE active = 1" : ""}
       ORDER BY sort_order, name`,
    )
    .all<CategoryRow>();
  return results.map(toCategory);
}

// ---- admin ----

export type UpsertCategoryResult = { ok: true; category: Category } | { ok: false; error: "not_found" | "slug_taken" };

/** Insert (no id) or update (with id). Logged. */
export async function upsertCategory(db: Database, input: CategoryInput, actor: Actor): Promise<UpsertCategoryResult> {
  const at = nowIso();
  const before = input.id
    ? await db.prepare(`SELECT ${COLUMNS} FROM categories WHERE id = ?`).bind(input.id).first<CategoryRow>()
    : null;
  if (input.id && !before) return { ok: false, error: "not_found" };

  // homeImageKey left out (undefined) = keep the current one; null = remove it.
  const homeImage = input.homeImageKey === undefined ? (before?.home_image_key ?? null) : input.homeImageKey;
  const write = input.id
    ? db
        .prepare("UPDATE categories SET name = ?, slug = ?, sort_order = ?, active = ?, home_image_key = ?, updated_at = ? WHERE id = ?")
        .bind(input.name, input.slug, input.sortOrder, input.active ? 1 : 0, homeImage, at, input.id)
    : db
        .prepare("INSERT INTO categories (name, slug, sort_order, active, home_image_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(input.name, input.slug, input.sortOrder, input.active ? 1 : 0, homeImage, at, at);

  try {
    await db.batch([
      write,
      logStatement(
        db,
        actor,
        { action: input.id ? "category.update" : "category.create", target: `category:${input.slug}`, before: before ?? undefined, after: input },
        at,
      ),
    ]);
  } catch (err) {
    if (isConstraintError(err, "UNIQUE", "categories.slug")) return { ok: false, error: "slug_taken" };
    throw err;
  }

  const row = await db
    .prepare(`SELECT ${COLUMNS} FROM categories WHERE slug = ?`)
    .bind(input.slug)
    .first<CategoryRow>();
  return { ok: true, category: toCategory(row!) };
}

/**
 * Store: a slug of a deleted category (category_redirects, primary key lookup).
 * Only asked when no category has the slug; the page then 301s to the section.
 */
export async function isDeletedCategorySlug(db: Database, slug: string): Promise<boolean> {
  return (await db.prepare("SELECT 1 FROM category_redirects WHERE slug = ?").bind(slug).first()) !== null;
}

// ---- admin: delete (sysadmin, data.delete) ----

export interface CategoryDeleteImpact {
  category: Category;
  products: number;
  /** Landing page cards that show it, with their image (if any). */
  sectionCards: { section: string; imageKey: string | null }[];
  onHome: boolean;
}

// section_categories' key is (section, category_id): naming every section makes it 4 key lookups, not a scan.
const CARDS_OF = `SELECT section, image_key FROM section_categories WHERE section IN (${placeholders(SECTIONS.length)}) AND category_id = ?`;

/** What deleting a category touches: one batch (category, product count via products_category, its cards). */
export async function getCategoryDeleteImpact(db: Database, id: number): Promise<CategoryDeleteImpact | null> {
  const [cat, count, cards] = await db.batch([
    db.prepare(`SELECT ${COLUMNS} FROM categories WHERE id = ?`).bind(id),
    db.prepare("SELECT COUNT(*) AS n FROM products WHERE category_id = ?").bind(id),
    db.prepare(CARDS_OF).bind(...SECTIONS, id),
  ]);
  const row = (cat!.results as CategoryRow[])[0];
  if (!row) return null;
  const category = toCategory(row);
  return {
    category,
    products: (count!.results as { n: number }[])[0]?.n ?? 0,
    sectionCards: (cards!.results as { section: string; image_key: string | null }[]).map((c) => ({ section: c.section, imageKey: c.image_key })),
    onHome: category.showOnHome,
  };
}

export type DeleteCategoryResult =
  | { ok: true; moved: number }
  | { ok: false; error: "not_found" | "name_mismatch" | "needs_target" | "bad_target" };

/**
 * Delete a category. Its products move to `moveTo` (required if it has any), its
 * landing cards go, the home row entry goes with the row, and its slug is kept
 * in category_redirects. One batch with the log, so it all happens or nothing does.
 * The caller removes its card images from R2 (categories/<id>/…).
 */
export async function deleteCategory(db: Database, id: number, input: DeleteCategoryInput, actor: Actor): Promise<DeleteCategoryResult> {
  const impact = await getCategoryDeleteImpact(db, id);
  if (!impact) return { ok: false, error: "not_found" };
  const { category } = impact;
  if (input.confirmName !== category.name.trim()) return { ok: false, error: "name_mismatch" };
  if (input.moveTo === id) return { ok: false, error: "bad_target" };
  if (impact.products > 0 && input.moveTo === null) return { ok: false, error: "needs_target" };
  let target: { id: number; slug: string } | null = null;
  if (input.moveTo !== null) {
    target = await db.prepare("SELECT id, slug FROM categories WHERE id = ?").bind(input.moveTo).first<{ id: number; slug: string }>();
    if (!target) return { ok: false, error: "bad_target" };
  }

  const at = nowIso();
  const statements: D1PreparedStatement[] = [];
  // Always run when there's a target: products added since the count move too.
  if (target) statements.push(db.prepare("UPDATE products SET category_id = ?, updated_at = ? WHERE category_id = ?").bind(target.id, at, id));
  statements.push(
    db.prepare(`DELETE FROM section_categories WHERE section IN (${placeholders(SECTIONS.length)}) AND category_id = ?`).bind(...SECTIONS, id),
    db.prepare("DELETE FROM categories WHERE id = ?").bind(id),
    db
      .prepare("INSERT INTO category_redirects (slug, deleted_at) VALUES (?, ?) ON CONFLICT (slug) DO UPDATE SET deleted_at = excluded.deleted_at")
      .bind(category.slug, at),
    logStatement(
      db,
      actor,
      {
        action: "category.delete",
        target: `category:${category.slug}`,
        before: { ...category, products: impact.products, sectionCards: impact.sectionCards },
        after: { movedTo: target?.slug ?? null },
      },
      at,
    ),
  );
  try {
    await db.batch(statements);
  } catch (err) {
    // A product was added after the count and there's no target to move it to.
    if (isConstraintError(err, "FOREIGN KEY")) return { ok: false, error: "needs_target" };
    throw err;
  }
  return { ok: true, moved: impact.products };
}
