// Size-wise sales (Reports → Sizes, reports.view). Aggregates over orders created in the range
// (orders_created index) joined to their lines; stock from product_variants (small table).
import { DEFAULT_CURRENCY } from "../constants.ts";
import { compareSizes } from "../sizes.ts";
import type { Database } from "./client.ts";
import { SOLD_STATUSES } from "./reports.ts";

/** delivered = only delivered orders; confirmed = confirmed, packed, shipped and delivered. */
export type SizeBasis = "delivered" | "confirmed";

export interface SizeRow {
  size: string;
  units: number;
  /** Units of returned orders, and returned ÷ (delivered + returned) units. */
  returned: number;
  returnRate: number | null;
}

export interface SizeReport {
  basis: SizeBasis;
  /** Every size seen (sold or in stock), in size order. */
  sizes: string[];
  overall: SizeRow[];
  /** categories × sizes (units), most units first. Empty when a category filter is set. */
  byCategory: { categoryId: number; name: string; total: number; units: Record<string, number> }[];
  /** Top 25 products × sizes (units). */
  byProduct: { productId: number; name: string; total: number; units: Record<string, number> }[];
  /** Active products: stock now vs units sold (confirmed → delivered) in the last 30 days, per size. */
  stockVsSold: { size: string; stock: number; sold30: number; daysOfStock: number | null }[];
  currency: string;
}

const RANGE = "o.created_at >= ? AND o.created_at < ?";

export async function getSizeReport(
  db: Database,
  range: { from: string; to: string },
  opts: { basis: SizeBasis; categoryId?: number },
  now = new Date(),
): Promise<SizeReport> {
  const statuses = opts.basis === "delivered" ? ["delivered"] : [...SOLD_STATUSES];
  const inStatus = `o.status IN (${statuses.map(() => "?").join(", ")})`;
  const cat = opts.categoryId ? " AND p.category_id = ?" : "";
  const catP = opts.categoryId ? [opts.categoryId] : [];
  const r = [range.from, range.to];
  const since30 = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const sold = SOLD_STATUSES.map(() => "?").join(", ");
  const statements = [
    // Units per size (basis) + returned / delivered units for the return rate.
    db.prepare(
      `SELECT i.size, SUM(CASE WHEN ${inStatus} THEN i.qty ELSE 0 END) AS units,
              SUM(CASE WHEN o.status = 'returned' THEN i.qty ELSE 0 END) AS returned,
              SUM(CASE WHEN o.status = 'delivered' THEN i.qty ELSE 0 END) AS delivered
       FROM orders o JOIN order_items i ON i.order_id = o.id JOIN products p ON p.id = i.product_id
       WHERE ${RANGE} AND o.status IN (${[...new Set([...statuses, "delivered", "returned"])].map(() => "?").join(", ")})${cat}
       GROUP BY i.size`,
    ).bind(...statuses, ...r, ...new Set([...statuses, "delivered", "returned"]), ...catP),
    db.prepare(
      `SELECT i.product_id AS id, max(i.name) AS name, i.size, SUM(i.qty) AS units
       FROM orders o JOIN order_items i ON i.order_id = o.id JOIN products p ON p.id = i.product_id
       WHERE ${RANGE} AND ${inStatus}${cat} GROUP BY i.product_id, i.size LIMIT 5000`,
    ).bind(...r, ...statuses, ...catP),
    db.prepare(
      `SELECT v.size, SUM(v.stock) AS stock FROM product_variants v JOIN products p ON p.id = v.product_id
       WHERE p.status = 'active'${cat} GROUP BY v.size`,
    ).bind(...catP),
    db.prepare(
      `SELECT i.size, SUM(i.qty) AS units FROM orders o JOIN order_items i ON i.order_id = o.id JOIN products p ON p.id = i.product_id
       WHERE o.created_at >= ? AND o.status IN (${sold})${cat} GROUP BY i.size`,
    ).bind(since30, ...SOLD_STATUSES, ...catP),
  ];
  if (!opts.categoryId) {
    statements.push(
      db.prepare(
        `SELECT p.category_id AS id, c.name, i.size, SUM(i.qty) AS units
         FROM orders o JOIN order_items i ON i.order_id = o.id JOIN products p ON p.id = i.product_id JOIN categories c ON c.id = p.category_id
         WHERE ${RANGE} AND ${inStatus} GROUP BY p.category_id, i.size`,
      ).bind(...r, ...statuses),
    );
  }
  const [overallR, productR, stockR, sold30R, catR] = await db.batch(statements);

  const overallRows = (overallR!.results as { size: string; units: number; returned: number; delivered: number }[]).filter((x) => x.units || x.returned);
  const stock = new Map((stockR!.results as { size: string; stock: number }[]).map((x) => [x.size, x.stock]));
  const sold30 = new Map((sold30R!.results as { size: string; units: number }[]).map((x) => [x.size, x.units]));
  const sizes = [...new Set([...overallRows.map((x) => x.size), ...stock.keys(), ...sold30.keys()])].sort(compareSizes);

  const matrix = (rows: { id: number; name: string; size: string; units: number }[]) => {
    const m = new Map<number, { id: number; name: string; total: number; units: Record<string, number> }>();
    for (const x of rows) {
      const e = m.get(x.id) ?? { id: x.id, name: x.name, total: 0, units: {} };
      e.units[x.size] = (e.units[x.size] ?? 0) + x.units;
      e.total += x.units;
      m.set(x.id, e);
    }
    return [...m.values()].sort((a, b) => b.total - a.total);
  };

  return {
    basis: opts.basis,
    sizes,
    overall: overallRows
      .map((x) => ({ size: x.size, units: x.units, returned: x.returned, returnRate: x.delivered + x.returned ? x.returned / (x.delivered + x.returned) : null }))
      .sort((a, b) => compareSizes(a.size, b.size)),
    byCategory: catR ? matrix(catR.results as never).map(({ id, ...e }) => ({ categoryId: id, ...e })) : [],
    byProduct: matrix(productR!.results as never).slice(0, 25).map(({ id, ...e }) => ({ productId: id, ...e })),
    stockVsSold: sizes
      .map((size) => {
        const s = stock.get(size) ?? 0;
        const n = sold30.get(size) ?? 0;
        return { size, stock: s, sold30: n, daysOfStock: n ? Math.round(s / (n / 30)) : null };
      })
      .filter((x) => x.stock || x.sold30),
    currency: DEFAULT_CURRENCY,
  };
}
