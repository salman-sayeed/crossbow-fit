import {
  type Audience,
  LISTING_PAGE_SIZE,
  MAX_LINE_QTY,
  type ProductSort,
  type Section,
  type ProductStatus,
  type StockFilter,
  isNewProduct,
} from "../constants.ts";
import type { ProductInput } from "../schema/product.ts";
import { searchTerms } from "../utils/search.ts";
import { stockChangeStatements } from "./stock.ts";
import { logStatement } from "./activityLogs.ts";
import { type Actor, type Database, isConstraintError, nowIso, parseJson, placeholders } from "./client.ts";
import { type SizeChart, type SizeChartRow, toSizeChart } from "./sizeCharts.ts";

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

  // One audience follows the store rule (men/women include unisex); a list is taken as given.
  const audiences = opts.audience === undefined ? [] : Array.isArray(opts.audience) ? opts.audience : audiencesFor(opts.audience);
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

// ---- category listings ----

/** One variant as the quick-buy modal needs it. maxQty caps the qty stepper (never the exact stock above MAX_LINE_QTY). */
export interface ListedVariant {
  sku: string;
  size: string;
  color: string;
  maxQty: number; // 0 = sold out
}

/** Everything a product card (and its quick-buy modal) needs. */
export interface ListedProduct {
  id: number;
  slug: string;
  name: string;
  price: number;
  compareAtPrice: number | null;
  currency: string;
  image: ProductImage | null;
  isHot: boolean;
  isNew: boolean;
  soldOut: boolean;
  sizeChartId: number | null;
  variants: ListedVariant[];
}

export interface ListProductsInput {
  /** "men" and "women" also include unisex products. Leave out for every audience (e.g. /accessories). */
  audience?: Audience;
  categorySlug?: string;
  minPrice?: number;
  maxPrice?: number;
  stock?: StockFilter; // default "all"
  /** Only products with a compare-at price above the price (/shop?sale=1). */
  onSale?: boolean;
  sort?: ListingSort; // default "newest"
  page?: number; // 1-based
  perPage?: number; // default LISTING_PAGE_SIZE, max 60
  now?: Date; // for "New"; tests pass a fixed date
  /** Also return the categories that have active products in this audience (filter sidebar). Same round trip. */
  includeCategories?: boolean;
  /**
   * Only categories on this section's landing page (section_categories). Used by
   * /accessories, which is a set of categories rather than an audience.
   */
  onlySection?: Section;
  /** Only this category (by id; collections filtered by category). */
  categoryId?: number;
  /** Only the products picked for this manual collection (collection_products). */
  collectionId?: number;
}

/** "featured" = a manual collection's own order (needs collectionId). */
export type ListingSort = ProductSort | "featured";

export interface ListingCategory {
  name: string;
  slug: string;
}

export interface ProductListing {
  items: ListedProduct[];
  /** Products matching every filter (for "15 products" and pagination). */
  total: number;
  /** Cheapest and dearest price in this audience/category, ignoring the price and stock filters (slider bounds). null = no products. */
  priceRange: { min: number; max: number } | null;
  page: number;
  perPage: number;
  pageCount: number;
  /** Only with includeCategories. In display order. */
  categories?: ListingCategory[];
}

const audiencesFor = (a: Audience): Audience[] => (a === "unisex" ? ["unisex"] : [a, "unisex"]);

// Sold-out products always go last (with stock=in/out every row has the same
// in_stock, so the prefix changes nothing). p.id is the tie-breaker so pages
// don't overlap; it is the implicit last column of every index.
const LISTING_ORDER: Record<ProductSort, string> = {
  newest: "p.in_stock DESC, p.created_at DESC, p.id DESC",
  popular: "p.in_stock DESC, p.sold_count DESC, p.id DESC",
  price_asc: "p.in_stock DESC, p.price ASC, p.id ASC",
  price_desc: "p.in_stock DESC, p.price DESC, p.id DESC",
  name_asc: "p.in_stock DESC, p.name COLLATE NOCASE ASC, p.id ASC",
  name_desc: "p.in_stock DESC, p.name COLLATE NOCASE DESC, p.id DESC",
};

/** One listing row (also used by the home page, db/home.ts). */
export interface ListingRow {
  id: number;
  slug: string;
  name: string;
  price: number;
  compare_at_price: number | null;
  currency: string;
  images: string;
  is_hot: number;
  in_stock: number;
  size_chart_id: number | null;
  created_at: string;
  variants: string; // JSON [[id, sku, size, color, stock], ...]
}

/** Columns of a ListingRow; select FROM products p. */
export const LISTING_COLUMNS = `p.id, p.slug, p.name, p.price, p.compare_at_price, p.currency, p.images, p.is_hot, p.in_stock,
  p.size_chart_id, p.created_at,
  (SELECT json_group_array(json_array(v.id, v.sku, v.size, v.color, v.stock))
     FROM product_variants v WHERE v.product_id = p.id) AS variants`;

const toListedVariant = (sku: string, size: string, color: string, stock: number): ListedVariant => ({
  sku,
  size,
  color,
  maxQty: Math.min(Math.max(stock, 0), MAX_LINE_QTY),
});

export function toListedProduct(r: ListingRow, now: Date): ListedProduct {
  const variants = parseJson<[number, string, string, string, number][]>(r.variants, [])
    .sort((a, b) => a[0] - b[0])
    .map(([, sku, size, color, stock]) => toListedVariant(sku, size, color, stock));
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    price: r.price,
    compareAtPrice: r.compare_at_price,
    currency: r.currency,
    image: parseJson<ProductImage[]>(r.images, [])[0] ?? null,
    isHot: r.is_hot === 1,
    isNew: isNewProduct(r.created_at, now),
    soldOut: r.in_stock === 0,
    sizeChartId: r.size_chart_id,
    variants,
  };
}

export interface ListingQueries {
  page: number;
  perPage: number;
  items: { sql: string; params: (string | number)[] };
  totals: { sql: string; params: (string | number)[] };
  /** Categories with active products in the audience (each EXISTS is an index probe on products_listing). */
  categories: { sql: string; params: (string | number)[] };
}

/** The two listing statements (exported for the EXPLAIN QUERY PLAN tests). */
export function listingQueries(input: ListProductsInput = {}): ListingQueries {
  const perPage = Math.min(Math.max(Math.trunc(input.perPage ?? LISTING_PAGE_SIZE), 1), 60);
  const page = Math.max(Math.trunc(input.page ?? 1), 1);
  const sort = input.sort ?? "newest";
  const stock = input.stock ?? "all";

  // Base: what this page is about. The price range is taken over this.
  const base = ["p.status = 'active'"];
  const baseParams: (string | number)[] = [];
  if (input.categorySlug) {
    // Scalar subquery runs once; the index then gets category_id as an equality.
    base.push("p.category_id = (SELECT id FROM categories WHERE slug = ? AND active = 1)");
    baseParams.push(input.categorySlug);
  } else {
    // Categories are few: read once into a list, no join per product.
    base.push("p.category_id IN (SELECT id FROM categories WHERE active = 1)");
  }
  if (input.audience) {
    const list = audiencesFor(input.audience);
    base.push(`p.audience IN (${placeholders(list.length)})`);
    baseParams.push(...list);
  }
  if (input.categoryId) {
    base.push("p.category_id = (SELECT id FROM categories WHERE id = ? AND active = 1)");
    baseParams.push(input.categoryId);
  }
  if (input.collectionId) {
    // The collection's rows on the collection_products primary key; products by id.
    base.push("p.id IN (SELECT product_id FROM collection_products WHERE collection_id = ?)");
    baseParams.push(input.collectionId);
  }
  if (input.onlySection) {
    // A handful of rows on the section_categories primary key, read once.
    base.push("p.category_id IN (SELECT category_id FROM section_categories WHERE section = ?)");
    baseParams.push(input.onlySection);
  }

  // Filters the visitor picked.
  let lo = input.minPrice;
  let hi = input.maxPrice;
  if (lo !== undefined && hi !== undefined && lo > hi) [lo, hi] = [hi, lo];
  const filters: string[] = [];
  const filterParams: number[] = [];
  if (lo !== undefined) {
    filters.push("p.price >= ?");
    filterParams.push(lo);
  }
  if (hi !== undefined) {
    filters.push("p.price <= ?");
    filterParams.push(hi);
  }
  if (stock !== "all") filters.push(`p.in_stock = ${stock === "in" ? 1 : 0}`);
  // Same term as the partial index products_on_sale (migration 0025).
  if (input.onSale) filters.push("p.compare_at_price > p.price");

  const audienceList = input.audience ? audiencesFor(input.audience) : [];
  const where = [...base, ...filters].join(" AND ");
  // Featured: in stock first, then the admin's order (a primary-key lookup per row on this page's candidates).
  const featured = sort === "featured" && input.collectionId !== undefined;
  const orderBy = featured
    ? "p.in_stock DESC, (SELECT cp.position FROM collection_products cp WHERE cp.collection_id = ? AND cp.product_id = p.id), p.id DESC"
    : LISTING_ORDER[sort === "featured" ? "newest" : sort];
  const matches = filters.length ? `SUM(CASE WHEN ${filters.join(" AND ")} THEN 1 ELSE 0 END)` : "COUNT(*)";
  return {
    page,
    perPage,
    items: {
      sql: `SELECT ${LISTING_COLUMNS}
         FROM products p
         WHERE ${where}
         ORDER BY ${orderBy}
         LIMIT ? OFFSET ?`,
      params: [...baseParams, ...filterParams, ...(featured ? [input.collectionId!] : []), perPage, (page - 1) * perPage],
    },
    totals: {
      sql: `SELECT ${matches} AS total, MIN(p.price) AS min_price, MAX(p.price) AS max_price
         FROM products p WHERE ${base.join(" AND ")}`,
      params: [...filterParams, ...baseParams],
    },
    categories: {
      sql: `SELECT c.name, c.slug FROM categories c
         WHERE c.active = 1
           ${input.onlySection ? "AND c.id IN (SELECT category_id FROM section_categories WHERE section = ?)" : ""}
           AND EXISTS (
           SELECT 1 FROM products p WHERE p.status = 'active'
             ${audienceList.length ? `AND p.audience IN (${placeholders(audienceList.length)})` : ""}
             AND p.category_id = c.id)
         ORDER BY c.sort_order, c.name`,
      params: [...(input.onlySection ? [input.onlySection] : []), ...audienceList],
    },
  };
}

/**
 * Active products for a category page, with filters, sort and page.
 * Two statements in ONE batch (one round trip): the page of items, and
 * total + price range. Variants come with each item through a correlated
 * subquery (index product_variants_product), not a second query.
 *
 * Indexes: products_listing (status, audience, category_id, price) for
 * audience/category/price filters, products_status_created / products_status_sold
 * for the newest/popular order. Checked with EXPLAIN QUERY PLAN in listing.test.ts.
 */
export async function listProducts(db: Database, input: ListProductsInput = {}): Promise<ProductListing> {
  const { page, perPage, items: q, totals: tq, categories: cq } = listingQueries(input);
  const [itemsRes, totalsRes, categoriesRes] = await db.batch([
    db.prepare(q.sql).bind(...q.params),
    db.prepare(tq.sql).bind(...tq.params),
    ...(input.includeCategories ? [db.prepare(cq.sql).bind(...cq.params)] : []),
  ]);

  const now = input.now ?? new Date();
  const items = (itemsRes!.results as unknown as ListingRow[]).map((r) => toListedProduct(r, now));
  const t = totalsRes!.results[0] as { total: number | null; min_price: number | null; max_price: number | null } | undefined;
  const total = t?.total ?? 0;
  return {
    items,
    total,
    priceRange: t?.min_price == null || t.max_price == null ? null : { min: t.min_price, max: t.max_price },
    page,
    perPage,
    pageCount: Math.ceil(total / perPage),
    ...(categoriesRes ? { categories: categoriesRes.results as unknown as ListingCategory[] } : {}),
  };
}

// ---- product page ----

/** A colour sibling for the swatches (the product itself is included). */
export interface ColorSibling {
  id: number;
  slug: string;
  colorName: string | null;
  colorHex: string | null;
  image: ProductImage | null;
  inStock: boolean;
}

/** Everything the product page shows. No exact stock: maxQty is capped at MAX_LINE_QTY. */
export interface ProductPage {
  id: number;
  slug: string;
  name: string;
  description: string;
  fabricCare: string;
  /** SEO overrides; null = defaults from name/description. */
  metaTitle: string | null;
  metaDescription: string | null;
  audience: Audience;
  category: { id: number; name: string; slug: string };
  price: number;
  compareAtPrice: number | null;
  currency: string;
  images: ProductImage[];
  isHot: boolean;
  isNew: boolean;
  inStock: boolean;
  groupKey: string | null;
  colorName: string | null;
  colorHex: string | null;
  variants: ListedVariant[];
  sizeChart: SizeChart | null;
  /** Same group_key, active, in an active category, current one included. Empty when ungrouped. */
  siblings: ColorSibling[];
}

interface ProductPageRow {
  id: number;
  slug: string;
  name: string;
  description: string;
  fabric_care: string;
  meta_title: string | null;
  meta_description: string | null;
  audience: Audience;
  category_id: number;
  category_name: string;
  category_slug: string;
  price: number;
  compare_at_price: number | null;
  currency: string;
  images: string;
  is_hot: number;
  in_stock: number;
  created_at: string;
  group_key: string | null;
  color_name: string | null;
  color_hex: string | null;
}

/**
 * One active product (in an active category) for /product/[slug], or null.
 * Four statements in ONE batch (one round trip): the product, its variants,
 * its size chart and its colour siblings. Each looks the product up by its
 * unique slug, so nothing waits on another result.
 * Indexes: products.slug (unique), product_variants_product, size_charts PK,
 * products_group_key.
 */
export async function getProductPage(db: Database, slug: string, now: Date = new Date()): Promise<ProductPage | null> {
  const self = "(SELECT id FROM products WHERE slug = ? AND status = 'active')";
  const [productRes, variantsRes, chartRes, siblingsRes] = await db.batch([
    db
      .prepare(
        `SELECT p.id, p.slug, p.name, p.description, p.fabric_care, p.meta_title, p.meta_description, p.audience, p.category_id,
           c.name AS category_name, c.slug AS category_slug, p.price, p.compare_at_price, p.currency, p.images,
           p.is_hot, p.in_stock, p.created_at, p.group_key, p.color_name, p.color_hex
         FROM products p JOIN categories c ON c.id = p.category_id
         WHERE p.slug = ? AND p.status = 'active' AND c.active = 1`,
      )
      .bind(slug),
    db
      .prepare(`SELECT sku, size, color, stock FROM product_variants WHERE product_id = ${self} ORDER BY id`)
      .bind(slug),
    db
      .prepare(
        `SELECT id, name, image_key, note, rows_json FROM size_charts
         WHERE id = (SELECT size_chart_id FROM products WHERE slug = ? AND status = 'active')`,
      )
      .bind(slug),
    db
      .prepare(
        `SELECT p.id, p.slug, p.color_name, p.color_hex, json_extract(p.images, '$[0]') AS image, p.in_stock
         FROM products p
         WHERE p.group_key = (SELECT group_key FROM products WHERE slug = ? AND status = 'active')
           AND p.status = 'active'
           AND p.category_id IN (SELECT id FROM categories WHERE active = 1)
         ORDER BY p.id`,
      )
      .bind(slug),
  ]);

  const r = productRes!.results[0] as ProductPageRow | undefined;
  if (!r) return null;
  const variants = (variantsRes!.results as { sku: string; size: string; color: string; stock: number }[]).map((v) =>
    toListedVariant(v.sku, v.size, v.color, v.stock),
  );
  const chart = chartRes!.results[0] as SizeChartRow | undefined;
  const siblings = (
    siblingsRes!.results as { id: number; slug: string; color_name: string | null; color_hex: string | null; image: string | null; in_stock: number }[]
  ).map(
    (s): ColorSibling => ({
      id: s.id,
      slug: s.slug,
      colorName: s.color_name,
      colorHex: s.color_hex,
      image: parseJson<ProductImage | null>(s.image, null),
      inStock: s.in_stock === 1,
    }),
  );
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    description: r.description,
    fabricCare: r.fabric_care,
    metaTitle: r.meta_title,
    metaDescription: r.meta_description,
    audience: r.audience,
    category: { id: r.category_id, name: r.category_name, slug: r.category_slug },
    price: r.price,
    compareAtPrice: r.compare_at_price,
    currency: r.currency,
    images: parseJson<ProductImage[]>(r.images, []),
    isHot: r.is_hot === 1,
    isNew: isNewProduct(r.created_at, now),
    inStock: r.in_stock === 1,
    groupKey: r.group_key,
    colorName: r.color_name,
    colorHex: r.color_hex,
    variants,
    sizeChart: chart ? toSizeChart(chart) : null,
    siblings,
  };
}

export interface RelatedProductsInput {
  productId: number;
  categoryId: number;
  audience: Audience;
  limit?: number; // default 8, max 24
  now?: Date;
}

/** The two "You may also like" statements (exported for the EXPLAIN QUERY PLAN tests). */
export function relatedQueries(input: RelatedProductsInput): { sql: string; params: (string | number)[] }[] {
  const limit = Math.min(Math.max(Math.trunc(input.limit ?? 8), 1), 24);
  const audiences = audiencesFor(input.audience);
  // Not the product itself, not its colour siblings (when it has a group).
  const notSelf = `p.id <> ? AND (p.group_key IS NULL OR p.group_key IS NOT (SELECT group_key FROM products WHERE id = ?))`;
  const order = "ORDER BY p.in_stock DESC, p.sold_count DESC, p.id DESC LIMIT ?";
  return [
    {
      // Same category (and audience, so a men's tee doesn't suggest women's tees).
      sql: `SELECT ${LISTING_COLUMNS} FROM products p
         WHERE p.status = 'active' AND p.audience IN (${placeholders(audiences.length)}) AND p.category_id = ?
           AND ${notSelf}
         ${order}`,
      params: [...audiences, input.categoryId, input.productId, input.productId, limit],
    },
    {
      // Same audience, other active categories: fills the row when the category is small.
      sql: `SELECT ${LISTING_COLUMNS} FROM products p
         WHERE p.status = 'active' AND p.audience IN (${placeholders(audiences.length)})
           AND p.category_id <> ? AND p.category_id IN (SELECT id FROM categories WHERE active = 1)
           AND ${notSelf}
         ${order}`,
      params: [...audiences, input.categoryId, input.productId, input.productId, limit],
    },
  ];
}

/**
 * "You may also like": same category first, then same audience; active only;
 * in stock first, then best sellers. Leaves out the product and its colour
 * siblings. Two statements in one batch. "men"/"women" include unisex.
 */
export async function getRelatedProducts(db: Database, input: RelatedProductsInput): Promise<ListedProduct[]> {
  const queries = relatedQueries(input);
  const limit = queries[0]!.params.at(-1) as number;
  const results = await db.batch(queries.map((q) => db.prepare(q.sql).bind(...q.params)));
  const now = input.now ?? new Date();
  const seen = new Set<number>();
  const items: ListedProduct[] = [];
  for (const res of results) {
    for (const r of res.results as unknown as ListingRow[]) {
      if (items.length >= limit || seen.has(r.id)) continue;
      seen.add(r.id);
      items.push(toListedProduct(r, now));
    }
  }
  return items;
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
          `INSERT INTO products (slug, name, description, fabric_care, group_key, color_name, color_hex, audience,
             category_id, price, compare_at_price, cost_price, currency, images, status, featured, is_hot, size_chart_id,
             meta_title, meta_description, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          input.slug, input.name, input.description, input.fabricCare, input.groupKey, input.colorName, input.colorHex,
          input.audience, input.categoryId, input.price, input.compareAtPrice, input.costPrice ?? null, input.currency,
          JSON.stringify(input.images), input.status, input.featured ? 1 : 0, input.isHot ? 1 : 0, input.sizeChartId ?? null,
          input.metaTitle, input.metaDescription, at, at,
        ),
      ...input.variants.map((v) =>
        db
          .prepare(`INSERT INTO product_variants (product_id, sku, size, color, stock, cost_price) VALUES (${productId}, ?, ?, ?, 0, ?)`)
          .bind(input.slug, v.sku, v.size, v.color, v.costPrice ?? null),
      ),
      // Starting stock goes in through the movements (db/stock.ts).
      ...stockChangeStatements(db, input.variants.map((v) => ({ sku: v.sku, delta: v.stock })), { reason: "restock", note: "Starting stock", by: actor.id, at }),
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
 * Replace product fields and upsert variants by SKU.
 * Existing variants keep their stock (stock changes go through updateStock, which
 * can't overwrite a confirm that happened meanwhile); new SKUs start with the given stock.
 * Variants missing from the input are deleted, or set to stock 0 if an order uses them
 * (order_items RESTRICTs the delete).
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
  const beforeSkus = new Set(beforeVariants.map((v) => v.sku));
  const costGiven = input.costPrice !== undefined || input.variants.some((v) => v.costPrice !== undefined);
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
          `UPDATE products SET slug = ?, name = ?, description = ?, fabric_care = ?, group_key = ?, color_name = ?,
             color_hex = ?, audience = ?, category_id = ?, price = ?,
             compare_at_price = ?, cost_price = CASE WHEN ? THEN ? ELSE cost_price END,
             currency = ?, images = ?, status = ?, featured = ?, is_hot = COALESCE(?, is_hot),
             size_chart_id = CASE WHEN ? THEN ? ELSE size_chart_id END, meta_title = ?, meta_description = ?,
             updated_at = ?
           WHERE id = ?`,
        )
        .bind(
          input.slug, input.name, input.description, input.fabricCare, input.groupKey, input.colorName, input.colorHex,
          input.audience, input.categoryId, input.price,
          input.compareAtPrice, input.costPrice === undefined ? 0 : 1, input.costPrice ?? null, input.currency, JSON.stringify(input.images), input.status, input.featured ? 1 : 0,
          input.isHot === undefined ? null : input.isHot ? 1 : 0,
          input.sizeChartId === undefined ? 0 : 1, input.sizeChartId ?? null, input.metaTitle, input.metaDescription, at, id,
        ),
      ...input.variants.map((v) =>
        db
          .prepare(
            `INSERT INTO product_variants (product_id, sku, size, color, stock, cost_price) VALUES (?, ?, ?, ?, 0, ?)
             ON CONFLICT (sku) DO UPDATE SET size = excluded.size, color = excluded.color,
               cost_price = CASE WHEN ? THEN excluded.cost_price ELSE product_variants.cost_price END
             WHERE product_variants.product_id = excluded.product_id`,
          )
          .bind(id, v.sku, v.size, v.color, v.costPrice ?? null, v.costPrice === undefined ? 0 : 1),
      ),
      // New sizes get their starting stock as movements; existing sizes keep theirs (see updateStock).
      ...stockChangeStatements(
        db,
        input.variants.filter((v) => !beforeSkus.has(v.sku)).map((v) => ({ sku: v.sku, delta: v.stock })),
        { reason: "restock", note: "Starting stock (new size)", by: actor.id, at },
      ),
      ...(costGiven ? [backfillCostStatement(db, id)] : []),
      // Removed variants: delete if no order uses them (index order_items_variant), else stock 0.
      db
        .prepare(
          `DELETE FROM product_variants WHERE product_id = ? AND sku NOT IN (SELECT value FROM json_each(?))
             AND NOT EXISTS (SELECT 1 FROM order_items WHERE variant_id = product_variants.id)`,
        )
        .bind(id, JSON.stringify(skus)),
      // Removed sizes kept for their orders go to 0 (the delete above already took the others).
      ...stockChangeStatements(
        db,
        beforeVariants.filter((v) => !skus.includes(v.sku)).map((v) => ({ variantId: v.id, to: 0 })),
        { reason: "correction", note: "Size removed", by: actor.id, at },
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

/**
 * Order lines of this product that have no cost yet (confirmed before costs were
 * entered) get today's cost, marked estimated. Runs after the cost is saved, in the
 * same batch. Index order_items_variant. Lines that get a cost later at confirm
 * overwrite it with the real snapshot.
 */
export function backfillCostStatement(db: Database, productId: number): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE order_items SET cost_estimated = 1,
         unit_cost = (SELECT COALESCE(v.cost_price, p.cost_price) FROM product_variants v JOIN products p ON p.id = v.product_id
                      WHERE v.id = order_items.variant_id)
       WHERE variant_id IN (SELECT id FROM product_variants WHERE product_id = ?) AND unit_cost IS NULL`,
    )
    .bind(productId);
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

// ---- admin: hard delete (sysadmin, data.delete) ----

/** True when any order line uses one of the product's variants (index order_items_variant). */
export async function productHasOrders(db: Database, id: number): Promise<boolean> {
  const row = await db
    .prepare("SELECT 1 AS x FROM order_items WHERE variant_id IN (SELECT id FROM product_variants WHERE product_id = ?) LIMIT 1")
    .bind(id)
    .first<{ x: number }>();
  return row !== null;
}

export type DeleteProductResult =
  | { ok: true; slug: string }
  | { ok: false; error: "not_found" | "name_mismatch" | "has_orders" };

/**
 * Permanently delete a product: its variants, search terms (cascade) and the
 * product row, logged as product.delete with a snapshot, in one batch. Refused
 * when an order uses it (order history keeps the product; archive it instead):
 * checked first, and the order_items foreign keys refuse it anyway if an order
 * comes in meanwhile. Images in R2 (products/<id>/) are removed by the route.
 */
export async function deleteProduct(db: Database, id: number, input: { confirmName: string }, actor: Actor): Promise<DeleteProductResult> {
  const product = await db
    .prepare("SELECT id, name, slug, status, category_id, audience, price, images FROM products WHERE id = ?")
    .bind(id)
    .first<{ id: number; name: string; slug: string; status: ProductStatus; category_id: number; audience: string; price: number; images: string }>();
  if (!product) return { ok: false, error: "not_found" };
  if (input.confirmName.trim() !== product.name.trim()) return { ok: false, error: "name_mismatch" };
  if (await productHasOrders(db, id)) return { ok: false, error: "has_orders" };
  const { results: variants } = await db
    .prepare("SELECT sku, size, color, stock FROM product_variants WHERE product_id = ?")
    .bind(id)
    .all<{ sku: string; size: string; color: string | null; stock: number }>();

  const at = nowIso();
  try {
    await db.batch([
      db.prepare("DELETE FROM stock_movements WHERE product_id = ?").bind(id),
      db.prepare("DELETE FROM product_variants WHERE product_id = ?").bind(id),
      db.prepare("DELETE FROM products WHERE id = ?").bind(id),
      logStatement(
        db,
        actor,
        {
          action: "product.delete",
          target: `product:${id}`,
          before: { name: product.name, slug: product.slug, status: product.status, categoryId: product.category_id, audience: product.audience, price: product.price, images: parseJson(product.images, []), variants },
        },
        at,
      ),
    ]);
  } catch (err) {
    if (isConstraintError(err, "FOREIGN KEY")) return { ok: false, error: "has_orders" };
    throw err;
  }
  return { ok: true, slug: product.slug };
}
