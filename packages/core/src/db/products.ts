import type { Audience, ProductStatus } from "../constants.ts";
import type { ProductInput } from "../schema/product.ts";
import { searchTerms } from "../utils/search.ts";
import { logStatement } from "./activityLogs.ts";
import { type Actor, type Database, isConstraintError, nowIso, parseJson, placeholders } from "./client.ts";

export interface ProductImage {
  key: string;
  alt: string;
}

/** What the storefront sees. No exact stock numbers, only inStock. */
export interface StoreProduct {
  id: number;
  slug: string;
  name: string;
  description: string;
  audience: Audience;
  categoryId: number;
  categorySlug: string;
  price: number;
  compareAtPrice: number | null;
  currency: string;
  images: ProductImage[];
  featured: boolean;
  variants: { sku: string; size: string; color: string; inStock: boolean }[];
}

interface ProductRow {
  id: number;
  slug: string;
  name: string;
  description: string;
  audience: Audience;
  category_id: number;
  category_slug: string;
  price: number;
  compare_at_price: number | null;
  currency: string;
  images: string;
  status: ProductStatus;
  featured: number;
}

interface VariantRow {
  id: number;
  product_id: number;
  sku: string;
  size: string;
  color: string;
  stock: number;
}

const PRODUCT_COLUMNS = `p.id, p.slug, p.name, p.description, p.audience, p.category_id, c.slug AS category_slug,
  p.price, p.compare_at_price, p.currency, p.images, p.status, p.featured`;

async function variantsFor(db: Database, productIds: number[]): Promise<Map<number, VariantRow[]>> {
  const map = new Map<number, VariantRow[]>();
  if (productIds.length === 0) return map;
  const { results } = await db
    .prepare(
      `SELECT id, product_id, sku, size, color, stock FROM product_variants
       WHERE product_id IN (${placeholders(productIds.length)}) ORDER BY id`,
    )
    .bind(...productIds)
    .all<VariantRow>();
  for (const v of results) {
    const list = map.get(v.product_id) ?? [];
    list.push(v);
    map.set(v.product_id, list);
  }
  return map;
}

function toStoreProduct(r: ProductRow, variants: VariantRow[]): StoreProduct {
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    description: r.description,
    audience: r.audience,
    categoryId: r.category_id,
    categorySlug: r.category_slug,
    price: r.price,
    compareAtPrice: r.compare_at_price,
    currency: r.currency,
    images: parseJson<ProductImage[]>(r.images, []),
    featured: r.featured === 1,
    variants: variants.map((v) => ({ sku: v.sku, size: v.size, color: v.color, inStock: v.stock > 0 })),
  };
}

export interface ListProductsOptions {
  audience?: Audience | Audience[];
  categorySlug?: string;
  featured?: boolean;
  limit?: number; // default 24, max 60
  offset?: number;
}

/** Active products in an active category, newest first. */
export async function listActiveProducts(db: Database, opts: ListProductsOptions = {}): Promise<StoreProduct[]> {
  const where = ["p.status = 'active'", "c.active = 1"];
  const params: (string | number)[] = [];

  const audiences = opts.audience === undefined ? [] : Array.isArray(opts.audience) ? opts.audience : [opts.audience];
  if (audiences.length) {
    where.push(`p.audience IN (${placeholders(audiences.length)})`);
    params.push(...audiences);
  }
  if (opts.categorySlug) {
    where.push("c.slug = ?");
    params.push(opts.categorySlug);
  }
  if (opts.featured !== undefined) {
    where.push("p.featured = ?");
    params.push(opts.featured ? 1 : 0);
  }
  const limit = Math.min(Math.max(opts.limit ?? 24, 1), 60);
  const offset = Math.max(opts.offset ?? 0, 0);

  const { results } = await db
    .prepare(
      `SELECT ${PRODUCT_COLUMNS} FROM products p JOIN categories c ON c.id = p.category_id
       WHERE ${where.join(" AND ")}
       ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`,
    )
    .bind(...params, limit, offset)
    .all<ProductRow>();

  const variants = await variantsFor(db, results.map((r) => r.id));
  return results.map((r) => toStoreProduct(r, variants.get(r.id) ?? []));
}

/** One active product for the product page, or null. */
export async function getProductBySlug(db: Database, slug: string): Promise<StoreProduct | null> {
  const row = await db
    .prepare(
      `SELECT ${PRODUCT_COLUMNS} FROM products p JOIN categories c ON c.id = p.category_id
       WHERE p.slug = ? AND p.status = 'active' AND c.active = 1`,
    )
    .bind(slug)
    .first<ProductRow>();
  if (!row) return null;
  const variants = await variantsFor(db, [row.id]);
  return toStoreProduct(row, variants.get(row.id) ?? []);
}

// ---- search ----

export { searchTerms };

/** One search hit: enough for a result row (thumbnail, name, price). */
export interface SearchResult {
  slug: string;
  name: string;
  price: number;
  compareAtPrice: number | null;
  currency: string;
  image: ProductImage | null;
}

/**
 * Active products whose name has a word starting with the longest query word
 * and contains the other words.
 * The longest query word is looked up in the product_search_terms index (range
 * scan); the other words filter that small set. Featured first, then by name.
 */
export async function searchActiveProducts(db: Database, query: string, limit = 8): Promise<SearchResult[]> {
  const words = searchTerms(query).slice(0, 5);
  if (words.length === 0) return [];
  const [key, ...rest] = [...words].sort((a, b) => b.length - a.length) as [string, ...string[]];
  // Other words: anywhere in the name (only checked on the rows the index found).
  const extra = rest.map(() => "AND lower(p.name) LIKE ? ESCAPE '\\'").join(" ");
  const like = (w: string) => `%${w.replace(/[\\%_]/g, (c) => "\\" + c)}%`;
  const { results } = await db
    .prepare(
      `SELECT p.slug, p.name, p.price, p.compare_at_price, p.currency, p.images, p.featured
       FROM product_search_terms t
       JOIN products p ON p.id = t.product_id
       JOIN categories c ON c.id = p.category_id
       WHERE t.term >= ? AND t.term < ? AND p.status = 'active' AND c.active = 1 ${extra}
       GROUP BY p.id
       ORDER BY p.featured DESC, p.name
       LIMIT ?`,
    )
    .bind(key, key + "\uffff", ...rest.map(like), Math.min(Math.max(limit, 1), 24))
    .all<{ slug: string; name: string; price: number; compare_at_price: number | null; currency: string; images: string }>();
  return results.map((r) => ({
    slug: r.slug,
    name: r.name,
    price: r.price,
    compareAtPrice: r.compare_at_price,
    currency: r.currency,
    image: parseJson<ProductImage[]>(r.images, [])[0] ?? null,
  }));
}

// ---- admin ----

export type ProductWriteError = "not_found" | "slug_taken" | "sku_taken" | "category_not_found";
export type ProductWriteResult = { ok: true; id: number } | { ok: false; error: ProductWriteError };

function mapWriteError(err: unknown): ProductWriteError | null {
  if (isConstraintError(err, "UNIQUE", "products.slug")) return "slug_taken";
  if (isConstraintError(err, "UNIQUE", "product_variants.sku")) return "sku_taken";
  if (isConstraintError(err, "FOREIGN KEY")) return "category_not_found";
  return null;
}

async function categoryExists(db: Database, id: number): Promise<boolean> {
  return (await db.prepare("SELECT 1 FROM categories WHERE id = ?").bind(id).first()) !== null;
}

export async function createProduct(db: Database, input: ProductInput, actor: Actor): Promise<ProductWriteResult> {
  if (!(await categoryExists(db, input.categoryId))) return { ok: false, error: "category_not_found" };
  const at = nowIso();
  const productId = "(SELECT id FROM products WHERE slug = ?)";
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO products (slug, name, description, audience, category_id, price, compare_at_price, currency,
             images, status, featured, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          input.slug, input.name, input.description, input.audience, input.categoryId, input.price,
          input.compareAtPrice, input.currency, JSON.stringify(input.images), input.status, input.featured ? 1 : 0, at, at,
        ),
      ...input.variants.map((v) =>
        db
          .prepare(`INSERT INTO product_variants (product_id, sku, size, color, stock) VALUES (${productId}, ?, ?, ?, ?)`)
          .bind(input.slug, v.sku, v.size, v.color, v.stock),
      ),
      db
        .prepare(
          `INSERT OR IGNORE INTO product_search_terms (term, product_id)
           SELECT value, ${productId} FROM json_each(?)`,
        )
        .bind(input.slug, JSON.stringify(searchTerms(input.name))),
      logStatement(db, actor, { action: "product.create", target: `product:${input.slug}`, after: input }, at),
    ]);
  } catch (err) {
    const mapped = mapWriteError(err);
    if (mapped) return { ok: false, error: mapped };
    throw err;
  }
  const row = await db.prepare("SELECT id FROM products WHERE slug = ?").bind(input.slug).first<{ id: number }>();
  return { ok: true, id: row!.id };
}

/**
 * Replace product fields and upsert variants by SKU (size/color/stock).
 * Variants missing from the input are kept, not deleted: set their stock to 0.
 * (A variant that appears in an order can't be deleted anyway.)
 */
export async function updateProduct(db: Database, id: number, input: ProductInput, actor: Actor): Promise<ProductWriteResult> {
  const before = await db.prepare("SELECT * FROM products WHERE id = ?").bind(id).first();
  if (!before) return { ok: false, error: "not_found" };
  if (!(await categoryExists(db, input.categoryId))) return { ok: false, error: "category_not_found" };

  // A SKU that belongs to another product must not be moved silently.
  const skus = input.variants.map((v) => v.sku);
  const clash = await db
    .prepare(`SELECT 1 FROM product_variants WHERE sku IN (${placeholders(skus.length)}) AND product_id <> ? LIMIT 1`)
    .bind(...skus, id)
    .first();
  if (clash) return { ok: false, error: "sku_taken" };

  const beforeVariants = (await variantsFor(db, [id])).get(id) ?? [];
  const at = nowIso();
  // Search words only change with the name; skip the writes otherwise.
  const termStatements =
    (before as { name?: string }).name === input.name
      ? []
      : [
          db.prepare("DELETE FROM product_search_terms WHERE product_id = ?").bind(id),
          db
            .prepare("INSERT OR IGNORE INTO product_search_terms (term, product_id) SELECT value, ? FROM json_each(?)")
            .bind(id, JSON.stringify(searchTerms(input.name))),
        ];
  try {
    await db.batch([
      db
        .prepare(
          `UPDATE products SET slug = ?, name = ?, description = ?, audience = ?, category_id = ?, price = ?,
             compare_at_price = ?, currency = ?, images = ?, status = ?, featured = ?, updated_at = ?
           WHERE id = ?`,
        )
        .bind(
          input.slug, input.name, input.description, input.audience, input.categoryId, input.price,
          input.compareAtPrice, input.currency, JSON.stringify(input.images), input.status, input.featured ? 1 : 0, at, id,
        ),
      ...input.variants.map((v) =>
        db
          .prepare(
            `INSERT INTO product_variants (product_id, sku, size, color, stock) VALUES (?, ?, ?, ?, ?)
             ON CONFLICT (sku) DO UPDATE SET size = excluded.size, color = excluded.color, stock = excluded.stock
             WHERE product_variants.product_id = excluded.product_id`,
          )
          .bind(id, v.sku, v.size, v.color, v.stock),
      ),
      ...termStatements,
      logStatement(
        db,
        actor,
        { action: "product.update", target: `product:${id}`, before: { ...before, variants: beforeVariants }, after: input },
        at,
      ),
    ]);
  } catch (err) {
    const mapped = mapWriteError(err);
    if (mapped) return { ok: false, error: mapped };
    throw err;
  }
  return { ok: true, id };
}

/** Hide a product from the store. Products are never hard-deleted here. */
export async function archiveProduct(db: Database, id: number, actor: Actor): Promise<ProductWriteResult> {
  const before = await db.prepare("SELECT status FROM products WHERE id = ?").bind(id).first<{ status: ProductStatus }>();
  if (!before) return { ok: false, error: "not_found" };
  const at = nowIso();
  await db.batch([
    db.prepare("UPDATE products SET status = 'archived', updated_at = ? WHERE id = ?").bind(at, id),
    logStatement(db, actor, { action: "product.archive", target: `product:${id}`, before, after: { status: "archived" } }, at),
  ]);
  return { ok: true, id };
}
