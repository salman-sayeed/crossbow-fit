import { MAX_LINE_QTY } from "../constants.ts";
import { type Database, parseJson, placeholders } from "./client.ts";

/** A cart SKU as the database knows it right now. Only sellable variants (active product, active category). */
export interface CartVariant {
  variantId: number;
  sku: string;
  size: string;
  color: string;
  stock: number;
  productId: number;
  slug: string;
  name: string;
  price: number;
  currency: string;
  /** First product image key, or null. */
  image: string | null;
}

interface Row {
  variant_id: number;
  sku: string;
  size: string;
  color: string;
  stock: number;
  product_id: number;
  slug: string;
  name: string;
  price: number;
  currency: string;
  images: string;
}

/** One query for all SKUs (sku is UNIQUE, so each is an index lookup). */
export async function loadCartVariants(db: Database, skus: readonly string[]): Promise<Map<string, CartVariant>> {
  const unique = [...new Set(skus)];
  if (!unique.length) return new Map();
  const { results } = await db
    .prepare(
      `SELECT v.id AS variant_id, v.sku, v.size, v.color, v.stock,
              p.id AS product_id, p.slug, p.name, p.price, p.currency, p.images
       FROM product_variants v
       JOIN products p ON p.id = v.product_id
       JOIN categories c ON c.id = p.category_id
       WHERE v.sku IN (${placeholders(unique.length)}) AND p.status = 'active' AND c.active = 1`,
    )
    .bind(...unique)
    .all<Row>();
  return new Map(
    results.map((r) => [
      r.sku,
      {
        variantId: r.variant_id,
        sku: r.sku,
        size: r.size,
        color: r.color,
        stock: r.stock,
        productId: r.product_id,
        slug: r.slug,
        name: r.name,
        price: r.price,
        currency: r.currency,
        image: parseJson<{ key: string }[]>(r.images, [])[0]?.key ?? null,
      },
    ]),
  );
}

/** Same SKU twice in a cart = one line with the quantities added. Keeps first-seen order. */
export function mergeCartItems<T extends { sku: string; qty: number }>(items: readonly T[]): T[] {
  const bySku = new Map<string, T>();
  for (const item of items) {
    const seen = bySku.get(item.sku);
    bySku.set(item.sku, seen ? { ...seen, qty: seen.qty + item.qty } : { ...item });
  }
  return [...bySku.values()];
}

export interface ValidatedCartLine {
  sku: string;
  /** Quantity the customer can have now (0 if unavailable). */
  qty: number;
  requestedQty: number;
  /** null when the SKU no longer exists or isn't on sale. */
  product: { slug: string; name: string; size: string; color: string; image: string | null } | null;
  price: number | null;
  currency: string | null;
  stock: number;
  /** Most the stepper may go to: min(stock, MAX_LINE_QTY). */
  maxQty: number;
  flags: { unavailable: boolean; priceChanged: boolean; qtyReduced: boolean };
}

/**
 * Current price, name, image and stock for each cart line, with what changed
 * since the browser saved it. `price` in the input is only compared, never used.
 */
export async function validateCart(
  db: Database,
  items: readonly { sku: string; qty: number; price?: number }[],
  currency: string,
): Promise<ValidatedCartLine[]> {
  const merged = mergeCartItems(items);
  const variants = await loadCartVariants(db, merged.map((i) => i.sku));
  return merged.map((item) => {
    const v = variants.get(item.sku);
    if (!v || v.currency !== currency || v.stock <= 0) {
      return {
        sku: item.sku,
        qty: 0,
        requestedQty: item.qty,
        product: v ? { slug: v.slug, name: v.name, size: v.size, color: v.color, image: v.image } : null,
        price: v ? v.price : null,
        currency: v ? v.currency : null,
        stock: 0,
        maxQty: 0,
        flags: { unavailable: true, priceChanged: false, qtyReduced: false },
      };
    }
    const maxQty = Math.min(v.stock, MAX_LINE_QTY);
    const qty = Math.min(item.qty, maxQty);
    return {
      sku: item.sku,
      qty,
      requestedQty: item.qty,
      product: { slug: v.slug, name: v.name, size: v.size, color: v.color, image: v.image },
      price: v.price,
      currency: v.currency,
      stock: v.stock,
      maxQty,
      flags: {
        unavailable: false,
        priceChanged: item.price !== undefined && item.price !== v.price,
        qtyReduced: qty < item.qty,
      },
    };
  });
}
