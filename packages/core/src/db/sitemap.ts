import type { Database } from "./client.ts";

export type SitemapEntries = {
  products: { slug: string; updatedAt: string }[];
  categories: { slug: string; updatedAt: string }[];
};

/** Hard cap so one sitemap request never reads more than this many product rows (one file holds 50,000 URLs). */
export const SITEMAP_MAX_PRODUCTS = 5000;

/**
 * Active products (in active categories) and active categories for /sitemap.xml, in one batch.
 * Products use index products_status_created (status prefix); categories is a small table.
 * Rows read ≈ active products, so the endpoint caches its response.
 */
export async function getSitemapEntries(db: Database): Promise<SitemapEntries> {
  const [products, categories] = await db.batch<{ slug: string; updated_at: string }>([
    db
      .prepare(
        `SELECT p.slug, p.updated_at FROM products p JOIN categories c ON c.id = p.category_id
         WHERE p.status = 'active' AND c.active = 1
         ORDER BY p.created_at DESC LIMIT ?`,
      )
      .bind(SITEMAP_MAX_PRODUCTS),
    db.prepare(`SELECT slug, updated_at FROM categories WHERE active = 1 ORDER BY sort_order, name`),
  ]);
  const map = (r: { slug: string; updated_at: string }) => ({ slug: r.slug, updatedAt: r.updated_at });
  return { products: products?.results.map(map) ?? [], categories: categories?.results.map(map) ?? [] };
}
