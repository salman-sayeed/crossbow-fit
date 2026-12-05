// Orders booked through a courier API (Step 2): booking lock, booking fields, courier events.
// Indexes: orders_order_no, orders_courier_consignment, orders_courier_sync, courier_events_dedupe / _order.
import type { CourierProviderId, OrderStatus } from "../constants.ts";
import { normalizeOrderNo } from "../utils/orderNo.ts";
import { logStatement } from "./activityLogs.ts";
import { type Actor, type Database, nowIso, parseJson } from "./client.ts";

export interface CourierLocationRow {
  cityId: number;
  zoneId: number;
  areaId: number | null;
  label: string;
}

export interface CourierOrder {
  id: number;
  orderNo: string;
  status: OrderStatus;
  customerName: string;
  customerPhone: string;
  customerAltPhone: string | null;
  addressFull: string;
  district: string;
  addressNote: string | null;
  codAmount: number;
  items: { name: string; size: string; qty: number }[];
  provider: CourierProviderId | null;
  consignmentId: string | null;
  deliveryFee: number | null;
  codFee: number | null;
  bookedAt: string | null;
  lastStatus: string | null;
  lastEventAt: string | null;
  location: CourierLocationRow | null;
  lockAt: string | null;
  flags: string[];
}

/** Statuses that may be sent to a courier. */
export const BOOKABLE_STATUSES: readonly OrderStatus[] = ["confirmed", "packed"];
/** A booking older than this is treated as abandoned (Worker died mid-call). */
const LOCK_MS = 2 * 60 * 1000;

type Row = {
  id: number; order_no: string; status: OrderStatus; customer_name: string; customer_phone: string; customer_alt_phone: string | null;
  address_full: string; address_district: string; address_note: string | null; payment_cod_amount: number;
  courier_provider: CourierProviderId | null; courier_consignment_id: string | null; courier_delivery_fee: number | null; courier_cod_fee: number | null;
  courier_booked_at: string | null; courier_last_status: string | null; courier_last_event_at: string | null; courier_location: string | null;
  courier_lock_at: string | null; flags: string;
};
const COLS = `id, order_no, status, customer_name, customer_phone, customer_alt_phone, address_full, address_district, address_note,
  payment_cod_amount, courier_provider, courier_consignment_id, courier_delivery_fee, courier_cod_fee, courier_booked_at,
  courier_last_status, courier_last_event_at, courier_location, courier_lock_at, flags`;

/** Orders by number, with their lines (one statement for orders, one IN query for items). */
export async function getCourierOrders(db: Database, orderNos: string[]): Promise<CourierOrder[]> {
  const nos = [...new Set(orderNos.map((n) => normalizeOrderNo(n)).filter((n): n is string => !!n))].slice(0, 50);
  if (!nos.length) return [];
  const marks = nos.map(() => "?").join(", ");
  const { results } = await db.prepare(`SELECT ${COLS} FROM orders WHERE order_no IN (${marks})`).bind(...nos).all<Row>();
  if (!results.length) return [];
  const ids = results.map((r) => r.id);
  const items = await db
    .prepare(`SELECT order_id, name, size, qty FROM order_items WHERE order_id IN (${ids.map(() => "?").join(", ")}) ORDER BY id`)
    .bind(...ids)
    .all<{ order_id: number; name: string; size: string; qty: number }>();
  const byOrder = new Map<number, CourierOrder["items"]>();
  for (const i of items.results) byOrder.set(i.order_id, [...(byOrder.get(i.order_id) ?? []), { name: i.name, size: i.size, qty: i.qty }]);
  const out = results.map((r) => toOrder(r, byOrder.get(r.id) ?? []));
  return nos.map((n) => out.find((o) => o.orderNo === n)).filter((o): o is CourierOrder => !!o);
}

export async function getCourierOrder(db: Database, orderNo: string): Promise<CourierOrder | null> {
  return (await getCourierOrders(db, [orderNo]))[0] ?? null;
}

function toOrder(r: Row, items: CourierOrder["items"]): CourierOrder {
  return {
    id: r.id, orderNo: r.order_no, status: r.status, customerName: r.customer_name, customerPhone: r.customer_phone,
    customerAltPhone: r.customer_alt_phone, addressFull: r.address_full, district: r.address_district, addressNote: r.address_note,
    codAmount: r.payment_cod_amount, items, provider: r.courier_provider, consignmentId: r.courier_consignment_id,
    deliveryFee: r.courier_delivery_fee, codFee: r.courier_cod_fee, bookedAt: r.courier_booked_at, lastStatus: r.courier_last_status,
    lastEventAt: r.courier_last_event_at, location: parseJson<CourierLocationRow | null>(r.courier_location, null), lockAt: r.courier_lock_at,
    flags: parseJson<string[]>(r.flags, []),
  };
}

/** Take the booking lock: only one booking per order at a time, and never on a booked order. */
export async function claimBookingLock(db: Database, orderId: number, now = new Date()): Promise<boolean> {
  const r = await db
    .prepare(
      `UPDATE orders SET courier_lock_at = ? WHERE id = ? AND courier_consignment_id IS NULL
         AND status IN ('confirmed', 'packed') AND (courier_lock_at IS NULL OR courier_lock_at < ?)`,
    )
    .bind(nowIso(now), orderId, nowIso(new Date(now.getTime() - LOCK_MS)))
    .run();
  return r.meta.changes === 1;
}

export interface SavedBooking {
  provider: CourierProviderId;
  label: string;
  consignmentId: string;
  trackingCode: string;
  deliveryFee: number | null;
  codFee: number | null;
  weightGrams: number;
  codAmount: number;
}

/** Booked: store the consignment, show it as the courier, release the lock, log order.courier_book. */
export async function saveBooking(db: Database, actor: Actor, order: CourierOrder, b: SavedBooking, location: CourierLocationRow | null): Promise<void> {
  const at = nowIso();
  await db.batch([
    db
      .prepare(
        `UPDATE orders SET courier_provider = ?, courier_consignment_id = ?, courier_delivery_fee = ?, courier_cod_fee = ?,
           courier_booked_at = ?, courier_last_status = 'booked', courier_last_event_at = ?, courier_location = ?, courier_lock_at = NULL,
           courier_name = ?, courier_tracking_id = ?, updated_at = ?
         WHERE id = ?`,
      )
      .bind(b.provider, b.consignmentId, b.deliveryFee, b.codFee, at, at, location ? JSON.stringify(location) : null, b.label, b.trackingCode, at, order.id),
    logStatement(db, actor, {
      action: "order.courier_book",
      target: `order:${order.orderNo}`,
      after: { provider: b.provider, consignmentId: b.consignmentId, deliveryFee: b.deliveryFee, codFee: b.codFee, weightGrams: b.weightGrams, codAmount: b.codAmount },
    }, at),
  ]);
}

/** Booking failed: release the lock, keep the location correction, log order.courier_book_failed (reason only). */
export async function releaseBooking(db: Database, actor: Actor, order: CourierOrder, provider: CourierProviderId, reason: string, location: CourierLocationRow | null): Promise<void> {
  const at = nowIso();
  await db.batch([
    db.prepare("UPDATE orders SET courier_lock_at = NULL, courier_location = COALESCE(?, courier_location) WHERE id = ?").bind(location ? JSON.stringify(location) : null, order.id),
    logStatement(db, actor, { action: "order.courier_book_failed", target: `order:${order.orderNo}`, after: { provider, reason } }, at),
  ]);
}

/** Cancelled at the courier: forget the booking (it can be booked again). Logged order.courier_cancel. */
export async function clearBooking(db: Database, actor: Actor, order: CourierOrder, reason: string): Promise<void> {
  const at = nowIso();
  await db.batch([
    db
      .prepare(
        `UPDATE orders SET courier_provider = NULL, courier_consignment_id = NULL, courier_delivery_fee = NULL, courier_cod_fee = NULL,
           courier_booked_at = NULL, courier_last_status = NULL, courier_last_event_at = NULL, courier_synced_at = NULL,
           courier_name = NULL, courier_tracking_id = NULL, updated_at = ?
         WHERE id = ? AND courier_consignment_id = ?`,
      )
      .bind(at, order.id, order.consignmentId),
    logStatement(db, actor, { action: "order.courier_cancel", target: `order:${order.orderNo}`, before: { provider: order.provider, consignmentId: order.consignmentId }, after: { reason } }, at),
  ]);
}

/** Return pickup / exchange / a failed call: activity log + a courier event row for the order timeline. */
export async function logCourierAction(
  db: Database,
  actor: Actor,
  order: CourierOrder,
  action: "order.courier_return" | "order.courier_exchange" | "order.courier_cancel_failed" | "order.courier_return_failed" | "order.courier_exchange_failed",
  after: Record<string, unknown>,
  event?: { provider: CourierProviderId; consignmentId: string; name: string; summary: string },
): Promise<void> {
  const at = nowIso();
  await db.batch([
    logStatement(db, actor, { action, target: `order:${order.orderNo}`, after }, at),
    ...(event
      ? [
          db
            .prepare("INSERT INTO courier_events (order_id, provider, consignment_id, event, at, summary, received_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
            .bind(order.id, event.provider, event.consignmentId, event.name, at, event.summary, at),
        ]
      : []),
  ]);
}

// ---- webhooks and polling ----

export interface EventTarget {
  id: number;
  orderNo: string;
  status: OrderStatus;
  consignmentId: string | null;
  codCollected: boolean;
  codAmount: number;
  flags: string[];
}

/** The order a courier event belongs to: by consignment (main booking), else by our order number on that provider. */
export async function findOrderForEvent(db: Database, provider: CourierProviderId, consignmentId: string, orderNo: string | null): Promise<EventTarget | null> {
  const sel = "SELECT id, order_no, status, courier_consignment_id, payment_cod_collected, payment_cod_amount, flags FROM orders";
  type R = { id: number; order_no: string; status: OrderStatus; courier_consignment_id: string | null; payment_cod_collected: number; payment_cod_amount: number; flags: string };
  let r = await db.prepare(`${sel} WHERE courier_provider = ? AND courier_consignment_id = ?`).bind(provider, consignmentId).first<R>();
  const no = orderNo ? normalizeOrderNo(orderNo) : null;
  if (!r && no) r = await db.prepare(`${sel} WHERE order_no = ? AND courier_provider = ?`).bind(no, provider).first<R>(); // return / exchange consignments
  return r ? { id: r.id, orderNo: r.order_no, status: r.status, consignmentId: r.courier_consignment_id, codCollected: r.payment_cod_collected === 1, codAmount: r.payment_cod_amount, flags: parseJson<string[]>(r.flags, []) } : null;
}

/** Store one event. false = we already had it (webhook retried): do nothing more. */
export async function recordCourierEvent(
  db: Database,
  e: { orderId: number | null; provider: CourierProviderId; consignmentId: string; event: string; at: string; summary: string | null },
  now = new Date(),
): Promise<boolean> {
  const r = await db
    .prepare("INSERT INTO courier_events (order_id, provider, consignment_id, event, at, summary, received_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
    .bind(e.orderId, e.provider, e.consignmentId, e.event.slice(0, 60), e.at, e.summary?.slice(0, 200) ?? null, nowIso(now))
    .run();
  return r.meta.changes === 1;
}

/** Last courier news on the main booking (only for its own consignment, and never older news over newer). Adds flags once. */
export async function touchCourierStatus(db: Database, orderId: number, consignmentId: string, event: string, at: string, addFlags: string[] = []): Promise<void> {
  const stmts = [
    db
      .prepare(
        `UPDATE orders SET courier_last_status = ?, courier_last_event_at = ?
         WHERE id = ? AND courier_consignment_id = ? AND (courier_last_event_at IS NULL OR courier_last_event_at <= ?)`,
      )
      .bind(event, at, orderId, consignmentId, at),
  ];
  for (const f of addFlags) {
    stmts.push(
      db
        .prepare("UPDATE orders SET flags = json_insert(flags, '$[#]', ?) WHERE id = ? AND NOT EXISTS (SELECT 1 FROM json_each(orders.flags) WHERE value = ?)")
        .bind(f, orderId, f),
    );
  }
  await db.batch(stmts);
}

export async function listCourierEvents(db: Database, orderId: number, limit = 50): Promise<{ provider: string; consignmentId: string; event: string; at: string; summary: string | null }[]> {
  const { results } = await db
    .prepare("SELECT provider, consignment_id, event, at, summary FROM courier_events WHERE order_id = ? ORDER BY id DESC LIMIT ?")
    .bind(orderId, limit)
    .all<{ provider: string; consignment_id: string; event: string; at: string; summary: string | null }>();
  return results.map((r) => ({ provider: r.provider, consignmentId: r.consignment_id, event: r.event, at: r.at, summary: r.summary }));
}

/**
 * Orders to poll (cron every 30 min): booked and not finished (confirmed / packed / shipped), not polled for `pollEveryMs`,
 * and either from a courier without webhooks (Pathao, Steadfast without a token) or with no webhook news for 6 h.
 */
export async function listOrdersToSync(
  db: Database,
  limit: number,
  now = new Date(),
  noWebhook: readonly CourierProviderId[] = [],
  pollEveryMs = 2 * 60 * 60 * 1000,
): Promise<{ orderNo: string; provider: CourierProviderId; consignmentId: string; lastStatus: string | null }[]> {
  const silent = nowIso(new Date(now.getTime() - 6 * 60 * 60 * 1000));
  const polled = nowIso(new Date(now.getTime() - pollEveryMs));
  const marks = noWebhook.map(() => "?").join(", ");
  const { results } = await db
    .prepare(
      `SELECT order_no, courier_provider, courier_consignment_id, courier_last_status FROM orders
       WHERE status IN ('confirmed', 'packed', 'shipped') AND courier_consignment_id IS NOT NULL
         AND (courier_synced_at IS NULL OR courier_synced_at < ?)
         AND (courier_last_event_at < ?${noWebhook.length ? ` OR courier_provider IN (${marks})` : ""})
       ORDER BY courier_synced_at IS NOT NULL, courier_synced_at LIMIT ?`,
    )
    .bind(polled, silent, ...noWebhook, limit)
    .all<{ order_no: string; courier_provider: CourierProviderId; courier_consignment_id: string; courier_last_status: string | null }>();
  return results.map((r) => ({ orderNo: r.order_no, provider: r.courier_provider, consignmentId: r.courier_consignment_id, lastStatus: r.courier_last_status }));
}

export async function markCourierSynced(db: Database, orderNo: string, now = new Date()): Promise<void> {
  await db.prepare("UPDATE orders SET courier_synced_at = ? WHERE order_no = ?").bind(nowIso(now), orderNo).run();
}
