// CSV export (sysadmin, data.export). The route streams the file: it asks for one
// keyset chunk at a time (pagination, not a query per row) until a chunk is short.

import { type Actor, type Database, placeholders } from "./client.ts";
import { normalizeOrderNo } from "../utils/orderNo.ts";
import { logActivity } from "./activityLogs.ts";

export const EXPORT_CHUNK = 500;

export const ORDER_EXPORT_COLUMNS = [
  "order_no", "created_at", "status", "source", "customer_name", "customer_phone", "customer_alt_phone", "customer_email",
  "address_district", "address_zone", "address_full", "address_postal_code", "address_note", "items",
  "subtotal", "delivery_charge", "discount", "coupon_code", "total", "currency",
  "payment_method", "payment_status", "payment_amount_paid", "payment_cod_amount", "payment_trx_id", "payment_sender_number",
  "courier_name", "courier_tracking_id",
] as const;

export type ExportCursor = { at: string; id: number } | null;
type Row = Record<string, string | number | null>;

/** Orders created in [from, to), oldest first. `items` = "SKU ×qty; …" from order_items (indexed by order_id). */
export async function exportOrdersChunk(db: Database, range: { from: string; to: string }, after: ExportCursor): Promise<{ rows: Row[]; next: ExportCursor }> {
  const cols = ORDER_EXPORT_COLUMNS.filter((c) => c !== "items").map((c) => `o.${c}`).join(", ");
  const start = after ? "o.created_at >= ? AND (o.created_at > ? OR o.id > ?)" : "o.created_at >= ?";
  const binds = after ? [after.at, after.at, after.id] : [range.from];
  const { results } = await db
    .prepare(
      `SELECT o.id AS _id, ${cols},
              (SELECT group_concat(i.sku || ' ×' || i.qty, '; ') FROM order_items i WHERE i.order_id = o.id) AS items
       FROM orders o WHERE ${start} AND o.created_at < ?
       ORDER BY o.created_at, o.id LIMIT ?`,
    )
    .bind(...binds, range.to, EXPORT_CHUNK)
    .all<Row & { _id: number; created_at: string }>();
  const last = results.at(-1);
  return { rows: results, next: results.length === EXPORT_CHUNK && last ? { at: last.created_at, id: last._id } : null };
}

/** "Export selected" on the orders list: these orders (≤ 100, order_no is unique), newest first. One query. */
export async function exportOrdersByNo(db: Database, orderNos: readonly string[]): Promise<Row[]> {
  const nos = [...new Set(orderNos.map((n) => normalizeOrderNo(n)).filter((n): n is string => !!n))].slice(0, 100);
  if (!nos.length) return [];
  const cols = ORDER_EXPORT_COLUMNS.filter((c) => c !== "items").map((c) => `o.${c}`).join(", ");
  const { results } = await db
    .prepare(
      `SELECT ${cols}, (SELECT group_concat(i.sku || ' ×' || i.qty, '; ') FROM order_items i WHERE i.order_id = o.id) AS items
       FROM orders o WHERE o.order_no IN (${placeholders(nos.length)}) ORDER BY o.created_at DESC`,
    )
    .bind(...nos)
    .all<Row>();
  return results;
}

export const PRODUCT_EXPORT_COLUMNS = [
  // cost_price: data.export is sysadmin only, who has finance.view.
  "product_id", "slug", "name", "status", "audience", "category", "price", "compare_at_price", "cost_price", "currency",
  "color_name", "sku", "size", "stock", "sold_count", "created_at",
] as const;

/** One row per variant (every status), by variant id. */
export async function exportProductsChunk(db: Database, afterId: number): Promise<{ rows: Row[]; next: number | null }> {
  const { results } = await db
    .prepare(
      `SELECT v.id AS _id, p.id AS product_id, p.slug, p.name, p.status, p.audience, c.name AS category, p.price, p.compare_at_price,
              COALESCE(v.cost_price, p.cost_price) AS cost_price, p.currency, p.color_name, v.sku, v.size, v.stock, p.sold_count, p.created_at
       FROM product_variants v JOIN products p ON p.id = v.product_id LEFT JOIN categories c ON c.id = p.category_id
       WHERE v.id > ? ORDER BY v.id LIMIT ?`,
    )
    .bind(afterId, EXPORT_CHUNK)
    .all<Row & { _id: number }>();
  const last = results.at(-1);
  return { rows: results, next: results.length === EXPORT_CHUNK && last ? last._id : null };
}

/** Logged before the file starts streaming. */
export function logExport(db: Database, actor: Actor, what: "orders" | "products" | "orders_selected", details: Record<string, unknown> = {}): Promise<void> {
  return logActivity(db, actor, { action: "data.export", target: what, after: details });
}

/** One CSV line (RFC 4180). Text that a spreadsheet would run as a formula gets a leading '. */
export function csvLine(values: readonly unknown[]): string {
  return values
    .map((v) => {
      if (v === null || v === undefined) return "";
      if (typeof v === "number") return String(v);
      let s = String(v);
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    })
    .join(",") + "\r\n";
}
