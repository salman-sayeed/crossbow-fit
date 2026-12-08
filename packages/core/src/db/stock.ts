// The one place stock changes. Every change writes a stock_movements row in the SAME batch,
// right after its UPDATE, so stock_after is the value the UPDATE left.
// CHECK (stock >= 0) on product_variants fails the whole batch if a line would go below 0.
import type { StockReason } from "../constants.ts";
import type { Database } from "./client.ts";

/** The variant: by id, or by SKU (unique) when the id isn't known yet (a size created in the same batch). */
type Target = { variantId: number } | { sku: string };
/**
 * delta: add/remove.
 * from → to: set, only if the stock is still `from` (else the batch fails: a conflict).
 * to (no from): set whatever it is now (a removed size goes to 0).
 */
export type StockLine = Target & ({ delta: number } | { from: number; to: number } | { to: number });

export interface StockMeta {
  reason: StockReason;
  /** Order no for order reasons. */
  ref?: string | null;
  note?: string | null;
  by: number | null;
  at: string;
}

/** Extra WHERE for every statement (e.g. "the order still has status X"), with its params. */
export type StockGuard = { sql: string; params: readonly (string | number)[] };

export function stockChangeStatements(db: Database, lines: readonly StockLine[], meta: StockMeta, guard: StockGuard = { sql: "1", params: [] }): D1PreparedStatement[] {
  const out: D1PreparedStatement[] = [];
  const m = [meta.reason, meta.ref ?? null, meta.note ?? null, meta.by, meta.at];
  for (const l of lines) {
    const [col, key] = "variantId" in l ? ["id", l.variantId] : ["sku", l.sku];
    // The movement row. `change` / `after` are SQL (a ? or a column expression) with their params.
    const movement = (change: string, changeP: (string | number)[], after: string, afterP: (string | number)[], extra = "", extraP: (string | number)[] = []) =>
      db
        .prepare(
          `INSERT INTO stock_movements (product_id, variant_id, variant_sku, change, reason, ref, note, by, at, stock_after)
           SELECT product_id, id, sku, ${change}, ?, ?, ?, ?, ?, ${after} FROM product_variants WHERE ${col} = ?${extra} AND ${guard.sql}`,
        )
        .bind(...changeP, ...m, ...afterP, key, ...extraP, ...guard.params);
    if ("delta" in l) {
      if (l.delta === 0) continue;
      out.push(
        db.prepare(`UPDATE product_variants SET stock = stock + ? WHERE ${col} = ? AND ${guard.sql}`).bind(l.delta, key, ...guard.params),
        movement("?", [l.delta], "stock", []),
      );
    } else if ("from" in l) {
      if (l.to === l.from) continue;
      out.push(
        // Not what the admin saw: -1 breaks the CHECK, so nothing in the batch is written.
        db.prepare(`UPDATE product_variants SET stock = CASE WHEN stock = ? THEN ? ELSE -1 END WHERE ${col} = ? AND ${guard.sql}`).bind(l.from, l.to, key, ...guard.params),
        movement("?", [l.to - l.from], "stock", []),
      );
    } else {
      // Log first (it reads the old stock), then set.
      out.push(
        movement("? - stock", [l.to], "?", [l.to], " AND stock <> ?", [l.to]),
        db.prepare(`UPDATE product_variants SET stock = ? WHERE ${col} = ? AND stock <> ? AND ${guard.sql}`).bind(l.to, key, l.to, ...guard.params),
      );
    }
  }
  return out;
}

// ---- Stock history (product page, stock.edit or products.edit) ----

export interface StockMovement {
  id: number;
  sku: string;
  change: number;
  reason: StockReason;
  ref: string | null;
  note: string | null;
  by: number | null;
  byName: string | null;
  at: string;
  stockAfter: number;
}

export const STOCK_HISTORY_PAGE = 30;

/** One product's movements, newest first, keyset on id (index stock_movements_product). Filters run on that product's rows only. */
export async function listStockMovements(
  db: Database,
  productId: number,
  q: { reason?: StockReason; sku?: string; before?: number } = {},
): Promise<{ movements: StockMovement[]; nextBefore: number | null }> {
  const where = ["m.product_id = ?"];
  const params: (string | number)[] = [productId];
  if (q.reason) { where.push("m.reason = ?"); params.push(q.reason); }
  if (q.sku) { where.push("m.variant_sku = ?"); params.push(q.sku); }
  if (q.before) { where.push("m.id < ?"); params.push(q.before); }
  const { results } = await db
    .prepare(
      `SELECT m.id, m.variant_sku AS sku, m.change, m.reason, m.ref, m.note, m.by, a.name AS byName, m.at, m.stock_after AS stockAfter
       FROM stock_movements m LEFT JOIN admins a ON a.id = m.by
       WHERE ${where.join(" AND ")} ORDER BY m.id DESC LIMIT ?`,
    )
    .bind(...params, STOCK_HISTORY_PAGE + 1)
    .all<StockMovement>();
  const page = results.slice(0, STOCK_HISTORY_PAGE);
  return { movements: page, nextBefore: results.length > STOCK_HISTORY_PAGE ? page.at(-1)!.id : null };
}

// ---- Low stock ----

export interface LowStockCount {
  threshold: number;
  /** Sizes of active products with 1..threshold left. */
  low: number;
  /** Sizes of active products with 0 left. */
  soldOut: number;
}

/** Index product_variants_stock (range stock <= threshold). */
export async function countLowStock(db: Database, threshold: number): Promise<LowStockCount> {
  const r = await db
    .prepare(
      `SELECT COALESCE(SUM(v.stock > 0), 0) AS low, COALESCE(SUM(v.stock = 0), 0) AS soldOut
       FROM product_variants v JOIN products p ON p.id = v.product_id
       WHERE v.stock <= ? AND p.status = 'active'`,
    )
    .bind(threshold)
    .first<{ low: number; soldOut: number }>();
  return { threshold, low: r?.low ?? 0, soldOut: r?.soldOut ?? 0 };
}
