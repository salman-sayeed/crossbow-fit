import type { CategoryInput } from "../schema/category.ts";
import { logStatement } from "./activityLogs.ts";
import { type Actor, type Database, isConstraintError, nowIso } from "./client.ts";

export interface Category {
  id: number;
  name: string;
  slug: string;
  sortOrder: number;
  active: boolean;
  /** Home page "Shop by category" row. */
  showOnHome: boolean;
  homeSortOrder: number;
}

interface CategoryRow {
  id: number;
  name: string;
  slug: string;
  sort_order: number;
  active: number;
  show_on_home: number;
  home_sort_order: number;
}

const COLUMNS = "id, name, slug, sort_order, active, show_on_home, home_sort_order";

const toCategory = (r: CategoryRow): Category => ({
  id: r.id,
  name: r.name,
  slug: r.slug,
  sortOrder: r.sort_order,
  active: r.active === 1,
  showOnHome: r.show_on_home === 1,
  homeSortOrder: r.home_sort_order,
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

  const write = input.id
    ? db
        .prepare("UPDATE categories SET name = ?, slug = ?, sort_order = ?, active = ?, updated_at = ? WHERE id = ?")
        .bind(input.name, input.slug, input.sortOrder, input.active ? 1 : 0, at, input.id)
    : db
        .prepare("INSERT INTO categories (name, slug, sort_order, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(input.name, input.slug, input.sortOrder, input.active ? 1 : 0, at, at);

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
