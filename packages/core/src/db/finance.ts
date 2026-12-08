// Cost + profit (finance.view: sysadmin and admins only). Routes check the permission first;
// nothing here is ever returned to a mod.
import type { OrderStatus } from "../constants.ts";
import { type ProfitBreakdown, orderProfit } from "../finance.ts";
import type { OrderFeesInput } from "../schema/finance.ts";
import { normalizeOrderNo } from "../utils/orderNo.ts";
import { logStatement } from "./activityLogs.ts";
import { type Actor, type Database, nowIso } from "./client.ts";

export interface OrderFinanceLine {
  sku: string;
  name: string;
  size: string;
  qty: number;
  unitPrice: number;
  unitCost: number | null;
  estimated: boolean;
}

export interface OrderFinance {
  currency: string;
  status: OrderStatus;
  courierFee: number | null;
  codFee: number | null;
  /** cancelled, or returned before delivery: the items went back to stock. */
  restocked: boolean;
  lines: OrderFinanceLine[];
  /** A line has no cost yet (its product has no cost price). */
  costMissing: boolean;
  /** A line's cost was filled in after the confirm (today's cost price). */
  costEstimated: boolean;
  breakdown: ProfitBreakdown;
}

/** One order's profit breakdown: order, lines, "was it delivered" in one batch (primary key + order_id indexes). */
export async function getOrderFinance(db: Database, orderNoInput: string): Promise<OrderFinance | null> {
  const orderNo = normalizeOrderNo(orderNoInput);
  if (!orderNo) return null;
  const id = "(SELECT id FROM orders WHERE order_no = ?)";
  const [o, items, delivered] = await db.batch([
    db
      .prepare(
        `SELECT status, subtotal, discount, delivery_charge, currency, courier_delivery_fee, courier_cod_fee
         FROM orders WHERE order_no = ?`,
      )
      .bind(orderNo),
    db.prepare(`SELECT sku, name, size, qty, unit_price, unit_cost, cost_estimated FROM order_items WHERE order_id = ${id} ORDER BY id`).bind(orderNo),
    db.prepare(`SELECT 1 AS x FROM order_status_history WHERE order_id = ${id} AND status = 'delivered' LIMIT 1`).bind(orderNo),
  ]);
  const r = o?.results[0] as
    | { status: OrderStatus; subtotal: number; discount: number; delivery_charge: number; currency: string; courier_delivery_fee: number | null; courier_cod_fee: number | null }
    | undefined;
  if (!r) return null;
  const lines = ((items?.results ?? []) as { sku: string; name: string; size: string; qty: number; unit_price: number; unit_cost: number | null; cost_estimated: number }[]).map(
    (l) => ({ sku: l.sku, name: l.name, size: l.size, qty: l.qty, unitPrice: l.unit_price, unitCost: l.unit_cost, estimated: l.cost_estimated === 1 && l.unit_cost !== null }),
  );
  const restocked = r.status === "cancelled" || (r.status === "returned" && !delivered?.results.length);
  const itemsCost = lines.reduce((n, l) => n + (l.unitCost ?? 0) * l.qty, 0);
  return {
    currency: r.currency,
    status: r.status,
    courierFee: r.courier_delivery_fee,
    codFee: r.courier_cod_fee,
    restocked,
    lines,
    costMissing: lines.some((l) => l.unitCost === null),
    costEstimated: lines.some((l) => l.estimated),
    breakdown: orderProfit({
      status: r.status, subtotal: r.subtotal, discount: r.discount, deliveryCharge: r.delivery_charge, itemsCost,
      courierFee: r.courier_delivery_fee, codFee: r.courier_cod_fee, restocked,
    }),
  };
}

/** Set the courier fees by hand (finance.view), logged order.fees in the same batch. */
export async function setOrderFees(db: Database, orderNoInput: string, input: OrderFeesInput, actor: Actor): Promise<{ ok: boolean }> {
  const orderNo = normalizeOrderNo(orderNoInput);
  if (!orderNo) return { ok: false };
  const before = await db
    .prepare("SELECT courier_delivery_fee AS courierFee, courier_cod_fee AS codFee FROM orders WHERE order_no = ?")
    .bind(orderNo)
    .first<{ courierFee: number | null; codFee: number | null }>();
  if (!before) return { ok: false };
  const at = nowIso();
  await db.batch([
    db.prepare("UPDATE orders SET courier_delivery_fee = ?, courier_cod_fee = ?, updated_at = ? WHERE order_no = ?").bind(input.courierFee, input.codFee, at, orderNo),
    logStatement(db, actor, { action: "order.fees", target: `order:${orderNo}`, before, after: input }, at),
  ]);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Profit report (Reports → Profit, finance.view). Orders created in the range (orders_created index),
// counted when they ended: delivered (a sale), returned or cancelled (fees lost, cost lost only when
// returned after delivery). Same rules as orderProfit. Open orders (confirmed → shipped) are left out.
// ---------------------------------------------------------------------------

/** One row per ended order in the range. Params: from, to (UTC ISO). */
const PROFIT_ORDERS = `
  WITH po AS (
    SELECT o.id, o.source, date(o.created_at, '+6 hours') AS day, o.status,
      CASE WHEN o.status = 'delivered' THEN o.total ELSE 0 END AS revenue,
      COALESCE(o.courier_delivery_fee, 0) + COALESCE(o.courier_cod_fee, 0) AS fees,
      CASE WHEN o.status = 'delivered'
             OR (o.status = 'returned' AND EXISTS (SELECT 1 FROM order_status_history h WHERE h.order_id = o.id AND h.status = 'delivered'))
           THEN (SELECT COALESCE(SUM(i.unit_cost * i.qty), 0) FROM order_items i WHERE i.order_id = o.id) ELSE 0 END AS cost,
      CASE WHEN o.status = 'delivered' THEN (SELECT COUNT(*) FROM order_items i WHERE i.order_id = o.id AND i.unit_cost IS NULL) ELSE 0 END AS missing,
      CASE WHEN o.status = 'delivered' THEN (SELECT COUNT(*) FROM order_items i WHERE i.order_id = o.id AND i.cost_estimated = 1) ELSE 0 END AS estimated
    FROM orders o
    WHERE o.created_at >= ? AND o.created_at < ? AND o.status IN ('delivered', 'returned', 'cancelled')
  )`;

export interface ProfitReport {
  /** Delivered order totals (items − discount + delivery charge). */
  revenue: number;
  itemsCost: number;
  courierFees: number;
  /** revenue − items cost − courier fees. */
  grossProfit: number;
  expenses: number;
  netProfit: number;
  /** grossProfit ÷ revenue, 0–1, null without revenue. */
  margin: number | null;
  delivered: number;
  /** Returned/cancelled orders that cost money (fees or items). */
  lossOrders: number;
  lossTotal: number;
  /** Delivered order lines with no cost price (counted as 0) / filled in later. */
  linesMissingCost: number;
  linesEstimated: number;
  /** "day" for ranges up to 62 days, else "month". */
  period: "day" | "month";
  perPeriod: { key: string; revenue: number; profit: number }[];
  bySource: { source: string; delivered: number; revenue: number; profit: number }[];
  /** Delivered lines at item prices (before order discounts and fees). */
  topProducts: { productId: number; name: string; units: number; sales: number; cost: number; profit: number; margin: number | null; missingCost: boolean }[];
}

export async function getProfitReport(
  db: Database,
  range: { from: string; to: string; fromDay: string; toDay: string; days: string[] },
): Promise<ProfitReport> {
  const r = [range.from, range.to];
  const period: "day" | "month" = range.days.length > 62 ? "month" : "day";
  const key = period === "day" ? "day" : "substr(day, 1, 7)";
  const [totals, perPeriod, sources, top, exp] = await db.batch([
    db.prepare(
      `${PROFIT_ORDERS}
       SELECT COALESCE(SUM(revenue), 0) AS revenue, COALESCE(SUM(cost), 0) AS cost, COALESCE(SUM(fees), 0) AS fees,
              COALESCE(SUM(status = 'delivered'), 0) AS delivered,
              COALESCE(SUM(status <> 'delivered' AND cost + fees > 0), 0) AS loss_orders,
              COALESCE(SUM(CASE WHEN status <> 'delivered' THEN cost + fees END), 0) AS loss_total,
              COALESCE(SUM(missing), 0) AS missing, COALESCE(SUM(estimated), 0) AS estimated
       FROM po`,
    ).bind(...r),
    db.prepare(`${PROFIT_ORDERS} SELECT ${key} AS key, SUM(revenue) AS revenue, SUM(revenue - cost - fees) AS profit FROM po GROUP BY key ORDER BY key`).bind(...r),
    db.prepare(
      `${PROFIT_ORDERS} SELECT source, SUM(status = 'delivered') AS delivered, SUM(revenue) AS revenue, SUM(revenue - cost - fees) AS profit
       FROM po GROUP BY source ORDER BY profit DESC`,
    ).bind(...r),
    db.prepare(
      `SELECT i.product_id AS productId, max(i.name) AS name, SUM(i.qty) AS units, SUM(i.qty * i.unit_price) AS sales,
              COALESCE(SUM(i.qty * i.unit_cost), 0) AS cost, SUM(i.unit_cost IS NULL) AS missing
       FROM orders o JOIN order_items i ON i.order_id = o.id
       WHERE o.created_at >= ? AND o.created_at < ? AND o.status = 'delivered'
       GROUP BY i.product_id ORDER BY (sales - cost) DESC LIMIT 10`,
    ).bind(...r),
    db.prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE date >= ? AND date <= ?").bind(range.fromDay, range.toDay),
  ]);
  const t = totals!.results[0] as { revenue: number; cost: number; fees: number; delivered: number; loss_orders: number; loss_total: number; missing: number; estimated: number };
  const expenses = (exp!.results[0] as { total: number }).total;
  const grossProfit = t.revenue - t.cost - t.fees;
  const keys = period === "day" ? range.days : [...new Set(range.days.map((d) => d.slice(0, 7)))];
  const byKey = new Map((perPeriod!.results as { key: string; revenue: number; profit: number }[]).map((p) => [p.key, p]));
  return {
    revenue: t.revenue,
    itemsCost: t.cost,
    courierFees: t.fees,
    grossProfit,
    expenses,
    netProfit: grossProfit - expenses,
    margin: t.revenue ? grossProfit / t.revenue : null,
    delivered: t.delivered,
    lossOrders: t.loss_orders,
    lossTotal: t.loss_total,
    linesMissingCost: t.missing,
    linesEstimated: t.estimated,
    period,
    perPeriod: keys.map((k) => byKey.get(k) ?? { key: k, revenue: 0, profit: 0 }),
    bySource: sources!.results as ProfitReport["bySource"],
    topProducts: (top!.results as { productId: number; name: string; units: number; sales: number; cost: number; missing: number }[]).map((p) => ({
      productId: p.productId, name: p.name, units: p.units, sales: p.sales, cost: p.cost, profit: p.sales - p.cost,
      margin: p.sales ? (p.sales - p.cost) / p.sales : null, missingCost: p.missing > 0,
    })),
  };
}
