// Booking, cancel, return pickup, exchange, webhooks and the fallback poll. Admin only.
// Nothing is booked without a person clicking Confirm (the admin routes call bookOrder only from that click).
import type { CourierProviderId, OrderStatus } from "../constants.ts";
import type { Actor, Database } from "../db/client.ts";
import {
  BOOKABLE_STATUSES, type CourierLocationRow, type CourierOrder, type EventTarget,
  claimBookingLock, clearBooking, findOrderForEvent, getCourierOrder, listOrdersToSync, logCourierAction,
  markCourierSynced, recordCourierEvent, releaseBooking, saveBooking, touchCourierStatus,
} from "../db/courierOrders.ts";
import { type IntegrationRow, breakerState, getIntegrationRow, listIntegrationRows } from "../db/integrations.ts";
import { markCodCollected, updateOrderStatus } from "../db/orders.ts";
import type { CarrybeeConfig } from "./carrybee.ts";
import { type CourierContext, guardedCall } from "./phoneCheck.ts";
import { type ProviderConfigs, courierProviders } from "./providers.ts";
import type { CourierEvent, CourierProvider } from "./types.ts";

const SYSTEM: Actor = { id: null };
export const DEFAULT_WEIGHT_GRAMS = 500;

type Fail = { ok: false; reason: string };

function configsFrom(rows: IntegrationRow[]): ProviderConfigs {
  const store = (id: CourierProviderId) => {
    const v = rows.find((r) => r.provider === id)?.config.storeId;
    return typeof v === "string" && v ? v : null;
  };
  return { carrybee: { storeId: store("carrybee") } satisfies CarrybeeConfig, pathao: { storeId: store("pathao") } };
}

export interface ProviderOption {
  id: CourierProviderId;
  label: string;
  capabilities: CourierProvider["capabilities"];
  returnPickupWhen: readonly OrderStatus[];
  /** off = switched off on Integrations; open = paused by the breaker. */
  state: "closed" | "open" | "off";
  isDefault: boolean;
  /** Why booking can't work yet (e.g. no pickup store), or null. */
  setupNeeded: string | null;
}

/** Configured couriers for the order page / Integrations, with their state. */
export async function listCourierOptions(db: Database, ctx: CourierContext, now = new Date()): Promise<ProviderOption[]> {
  const rows = await listIntegrationRows(db);
  const configs = configsFrom(rows);
  return courierProviders(ctx, configs, db).map((p) => {
    const row = rows.find((r) => r.provider === p.id);
    return {
      id: p.id,
      label: p.label,
      capabilities: p.capabilities,
      returnPickupWhen: p.returnPickupWhen,
      state: row ? breakerState(row, now) : "closed",
      isDefault: row?.isDefault ?? false,
      setupNeeded: (p.id === "carrybee" && !configs.carrybee?.storeId) || (p.id === "pathao" && !configs.pathao?.storeId) ? "Choose the pickup store on the Integrations page" : null,
    };
  });
}

async function loadProvider(db: Database, ctx: CourierContext, id: CourierProviderId, now: Date): Promise<{ ok: true; provider: CourierProvider; row: IntegrationRow } | Fail> {
  const rows = await listIntegrationRows(db);
  const provider = courierProviders(ctx, configsFrom(rows), db).find((p) => p.id === id);
  if (!provider) return { ok: false, reason: "That courier has no API keys set" };
  const row = rows.find((r) => r.provider === id) ?? (await getIntegrationRow(db, id));
  const state = breakerState(row, now);
  if (state === "off") return { ok: false, reason: `${provider.label} is switched off on the Integrations page` };
  if (state === "open") return { ok: false, reason: `${provider.label} is paused after repeated failures (until ${row.disabledUntil})` };
  return { ok: true, provider, row };
}

const describe = (o: CourierOrder) => o.items.map((i) => `${i.qty} × ${i.name}${i.size ? ` (${i.size})` : ""}`).join(", ");
const itemCount = (o: CourierOrder) => o.items.reduce((n, i) => n + i.qty, 0);
const fullAddress = (o: CourierOrder) => (o.addressFull.toLowerCase().includes(o.district.toLowerCase()) ? o.addressFull : `${o.addressFull}, ${o.district}`);

// ---- preview + book ----

export interface BookingPreview {
  orderNo: string;
  status: OrderStatus;
  name: string;
  phone: string;
  address: string;
  codAmount: number;
  weightGrams: number;
  note: string;
  description: string;
  /** The admin's earlier correction, else the courier's guess from the address, else null (pick by hand). */
  location: CourierLocationRow | { cityId: number; zoneId: number; areaId: null; label: "" } | null;
  locationSource: "saved" | "resolved" | "none";
  /** Why this order can't be booked now, or null. */
  blocked: string | null;
}

export async function previewBooking(db: Database, ctx: CourierContext, orderNo: string, providerId: CourierProviderId): Promise<BookingPreview | Fail> {
  const now = ctx.now?.() ?? new Date();
  const o = await getCourierOrder(db, orderNo);
  if (!o) return { ok: false, reason: "Order not found" };
  const blocked = !BOOKABLE_STATUSES.includes(o.status) ? "Only confirmed or packed orders can be sent" : o.consignmentId ? "Already booked" : null;
  let location: BookingPreview["location"] = o.location;
  let locationSource: BookingPreview["locationSource"] = o.location ? "saved" : "none";
  if (!location && !blocked) {
    const p = await loadProvider(db, ctx, providerId, now);
    if (p.ok && p.provider.capabilities.locations) {
      const r = await guardedCall(db, p.row, () => p.provider.resolveLocation(fullAddress(o)), now);
      if (r.ok && r.data) {
        location = { ...r.data, areaId: null, label: "" };
        locationSource = "resolved";
      }
    }
  }
  return {
    orderNo: o.orderNo, status: o.status, name: o.customerName, phone: o.customerPhone, address: fullAddress(o), codAmount: o.codAmount,
    weightGrams: DEFAULT_WEIGHT_GRAMS, note: o.addressNote ?? "", description: describe(o), location, locationSource, blocked,
  };
}

export interface BookInput {
  provider: CourierProviderId;
  weightGrams: number;
  note: string | null;
  location: CourierLocationRow | null;
}

export type BookResult =
  | { ok: true; consignmentId: string; deliveryFee: number | null; codFee: number | null }
  | { ok: false; reason: string; retryable: boolean };

export async function bookOrder(db: Database, ctx: CourierContext, actor: Actor, orderNo: string, input: BookInput): Promise<BookResult> {
  const now = ctx.now?.() ?? new Date();
  const o = await getCourierOrder(db, orderNo);
  if (!o) return { ok: false, reason: "Order not found", retryable: false };
  if (o.consignmentId) return { ok: false, reason: `Already booked (${o.consignmentId})`, retryable: false };
  if (!BOOKABLE_STATUSES.includes(o.status)) return { ok: false, reason: "Only confirmed or packed orders can be sent", retryable: false };
  const p = await loadProvider(db, ctx, input.provider, now);
  if (!p.ok) return { ok: false, reason: p.reason, retryable: false };
  if (!p.provider.capabilities.book) return { ok: false, reason: `${p.provider.label} booking isn't available yet`, retryable: false };
  if (!(await claimBookingLock(db, o.id, now))) return { ok: false, reason: "This order is being sent right now (or was just booked). Reload the page.", retryable: false };

  const r = await guardedCall(db, p.row, () => p.provider.book({
    orderNo: o.orderNo, recipientName: o.customerName, recipientPhone: o.customerPhone, recipientAltPhone: o.customerAltPhone,
    address: fullAddress(o), codAmount: o.codAmount, weightGrams: input.weightGrams, itemCount: itemCount(o),
    description: describe(o), note: input.note, location: input.location,
  }), now);

  if (!r.ok) {
    await releaseBooking(db, actor, o, input.provider, r.reason, input.location);
    ctx.onProblem?.({ orderNo: o.orderNo, problem: `Booking failed: ${r.reason}`, provider: p.provider.label });
    return { ok: false, reason: r.reason, retryable: r.kind !== "rejected" && r.kind !== "unauthorized" };
  }
  try {
    await saveBooking(db, actor, o, {
      provider: input.provider, label: p.provider.label, consignmentId: r.data.consignmentId, trackingCode: r.data.trackingCode,
      deliveryFee: r.data.deliveryFee, codFee: r.data.codFee, weightGrams: input.weightGrams, codAmount: o.codAmount,
    }, input.location);
  } catch (err) {
    // The parcel IS booked at the courier: say so, so nobody books it twice. The lock expires by itself.
    console.error("saving a courier booking failed", err);
    ctx.onProblem?.({ orderNo: o.orderNo, problem: `Booked as ${r.data.consignmentId} but not saved: enter it manually`, provider: p.provider.label });
    return { ok: false, reason: `Booked at ${p.provider.label} as ${r.data.consignmentId}, but saving it failed: enter it manually (courier + tracking ID)`, retryable: false };
  }
  return { ok: true, consignmentId: r.data.consignmentId, deliveryFee: r.data.deliveryFee, codFee: r.data.codFee };
}

// ---- after booking ----

async function bookedOrder(db: Database, ctx: CourierContext, orderNo: string, now: Date) {
  const o = await getCourierOrder(db, orderNo);
  if (!o) return { ok: false as const, reason: "Order not found" };
  if (!o.provider || !o.consignmentId) return { ok: false as const, reason: "This order isn't booked through a courier API" };
  const p = await loadProvider(db, ctx, o.provider, now);
  return p.ok ? { ok: true as const, o, p } : p;
}

export async function cancelBooking(db: Database, ctx: CourierContext, actor: Actor, orderNo: string, reason: string): Promise<{ ok: true } | Fail> {
  const now = ctx.now?.() ?? new Date();
  const b = await bookedOrder(db, ctx, orderNo, now);
  if (!b.ok) return b;
  if (!b.p.provider.capabilities.cancel) return { ok: false, reason: `${b.p.provider.label} can't cancel through the API` };
  const r = await guardedCall(db, b.p.row, () => b.p.provider.cancel(b.o.consignmentId!, reason), now);
  if (!r.ok) {
    await logCourierAction(db, actor, b.o, "order.courier_cancel_failed", { provider: b.o.provider, reason: r.reason });
    return { ok: false, reason: r.reason };
  }
  await clearBooking(db, actor, b.o, reason);
  return { ok: true };
}

export async function requestReturnPickup(db: Database, ctx: CourierContext, actor: Actor, orderNo: string, opts: { weightGrams?: number; note?: string | null }): Promise<{ ok: true; consignmentId: string } | Fail> {
  const now = ctx.now?.() ?? new Date();
  const b = await bookedOrder(db, ctx, orderNo, now);
  if (!b.ok) return b;
  if (!b.p.provider.capabilities.returnPickup) return { ok: false, reason: `${b.p.provider.label} can't book a return pickup through the API` };
  if (!b.p.provider.returnPickupWhen.includes(b.o.status)) return { ok: false, reason: `${b.p.provider.label}: a return pickup is possible only while the order is ${b.p.provider.returnPickupWhen.join(" or ")}` };
  const r = await guardedCall(db, b.p.row, () => b.p.provider.returnPickup(b.o.consignmentId!, opts), now);
  if (!r.ok) {
    await logCourierAction(db, actor, b.o, "order.courier_return_failed", { provider: b.o.provider, reason: r.reason });
    return { ok: false, reason: r.reason };
  }
  await logCourierAction(db, actor, b.o, "order.courier_return", { provider: b.o.provider, consignmentId: r.data.consignmentId, deliveryFee: r.data.deliveryFee },
    { provider: b.o.provider!, consignmentId: r.data.consignmentId, name: "booking.return-pickup", summary: `Return pickup booked (${r.data.consignmentId})` });
  return { ok: true, consignmentId: r.data.consignmentId };
}

export async function createExchange(db: Database, ctx: CourierContext, actor: Actor, orderNo: string, opts: { collectableAmount: number; weightGrams?: number; note?: string | null }): Promise<{ ok: true; consignmentId: string } | Fail> {
  const now = ctx.now?.() ?? new Date();
  const b = await bookedOrder(db, ctx, orderNo, now);
  if (!b.ok) return b;
  if (!b.p.provider.capabilities.exchange) return { ok: false, reason: `${b.p.provider.label} can't book an exchange through the API` };
  if (b.o.status !== "delivered") return { ok: false, reason: "An exchange needs a delivered order" };
  const r = await guardedCall(db, b.p.row, () => b.p.provider.exchange(b.o.consignmentId!, opts), now);
  if (!r.ok) {
    await logCourierAction(db, actor, b.o, "order.courier_exchange_failed", { provider: b.o.provider, reason: r.reason });
    return { ok: false, reason: r.reason };
  }
  await logCourierAction(db, actor, b.o, "order.courier_exchange", { provider: b.o.provider, consignmentId: r.data.consignmentId, collectableAmount: opts.collectableAmount, deliveryFee: r.data.deliveryFee },
    { provider: b.o.provider!, consignmentId: r.data.consignmentId, name: "booking.exchange", summary: `Exchange booked (${r.data.consignmentId}), collect ${opts.collectableAmount}` });
  return { ok: true, consignmentId: r.data.consignmentId };
}

// ---- courier events (webhook + poll) ----

/** What a courier event does to the order. Unknown events are stored and ignored. */
export const EVENT_ACTIONS: Record<string, { to?: OrderStatus; flag?: string; codCollected?: true }> = {
  "order.picked": { to: "shipped" },
  "order.delivered": { to: "delivered" },
  "order.partial-delivery": { to: "delivered", flag: "Partial delivery" },
  "order.delivery-failed": { flag: "Delivery failed" },
  "order.delivery-on-hold": { flag: "Delivery on hold" },
  "order.pickup-failed": { flag: "Pickup failed" },
  "order.pickup-cancelled": { flag: "Pickup cancelled by courier" },
  "order.returned": { to: "returned" },
  "order.returned-to-merchant": { to: "returned" },
  "order.paid": { codCollected: true },
  "steadfast.cancelled": { flag: "Courier cancelled the delivery (parcel coming back)" },
};

const FORWARD: readonly OrderStatus[] = ["confirmed", "packed", "shipped", "delivered"];

/** Walk the normal transitions to `to` (confirmed → packed → shipped → delivered; returned from shipped). */
async function advance(db: Database, t: EventTarget, to: OrderStatus): Promise<string | null> {
  let cur = t.status;
  if (cur === to) return null;
  const path: OrderStatus[] = [];
  const i = FORWARD.indexOf(cur);
  if (i < 0) return `courier says ${to} but the order is ${cur}`;
  if (to === "returned") {
    if (FORWARD.indexOf(cur) > FORWARD.indexOf("shipped")) return `courier says returned but the order is ${cur}`;
    path.push(...FORWARD.slice(i + 1, FORWARD.indexOf("shipped") + 1), "returned");
  } else {
    const j = FORWARD.indexOf(to);
    if (j <= i) return null; // older news
    path.push(...FORWARD.slice(i + 1, j + 1));
  }
  for (const next of path) {
    const r = await updateOrderStatus(db, t.orderNo, { status: next }, SYSTEM);
    if (!r.ok) return `couldn't move ${cur} → ${next} (${r.error})`;
    cur = next;
  }
  return null;
}

function summaryOf(e: CourierEvent): string | null {
  const parts = [e.attempt ? `attempt ${e.attempt}` : "", e.reason ?? "", e.collectedAmount !== undefined ? `collected ${e.collectedAmount}` : ""].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/** Store the event once and act on it. Courier problems become flags; a mismatch becomes a flag too (never an error). */
export async function applyCourierEvent(
  db: Database,
  provider: CourierProviderId,
  e: CourierEvent,
  now = new Date(),
  onProblem?: CourierContext["onProblem"],
): Promise<"applied" | "duplicate" | "unknown_order"> {
  const t = await findOrderForEvent(db, provider, e.consignmentId, e.orderNo);
  const fresh = await recordCourierEvent(db, { orderId: t?.id ?? null, provider, consignmentId: e.consignmentId, event: e.event, at: e.at, summary: summaryOf(e) }, now);
  if (!fresh) return "duplicate";
  if (!t) return "unknown_order";
  const main = t.consignmentId === e.consignmentId; // return / exchange consignments only go on the timeline
  const action = main ? EVENT_ACTIONS[e.event] : undefined;
  const flags: string[] = [];
  if (action?.to) {
    const problem = await advance(db, t, action.to);
    if (problem) flags.push(`Courier: ${problem}`);
  }
  if (action?.flag) flags.push(action.flag);
  if (action?.codCollected && !t.codCollected && t.codAmount > 0) {
    const r = await markCodCollected(db, t.orderNo, SYSTEM);
    if (!r.ok) flags.push("Courier paid, but COD couldn't be marked collected");
  }
  if (main) await touchCourierStatus(db, t.id, e.consignmentId, e.event, e.at, flags);
  // Push: delivery failed / on hold / pickup problems, returned, or anything flagged.
  const problem = main ? [action?.to === "returned" ? "Parcel returned" : "", ...flags].filter(Boolean).join(" · ") : "";
  if (problem) onProblem?.({ orderNo: t.orderNo, problem, provider: provider[0]!.toUpperCase() + provider.slice(1) });
  return "applied";
}

export type WebhookOutcome = { status: number; echo: boolean; body: Record<string, unknown> };

/** POST from a courier. Handshake → 202 + echo header; events → stored once, 202. Never throws. */
export async function handleCourierWebhook(db: Database, ctx: CourierContext, providerId: CourierProviderId, headers: Headers, body: unknown): Promise<WebhookOutcome> {
  const provider = courierProviders(ctx, {}, db).find((p) => p.id === providerId);
  if (!provider?.capabilities.webhook) return { status: 404, echo: false, body: { ok: false } };
  const parsed = provider.parseWebhook(headers, body);
  if (parsed.kind === "unauthorized") return { status: 401, echo: false, body: { ok: false } };
  if (parsed.kind === "handshake") return { status: 202, echo: true, body: { ok: true } };
  if (parsed.kind === "invalid") return { status: 202, echo: true, body: { ok: true, ignored: parsed.reason } }; // 4xx would make it retry forever
  try {
    for (const e of parsed.events) await applyCourierEvent(db, providerId, e, ctx.now?.() ?? new Date(), ctx.onProblem);
  } catch (err) {
    console.error("courier webhook failed", err);
    return { status: 500, echo: true, body: { ok: false } }; // let the courier retry; events are idempotent
  }
  return { status: 202, echo: true, body: { ok: true } };
}

/** Cron (every 30 min): poll open bookings (couriers without webhooks every 2 h, others after 6 h of silence). At most `limit`. */
export async function syncCourierOrders(db: Database, ctx: CourierContext, limit = 20): Promise<{ polled: number; updated: number }> {
  const now = ctx.now?.() ?? new Date();
  const noWebhook = courierProviders(ctx, {}, db).filter((p) => p.capabilities.status && !p.capabilities.webhook).map((p) => p.id);
  const list = await listOrdersToSync(db, limit, now, noWebhook);
  let polled = 0;
  let updated = 0;
  for (const item of list) {
    const p = await loadProvider(db, ctx, item.provider, now);
    if (!p.ok || !p.provider.capabilities.status) continue;
    const r = await guardedCall(db, p.row, () => p.provider.getStatus(item.consignmentId), now);
    if (!r.ok && r.kind === "breaker_open") break;
    polled++;
    await markCourierSynced(db, item.orderNo, now);
    // Same status as last time: nothing new (some couriers give no timestamp, so the event table can't tell).
    if (r.ok && r.data && r.data.event !== item.lastStatus && (await applyCourierEvent(db, item.provider, r.data, now, ctx.onProblem)) === "applied") updated++;
  }
  return { polled, updated };
}
