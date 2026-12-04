// Landing pages (/men, /women, /unisex, /accessories): the category cards.
// Table section_categories (migration 0011). Reads are store-safe; the write
// replaces a section's whole list in one batch with its activity log.

import { AUDIENCES, type Audience, type Section } from "../constants.ts";
import type { RemoveSectionCardInput, SectionCardsInput } from "../schema/category.ts";
import { logStatement } from "./activityLogs.ts";
import { CARD_IMAGE_PARAMS, firstCardImageSql, resolveCategoryImage } from "./categoryImage.ts";
import { type Actor, type Database, isConstraintError, nowIso, placeholders } from "./client.ts";
import type { ProductImage } from "./products.ts";

export interface SectionCard {
  name: string;
  slug: string;
  /** The admin's image, else the newest product photo of that category (in stock first). */
  image: ProductImage | null;
}

export interface AdminSectionCard {
  categoryId: number;
  name: string;
  slug: string;
  categoryActive: boolean;
  imageKey: string | null;
  /** Shown when imageKey is empty. */
  fallbackImage: ProductImage | null;
  /** False = the store hides this card (no active products for this section yet). */
  hasProducts: boolean;
}

interface CardRow {
  category_id: number;
  name: string;
  slug: string;
  active: number;
  image_key: string | null;
  home_image_key: string | null;
  card_image_key: string | null; // first card image in any section
  sample_images: string | null; // NULL = no active product in this category for the section
}

/**
 * Products a section's card counts: men/women include unisex; accessories
 * counts every audience (listed, so the lookup can use the index).
 */
function audiencesFor(section: Section): readonly Audience[] {
  if (section === "accessories") return AUDIENCES;
  return section === "unisex" ? ["unisex"] : [section, "unisex"];
}

/**
 * One query: the cards with their category and one sample product photo.
 * The sample is a correlated subquery pinned to products_listing
 * (status, audience, category_id, …), so it reads only that category's products.
 * (Left alone, SQLite picks products_status_created for the ORDER BY and walks
 * every active product for every card.)
 */
function cardRows(db: Database, section: Section, activeOnly: boolean) {
  const audiences = audiencesFor(section);
  const audienceSql = `AND p.audience IN (${placeholders(audiences.length)})`;
  return db
    .prepare(
      `SELECT sc.category_id, c.name, c.slug, c.active, sc.image_key, c.home_image_key,
         ${firstCardImageSql("sc.category_id")} AS card_image_key,
         (SELECT p.images FROM products p INDEXED BY products_listing
            WHERE p.status = 'active' ${audienceSql} AND p.category_id = sc.category_id
            ORDER BY p.in_stock DESC, p.created_at DESC LIMIT 1) AS sample_images
       FROM section_categories sc JOIN categories c ON c.id = sc.category_id
       WHERE sc.section = ? ${activeOnly ? "AND c.active = 1" : ""}
       ORDER BY sc.sort_order, c.name`,
    )
    .bind(...CARD_IMAGE_PARAMS, ...audiences, section)
    .all<CardRow>();
}

/** This card's image, else the category's usual image (db/categoryImage.ts). */
const cardImage = (r: CardRow) => resolveCategoryImage(r.name, [r.image_key, r.home_image_key, r.card_image_key], r.sample_images);

/** Store: the cards of one landing page. Cards whose category has no products for this section are left out. */
export async function getSectionCards(db: Database, section: Section): Promise<SectionCard[]> {
  const { results } = await cardRows(db, section, true);
  return results
    .filter((r) => r.sample_images !== null)
    .map((r) => ({
      name: r.name,
      slug: r.slug,
      image: cardImage(r),
    }));
}

// ---- admin ----

/** Admin: every card of a section, including hidden ones (inactive category, no products yet). */
export async function listSectionCards(db: Database, section: Section): Promise<AdminSectionCard[]> {
  const { results } = await cardRows(db, section, false);
  return results.map((r) => ({
    categoryId: r.category_id,
    name: r.name,
    slug: r.slug,
    categoryActive: r.active === 1,
    imageKey: r.image_key,
    fallbackImage: resolveCategoryImage(r.name, [r.home_image_key, r.card_image_key], r.sample_images),
    hasProducts: r.sample_images !== null,
  }));
}

export type SetSectionCardsResult = { ok: true; count: number } | { ok: false; error: "category_not_found" };

/**
 * Replace a section's cards (add, remove, reorder, images) in one batch:
 * delete the old list, insert the new one in order, log before/after.
 */
export async function setSectionCards(db: Database, input: SectionCardsInput, actor: Actor): Promise<SetSectionCardsResult> {
  const ids = input.cards.map((c) => c.categoryId);
  if (ids.length) {
    const { results } = await db
      .prepare(`SELECT id FROM categories WHERE id IN (${placeholders(ids.length)})`)
      .bind(...ids)
      .all<{ id: number }>();
    if (results.length !== ids.length) return { ok: false, error: "category_not_found" };
  }
  const before = await db
    .prepare("SELECT category_id, image_key FROM section_categories WHERE section = ? ORDER BY sort_order")
    .bind(input.section)
    .all<{ category_id: number; image_key: string | null }>();

  const at = nowIso();
  try {
    await db.batch([
      db.prepare("DELETE FROM section_categories WHERE section = ?").bind(input.section),
      ...input.cards.map((c, i) =>
        db
          .prepare(
            `INSERT INTO section_categories (section, category_id, sort_order, image_key, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .bind(input.section, c.categoryId, i, c.imageKey, at, at),
      ),
      logStatement(
        db,
        actor,
        {
          action: "section.cards",
          target: `section:${input.section}`,
          before: before.results.map((r) => ({ categoryId: r.category_id, imageKey: r.image_key })),
          after: input.cards,
        },
        at,
      ),
    ]);
  } catch (err) {
    if (isConstraintError(err, "FOREIGN KEY")) return { ok: false, error: "category_not_found" };
    throw err;
  }
  return { ok: true, count: input.cards.length };
}

/**
 * Remove one card from a section, at once (other cards and their unsaved edits
 * are left alone). Deletes the row and logs it in one batch. Not on the page = not_found.
 */
export async function removeSectionCard(
  db: Database,
  input: RemoveSectionCardInput,
  actor: Actor,
): Promise<{ ok: true } | { ok: false; error: "not_found" }> {
  const row = await db
    .prepare("SELECT image_key FROM section_categories WHERE section = ? AND category_id = ?")
    .bind(input.section, input.categoryId)
    .first<{ image_key: string | null }>();
  if (!row) return { ok: false, error: "not_found" };
  const at = nowIso();
  await db.batch([
    db.prepare("DELETE FROM section_categories WHERE section = ? AND category_id = ?").bind(input.section, input.categoryId),
    logStatement(
      db,
      actor,
      {
        action: "section.cards",
        target: `section:${input.section}`,
        before: { removed: { categoryId: input.categoryId, imageKey: row.image_key } },
      },
      at,
    ),
  ]);
  return { ok: true };
}
