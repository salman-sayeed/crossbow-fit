// Admin catalog: product list/edit helpers, stock, duplicate, colour groups, size chart usage, category order.
// The products table is small (hundreds of rows) and these run only in the admin.
import { type Audience, LOW_STOCK_DEFAULT, type ProductStatus } from "../constants.ts";
import type { CategoryOrderInput } from "../schema/category.ts";
import type { AdminProductQuery, RestockInput, StockUpdateInput } from "../schema/product.ts";
import { searchTerms } from "../utils/search.ts";
import { logStatement } from "./activityLogs.ts";
import { type Actor, type Database, isConstraintError, nowIso, parseJson, placeholders } from "./client.ts";
import { stockChangeStatements } from "./stock.ts";

export interface AdminProductSummary {
  id: number;
  slug: string;
  name: string;
  audience: Audience;
  categoryId: number;
  categoryName: string;
  price: number;
  currency: string;
  status: ProductStatus;
  isHot: boolean;
  image: string | null;
  stockTotal: number;
  variantCount: number;
  /** Only with `{ cost: true }` (finance.view), else undefined. */
  costPrice?: number | null;
}

const PAGE = 25;

/**
 * Admin product list, newest first, keyset on id (PK). Search: an exact SKU
 * (unique index) or the start of a word of the name (product_search_terms range).
 */
export async function listAdminProducts(
  db: Database,
  q: Partial<AdminProductQuery> = {},
  pageSize = PAGE,
  opts: { cost?: boolean; lowStock?: number } = {},
): Promise<{ products: AdminProductSummary[]; nextCursor: number | null }> {
  const where: string[] = [];
  const params: (string | number)[] = [];
  const text = q.q?.trim() ?? "";
  if (text) {
    const word = searchTerms(text).sort((a, b) => b.length - a.length)[0];
    where.push(
      `(p.id IN (SELECT product_id FROM product_variants WHERE sku = ?)${word ? " OR p.id IN (SELECT product_id FROM product_search_terms WHERE term >= ? AND term < ?)" : ""})`,
    );
    params.push(text.toUpperCase());
    if (word) params.push(word, `${word}￿`);
  }
  if (q.audience) { where.push("p.audience = ?"); params.push(q.audience); }
  if (q.categoryId) { where.push("p.category_id = ?"); params.push(q.categoryId); }
  if (q.status) { where.push("p.status = ?"); params.push(q.status); }
  if (q.stock === "low") {
    // Index product_variants_stock.
    where.push("p.id IN (SELECT product_id FROM product_variants WHERE stock <= ?)");
    params.push(opts.lowStock ?? LOW_STOCK_DEFAULT);
  } else if (q.stock) { where.push("p.in_stock = ?"); params.push(q.stock === "in" ? 1 : 0); }
  if (q.cursor) { where.push("p.id < ?"); params.push(q.cursor); }

  const { results } = await db
    .prepare(
      `SELECT p.id, p.slug, p.name, p.audience, p.category_id, c.name AS category_name, p.price, p.currency, p.status,
              p.is_hot, p.images, ${opts.cost ? "p.cost_price" : "NULL AS cost_price"},
              (SELECT COALESCE(SUM(stock), 0) FROM product_variants WHERE product_id = p.id) AS stock_total,
              (SELECT COUNT(*) FROM product_variants WHERE product_id = p.id) AS variant_count
       FROM products p JOIN categories c ON c.id = p.category_id
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY p.id DESC LIMIT ?`,
    )
    .bind(...params, pageSize + 1)
    .all<{
      id: number; slug: string; name: string; audience: Audience; category_id: number; category_name: string; price: number;
      currency: string; status: ProductStatus; is_hot: number; images: string; stock_total: number; variant_count: number;
      cost_price: number | null;
    }>();
  const page = results.slice(0, pageSize);
  return {
    nextCursor: results.length > pageSize ? (page[page.length - 1]?.id ?? null) : null,
    products: page.map((r) => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      audience: r.audience,
      categoryId: r.category_id,
      categoryName: r.category_name,
      price: r.price,
      currency: r.currency,
      status: r.status,
      isHot: r.is_hot === 1,
      image: parseJson<{ key: string }[]>(r.images, [])[0]?.key ?? null,
      stockTotal: r.stock_total,
      variantCount: r.variant_count,
      ...(opts.cost ? { costPrice: r.cost_price } : {}),
    })),
  };
}

/** A product for the New order picker: active only, with its sizes and stock. */
export interface OrderProductPick {
  id: number;
  name: string;
  image: string | null;
  price: number;
  currency: string;
  variants: { sku: string; size: string; color: string; stock: number }[];
}

/**
 * New order product search: the same search as the Products list (exact SKU or
 * the start of a name word), active products only, then their variants in one IN query.
 */
export async function searchProductsForOrder(db: Database, q: string, limit = 10): Promise<OrderProductPick[]> {
  const { products } = await listAdminProducts(db, { q, status: "active" }, limit);
  if (!products.length) return [];
  const { results } = await db
    .prepare(`SELECT product_id, sku, size, color, stock FROM product_variants WHERE product_id IN (${placeholders(products.length)}) ORDER BY id`)
    .bind(...products.map((p) => p.id))
    .all<{ product_id: number; sku: string; size: string; color: string; stock: number }>();
  return products.map((p) => ({
    id: p.id,
    name: p.name,
    image: p.image,
    price: p.price,
    currency: p.currency,
    variants: results.filter((v) => v.product_id === p.id).map(({ sku, size, color, stock }) => ({ sku, size, color, stock })),
  }));
}

export interface AdminVariant {
  id: number;
  sku: string;
  size: string;
  color: string;
  stock: number;
  /** Per-size override (finance.view pages only); null = the product's cost. */
  costPrice: number | null;
}

export interface AdminProduct {
  id: number;
  slug: string;
  name: string;
  description: string;
  fabricCare: string;
  groupKey: string | null;
  colorName: string | null;
  colorHex: string | null;
  audience: Audience;
  categoryId: number;
  price: number;
  compareAtPrice: number | null;
  /** Show only to finance.view. */
  costPrice: number | null;
  currency: string;
  images: { key: string; alt: string }[];
  status: ProductStatus;
  featured: boolean;
  isHot: boolean;
  sizeChartId: number | null;
  metaTitle: string | null;
  metaDescription: string | null;
  variants: AdminVariant[];
  /** Other products in the same colour group. */
  siblings: { id: number; name: string; colorName: string | null; colorHex: string | null; status: ProductStatus }[];
}

/** One product for the edit form: product, variants and colour siblings in one batch. */
export async function getAdminProduct(db: Database, id: number): Promise<AdminProduct | null> {
  const [p, v, s] = await db.batch([
    db.prepare("SELECT * FROM products WHERE id = ?").bind(id),
    db.prepare("SELECT id, sku, size, color, stock, cost_price AS costPrice FROM product_variants WHERE product_id = ? ORDER BY id").bind(id),
    db
      .prepare(
        `SELECT id, name, color_name, color_hex, status FROM products
         WHERE group_key = (SELECT group_key FROM products WHERE id = ?) AND id <> ? ORDER BY id`,
      )
      .bind(id, id),
  ]);
  const r = p?.results[0] as Record<string, unknown> | undefined;
  if (!r) return null;
  return {
    id: r.id as number,
    slug: r.slug as string,
    name: r.name as string,
    description: r.description as string,
    fabricCare: r.fabric_care as string,
    groupKey: r.group_key as string | null,
    colorName: r.color_name as string | null,
    colorHex: r.color_hex as string | null,
    audience: r.audience as Audience,
    categoryId: r.category_id as number,
    price: r.price as number,
    compareAtPrice: r.compare_at_price as number | null,
    costPrice: r.cost_price as number | null,
    currency: r.currency as string,
    images: parseJson<{ key: string; alt?: string }[]>(r.images as string, []).map((i) => ({ key: i.key, alt: i.alt ?? "" })),
    status: r.status as ProductStatus,
    featured: r.featured === 1,
    isHot: r.is_hot === 1,
    sizeChartId: r.size_chart_id as number | null,
    metaTitle: r.meta_title as string | null,
    metaDescription: r.meta_description as string | null,
    variants: (v?.results ?? []) as AdminVariant[],
    siblings: ((s?.results ?? []) as { id: number; name: string; color_name: string | null; color_hex: string | null; status: ProductStatus }[]).map(
      (x) => ({ id: x.id, name: x.name, colorName: x.color_name, colorHex: x.color_hex, status: x.status }),
    ),
  };
}

/** Colour groups in use, for the "Color group" picker (partial index products_group_key). */
export async function listColorGroups(db: Database): Promise<{ key: string; names: string }[]> {
  const { results } = await db
    .prepare(
      `SELECT group_key AS key, GROUP_CONCAT(COALESCE(color_name, name), ', ') AS names
       FROM products WHERE group_key IS NOT NULL GROUP BY group_key ORDER BY group_key`,
    )
    .all<{ key: string; names: string }>();
  return results;
}

export async function setProductHot(db: Database, id: number, hot: boolean, actor: Actor): Promise<{ ok: boolean }> {
  const at = nowIso();
  const v = hot ? 1 : 0;
  await db.batch([
    // Log first: its guard reads the old value.
    db
      .prepare(`INSERT INTO activity_logs (admin_id, action, target, before, after, at)
                SELECT ?, 'product.hot', ?, NULL, ?, ? WHERE EXISTS (SELECT 1 FROM products WHERE id = ? AND is_hot <> ?)`)
      .bind(actor.id, `product:${id}`, JSON.stringify({ isHot: hot }), at, id, v),
    db.prepare("UPDATE products SET is_hot = ?, updated_at = ? WHERE id = ? AND is_hot <> ?").bind(v, at, id, v),
  ]);
  return { ok: (await db.prepare("SELECT 1 FROM products WHERE id = ?").bind(id).first()) !== null };
}

export type UpdateStockResult = { ok: true } | { ok: false; error: "not_found" | "conflict" };

/**
 * Set stock on variants of one product (stock.edit), as "manual_edit" movements. Each line
 * carries the value the admin saw (`from`): if an order confirm changed it meanwhile, the
 * whole batch fails (see stockChangeStatements) and nothing is written.
 */
export async function updateStock(db: Database, productId: number, input: StockUpdateInput, actor: Actor): Promise<UpdateStockResult> {
  const ids = input.lines.map((l) => l.variantId);
  const { results } = await db
    .prepare(`SELECT id, sku, stock FROM product_variants WHERE product_id = ? AND id IN (${placeholders(ids.length)})`)
    .bind(productId, ...ids)
    .all<{ id: number; sku: string; stock: number }>();
  if (results.length !== ids.length) return { ok: false, error: "not_found" };
  const current = new Map(results.map((r) => [r.id, r]));
  if (input.lines.some((l) => current.get(l.variantId)!.stock !== l.from)) return { ok: false, error: "conflict" };

  const at = nowIso();
  const sku = (id: number) => current.get(id)!.sku;
  try {
    await db.batch([
      ...stockChangeStatements(db, input.lines, { reason: input.reason ?? "manual_edit", note: input.note ?? null, by: actor.id, at }),
      logStatement(db, actor, {
        action: "product.stock",
        target: `product:${productId}`,
        before: input.lines.map((l) => ({ sku: sku(l.variantId), stock: l.from })),
        after: input.lines.map((l) => ({ sku: sku(l.variantId), stock: l.to })),
      }, at),
      db.prepare("UPDATE products SET updated_at = ? WHERE id = ?").bind(at, productId),
    ]);
  } catch (err) {
    if (isConstraintError(err, "CHECK")) return { ok: false, error: "conflict" };
    throw err;
  }
  return { ok: true };
}

export type RestockResult = { ok: true } | { ok: false; error: "not_found" };

/** "Restock": add quantities to sizes of one product (stock.edit), movement "restock" + log, one batch. */
export async function restockProduct(db: Database, productId: number, input: RestockInput, actor: Actor): Promise<RestockResult> {
  const ids = input.lines.map((l) => l.variantId);
  const { results } = await db
    .prepare(`SELECT id, sku FROM product_variants WHERE product_id = ? AND id IN (${placeholders(ids.length)})`)
    .bind(productId, ...ids)
    .all<{ id: number; sku: string }>();
  if (results.length !== new Set(ids).size) return { ok: false, error: "not_found" };
  const skus = new Map(results.map((r) => [r.id, r.sku]));
  const at = nowIso();
  await db.batch([
    ...stockChangeStatements(db, input.lines.map((l) => ({ variantId: l.variantId, delta: l.qty })), { reason: "restock", note: input.note || null, by: actor.id, at }),
    logStatement(db, actor, { action: "product.restock", target: `product:${productId}`, after: { lines: input.lines.map((l) => ({ sku: skus.get(l.variantId), qty: l.qty })), note: input.note } }, at),
    db.prepare("UPDATE products SET updated_at = ? WHERE id = ?").bind(at, productId),
  ]);
  return { ok: true };
}

export type DuplicateProductResult = { ok: true; id: number } | { ok: false; error: "not_found" };

/**
 * Copy a product as a new colour of the same item: draft, same group (the
 * source's slug becomes the group if it had none), no colour, new SKUs with 0 stock, no images.
 */
export async function duplicateProduct(db: Database, id: number, actor: Actor): Promise<DuplicateProductResult> {
  const src = await getAdminProduct(db, id);
  if (!src) return { ok: false, error: "not_found" };
  const suffix = crypto.randomUUID().slice(0, 4);
  const slug = `${src.slug.slice(0, 70)}-copy-${suffix}`;
  const group = src.groupKey ?? src.slug.slice(0, 60);
  const at = nowIso();
  const newId = "(SELECT id FROM products WHERE slug = ?)";
  const name = `${src.name} (copy)`.slice(0, 120);
  await db.batch([
    db.prepare("UPDATE products SET group_key = ?, updated_at = ? WHERE id = ? AND group_key IS NULL").bind(group, at, id),
    db
      .prepare(
        `INSERT INTO products (slug, name, description, fabric_care, group_key, color_name, color_hex, audience, category_id,
           price, compare_at_price, cost_price, currency, images, status, featured, is_hot, size_chart_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, '[]', 'draft', 0, 0, ?, ?, ?)`,
      )
      .bind(slug, name, src.description, src.fabricCare, group, src.audience, src.categoryId, src.price, src.compareAtPrice, src.costPrice, src.currency, src.sizeChartId, at, at),
    ...src.variants.map((v) =>
      db
        .prepare(`INSERT INTO product_variants (product_id, sku, size, color, stock, cost_price) VALUES (${newId}, ?, ?, '', 0, ?)`)
        .bind(slug, `${v.sku.slice(0, 33)}-${suffix.toUpperCase()}`, v.size, v.costPrice),
    ),
    db
      .prepare(`INSERT OR IGNORE INTO product_search_terms (term, product_id) SELECT value, ${newId} FROM json_each(?)`)
      .bind(slug, JSON.stringify(searchTerms(name))),
    logStatement(db, actor, { action: "product.duplicate", target: `product:${id}`, after: { slug, group } }, at),
  ]);
  const row = await db.prepare("SELECT id FROM products WHERE slug = ?").bind(slug).first<{ id: number }>();
  return { ok: true, id: row!.id };
}

// ---- size charts ----

export interface SizeChartSummary {
  id: number;
  name: string;
  updatedAt: string;
  productCount: number;
}

export async function listSizeCharts(db: Database): Promise<SizeChartSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT s.id, s.name, s.updated_at, (SELECT COUNT(*) FROM products WHERE size_chart_id = s.id) AS n
       FROM size_charts s ORDER BY s.name`,
    )
    .all<{ id: number; name: string; updated_at: string; n: number }>();
  return results.map((r) => ({ id: r.id, name: r.name, updatedAt: r.updated_at, productCount: r.n }));
}

/** Products using a chart (index products_size_chart). */
export async function listProductsForChart(db: Database, chartId: number): Promise<{ id: number; name: string; status: ProductStatus }[]> {
  const { results } = await db
    .prepare("SELECT id, name, status FROM products WHERE size_chart_id = ? ORDER BY name")
    .bind(chartId)
    .all<{ id: number; name: string; status: ProductStatus }>();
  return results;
}

// ---- categories ----

/** Set sort_order = position for every category given, one batch + log. */
export async function reorderCategories(db: Database, input: CategoryOrderInput, actor: Actor): Promise<{ ok: true }> {
  const at = nowIso();
  await db.batch([
    ...input.ids.map((id, i) => db.prepare("UPDATE categories SET sort_order = ?, updated_at = ? WHERE id = ? AND sort_order <> ?").bind(i, at, id, i)),
    logStatement(db, actor, { action: "category.order", target: "categories", after: input.ids }, at),
  ]);
  return { ok: true };
}
