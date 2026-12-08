// Reports (admin, reports.view): aggregate SQL over orders created in a date range.
// Days are Dhaka days (UTC+6). Every statement filters orders by the created_at
// index (orders_created) and runs in one db.batch().

import type { OrderSource, OrderStatus, PaymentMethod, Section } from "../constants.ts";
import type { Database } from "./client.ts";

export const REPORT_RANGES = [
  ["today", "Today"],
  ["7d", "Last 7 days"],
  ["30d", "Last 30 days"],
  ["month", "This month"],
  ["custom", "Custom"],
] as const;
export type ReportRangeId = (typeof REPORT_RANGES)[number][0];

/** Statuses that count as a sale for the product / section tables. */
export const SOLD_STATUSES: readonly OrderStatus[] = ["confirmed", "packed", "shipped", "delivered"];
const MAX_DAYS = 366;
const DHAKA_MS = 6 * 3600_000;
const DAY_MS = 86_400_000;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

export interface ReportRange {
  id: ReportRangeId;
  /** Dhaka days, inclusive, YYYY-MM-DD. */
  fromDay: string;
  toDay: string;
  /** UTC ISO bounds for created_at: from inclusive, to exclusive. */
  from: string;
  to: string;
  days: string[];
  /** A custom range that couldn't be used (fell back to 7 days). */
  invalid: boolean;
}

const dayStartMs = (day: string) => Date.parse(`${day}T00:00:00Z`) - DHAKA_MS;
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const dhakaToday = (now = new Date()) => new Date(now.getTime() + DHAKA_MS).toISOString().slice(0, 10);

/** Turns ?range=&from=&to= into Dhaka-day bounds. Unknown or bad input = last 7 days. */
export function resolveReportRange(q: { range?: string | null; from?: string | null; to?: string | null }, now = new Date()): ReportRange {
  const today = dhakaToday(now);
  const build = (id: ReportRangeId, fromDay: string, toDay: string, invalid = false): ReportRange => {
    const n = Math.round((Date.parse(toDay) - Date.parse(fromDay)) / DAY_MS) + 1;
    return {
      id, fromDay, toDay, invalid,
      from: new Date(dayStartMs(fromDay)).toISOString(),
      to: new Date(dayStartMs(toDay) + DAY_MS).toISOString(),
      days: Array.from({ length: n }, (_, i) => addDays(fromDay, i)),
    };
  };
  switch (q.range) {
    case "today": return build("today", today, today);
    case "30d": return build("30d", addDays(today, -29), today);
    case "month": return build("month", `${today.slice(0, 8)}01`, today);
    case "custom": {
      const { from, to } = q;
      const ok = !!from && !!to && YMD.test(from) && YMD.test(to) && !Number.isNaN(Date.parse(from)) && !Number.isNaN(Date.parse(to))
        && from <= to && Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) < MAX_DAYS;
      return ok ? build("custom", from!, to!) : build("7d", addDays(today, -6), today, true);
    }
    default: return build("7d", addDays(today, -6), today);
  }
}

export interface Report {
  orders: number;
  delivered: number;
  cancelled: number;
  returned: number;
  /** Sum of delivered order totals. */
  revenue: number;
  /** revenue / delivered (whole taka), null with no deliveries. */
  averageOrder: number | null;
  /** cancelled / orders, 0–1, null with no orders. */
  cancellationRate: number | null;
  /** returned / (delivered + returned), null when neither. */
  returnRate: number | null;
  perDay: { day: string; orders: number; delivered: number }[];
  topProducts: { productId: number; name: string; units: number; sales: number }[];
  bySection: { section: Section; units: number; sales: number }[];
  byPayment: { method: PaymentMethod; orders: number; delivered: number; revenue: number }[];
  /** website vs each manual source (orders.source). */
  bySource: { source: OrderSource; orders: number; delivered: number; revenue: number }[];
}

const RANGE = "o.created_at >= ? AND o.created_at < ?";
const SOLD = `o.status IN (${SOLD_STATUSES.map(() => "?").join(", ")})`;
// Accessories isn't an audience: a product counts there when its category is on the Accessories landing page.
const SECTION_SQL = `CASE WHEN EXISTS (SELECT 1 FROM section_categories sc WHERE sc.section = 'accessories' AND sc.category_id = p.category_id)
  THEN 'accessories' ELSE p.audience END`;

export async function getReport(db: Database, range: Pick<ReportRange, "from" | "to">): Promise<Report> {
  const r = [range.from, range.to];
  const [totals, perDay, top, sections, payments, sources] = await db.batch([
    db.prepare(
      `SELECT count(*) AS orders,
              coalesce(sum(o.status = 'delivered'), 0) AS delivered,
              coalesce(sum(o.status = 'cancelled'), 0) AS cancelled,
              coalesce(sum(o.status = 'returned'), 0) AS returned,
              coalesce(sum(CASE WHEN o.status = 'delivered' THEN o.total END), 0) AS revenue
       FROM orders o WHERE ${RANGE}`,
    ).bind(...r),
    db.prepare(
      `SELECT date(o.created_at, '+6 hours') AS day, count(*) AS orders, sum(o.status = 'delivered') AS delivered
       FROM orders o WHERE ${RANGE} GROUP BY day ORDER BY day`,
    ).bind(...r),
    db.prepare(
      `SELECT i.product_id AS productId, max(i.name) AS name, sum(i.qty) AS units, sum(i.qty * i.unit_price) AS sales
       FROM orders o JOIN order_items i ON i.order_id = o.id
       WHERE ${RANGE} AND ${SOLD} GROUP BY i.product_id ORDER BY units DESC, sales DESC LIMIT 10`,
    ).bind(...r, ...SOLD_STATUSES),
    db.prepare(
      `SELECT ${SECTION_SQL} AS section, sum(i.qty) AS units, sum(i.qty * i.unit_price) AS sales
       FROM orders o JOIN order_items i ON i.order_id = o.id JOIN products p ON p.id = i.product_id
       WHERE ${RANGE} AND ${SOLD} GROUP BY section ORDER BY sales DESC`,
    ).bind(...r, ...SOLD_STATUSES),
    db.prepare(
      `SELECT o.payment_method AS method, count(*) AS orders, sum(o.status = 'delivered') AS delivered,
              coalesce(sum(CASE WHEN o.status = 'delivered' THEN o.total END), 0) AS revenue
       FROM orders o WHERE ${RANGE} GROUP BY o.payment_method ORDER BY orders DESC`,
    ).bind(...r),
    db.prepare(
      `SELECT o.source AS source, count(*) AS orders, sum(o.status = 'delivered') AS delivered,
              coalesce(sum(CASE WHEN o.status = 'delivered' THEN o.total END), 0) AS revenue
       FROM orders o WHERE ${RANGE} GROUP BY o.source ORDER BY orders DESC`,
    ).bind(...r),
  ]);
  const t = totals!.results[0] as { orders: number; delivered: number; cancelled: number; returned: number; revenue: number };
  const byDay = new Map((perDay!.results as Report["perDay"]).map((d) => [d.day, d]));
  return {
    ...t,
    averageOrder: t.delivered ? Math.round(t.revenue / t.delivered) : null,
    cancellationRate: t.orders ? t.cancelled / t.orders : null,
    returnRate: t.delivered + t.returned ? t.returned / (t.delivered + t.returned) : null,
    perDay: "days" in range
      ? (range as ReportRange).days.map((day) => byDay.get(day) ?? { day, orders: 0, delivered: 0 })
      : [...byDay.values()],
    topProducts: top!.results as Report["topProducts"],
    bySection: sections!.results as Report["bySection"],
    byPayment: payments!.results as Report["byPayment"],
    bySource: sources!.results as Report["bySource"],
  };
}
