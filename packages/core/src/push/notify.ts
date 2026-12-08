// Builds admin notifications from events and sends them to every device that may and wants to get them.
// Fail-safe: never throws (callers run it in waitUntil), every send has a timeout, dead devices are removed.
import { contactTopicLabel } from "../constants.ts";
import { countNewContactMessages } from "../db/contactMessages.ts";
import { getOrderDashboard } from "../db/orders.ts";
import { getSettings } from "../db/settings.ts";
import { countLowStock } from "../db/stock.ts";
import { type PushOrderInfo, type PushRecipient, getContactMessageForPush, getOrderForPush, listPushRecipients, recordPushOutcomes } from "../db/push.ts";
import type { Database } from "../db/client.ts";
import { type CourierProblem, type PushMessage, type PushType, type StoreNotifyEvent, canReceive } from "../notifications.ts";
import { can } from "../permissions.ts";
import { formatMoney } from "../utils/money.ts";
import { normalizeOrderNo } from "../utils/orderNo.ts";
import { type VapidKeys, sendPush } from "./webpush.ts";

export interface PushConfig {
  keys: VapidKeys;
  fetch?: typeof fetch;
  timeoutMs?: number;
  now?: () => Date;
}

/** Workers allow 50 outgoing requests per invocation (free plan); leave room for the rest. */
export const MAX_SENDS_PER_EVENT = 40;

const METHOD: Record<string, string> = { cod: "COD", bkash: "bKash", nagad: "Nagad", card: "Card" };

export type DispatchResult = { sent: number; failed: number; removed: number };

/** Send to every device `pick` returns a message for. Records the outcomes (one batch). */
export async function dispatch(
  db: Database,
  cfg: PushConfig,
  pick: (r: PushRecipient) => PushMessage | null,
  onlyAdminId?: number,
): Promise<DispatchResult> {
  const jobs = (await listPushRecipients(db, onlyAdminId))
    .map((r) => ({ r, msg: pick(r) }))
    .filter((j): j is { r: PushRecipient; msg: PushMessage } => j.msg !== null)
    .slice(0, MAX_SENDS_PER_EVENT);
  if (!jobs.length) return { sent: 0, failed: 0, removed: 0 };
  const now = cfg.now?.() ?? new Date();
  const results = await Promise.all(
    jobs.map((j) => sendPush(j.r, JSON.stringify(j.msg), cfg.keys, { topic: j.msg.tag, fetch: cfg.fetch, timeoutMs: cfg.timeoutMs, now })),
  );
  const outcomes = results.map((res, i) => ({ id: jobs[i]!.r.subscriptionId, result: res.ok ? ("ok" as const) : res.gone ? ("gone" as const) : ("failed" as const) }));
  for (const [i, res] of results.entries()) {
    if (!res.ok && !res.gone) console.warn(JSON.stringify({ push: "failed", subscription: jobs[i]!.r.subscriptionId, status: res.status, reason: res.reason }));
  }
  await recordPushOutcomes(db, outcomes, now);
  return {
    sent: outcomes.filter((o) => o.result === "ok").length,
    failed: outcomes.filter((o) => o.result === "failed").length,
    removed: outcomes.filter((o) => o.result === "gone").length,
  };
}

const wants = (r: PushRecipient, type: PushType) => canReceive(r, type) && r.prefs[type];

/** "৳2,450 · bKash · Dhaka" — never phone or address. */
export const orderLine = (o: PushOrderInfo) => [formatMoney(o.total, o.currency), METHOD[o.paymentMethod] ?? o.paymentMethod, o.district].filter(Boolean).join(" · ");

export function newOrderMessages(o: PushOrderInfo): { order: PushMessage; payment: PushMessage | null } {
  const url = `/orders/${o.orderNo}`;
  const order = { title: `New order ${o.orderNo}`, body: orderLine(o), url, tag: `order-${o.orderNo}` };
  const payment = o.paymentMethod === "bkash" || o.paymentMethod === "nagad"
    ? { title: `${METHOD[o.paymentMethod]} payment to verify · ${o.orderNo}`, body: `New order · ${orderLine(o)}`, url, tag: `order-${o.orderNo}` }
    : null;
  return { order, payment };
}

/** One push per device: "payment to verify" for those who verify payments, else "new order". */
export function pickNewOrder(o: PushOrderInfo) {
  const m = newOrderMessages(o);
  return (r: PushRecipient) => (m.payment && wants(r, "payment_verify") ? m.payment : wants(r, "order_new") ? m.order : null);
}

async function handleStoreEvent(db: Database, cfg: PushConfig, e: StoreNotifyEvent): Promise<DispatchResult | null> {
  if (e.kind === "order_placed" || e.kind === "cancel_requested") {
    const orderNo = normalizeOrderNo(e.orderNo);
    const o = orderNo ? await getOrderForPush(db, orderNo) : null;
    if (!o) return null;
    if (e.kind === "order_placed") return dispatch(db, cfg, pickNewOrder(o));
    const msg = { title: `Cancel request · ${o.orderNo}`, body: orderLine(o), url: `/orders/${o.orderNo}`, tag: `cancel-${o.orderNo}` };
    return dispatch(db, cfg, (r) => (wants(r, "cancel_request") ? msg : null));
  }
  const m = await getContactMessageForPush(db, e.id);
  if (!m) return null;
  const msg = { title: "New message", body: [m.firstName, contactTopicLabel(m.topic)].filter(Boolean).join(" · "), url: "/messages", tag: `message-${e.id}` };
  return dispatch(db, cfg, (r) => (wants(r, "message_new") ? msg : null));
}


async function handleCourierProblem(db: Database, cfg: PushConfig, p: CourierProblem): Promise<DispatchResult> {
  const msg = {
    title: `Courier problem · ${p.orderNo}`,
    body: [p.problem, p.provider].filter(Boolean).join(" · ").slice(0, 160),
    url: `/orders/${p.orderNo}`,
    tag: `courier-${p.orderNo}`,
  };
  return dispatch(db, cfg, (r) => (wants(r, "courier_problem") ? msg : null));
}

async function handleDailySummary(db: Database, cfg: PushConfig): Promise<DispatchResult> {
  const now = cfg.now?.() ?? new Date();
  const [d, messages, low] = await Promise.all([
    getOrderDashboard(db, now),
    countNewContactMessages(db),
    getSettings(db).then((s) => countLowStock(db, s.lowStockThreshold)),
  ]);
  const parts = [
    `${d.today.count} order${d.today.count === 1 ? "" : "s"} today (${formatMoney(d.today.total, "BDT")})`,
    d.placed ? `${d.placed} to call` : "",
    d.paymentsToVerify ? `${d.paymentsToVerify} payment${d.paymentsToVerify === 1 ? "" : "s"} to verify` : "",
    d.cancelRequests ? `${d.cancelRequests} cancel request${d.cancelRequests === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  const day = now.toISOString().slice(0, 10);
  return dispatch(db, cfg, (r) => {
    if (!wants(r, "daily_summary")) return null;
    const extra = messages && can(r, "messages.view") ? [`${messages} new message${messages === 1 ? "" : "s"}`] : [];
    if (low.low && (can(r, "stock.edit") || can(r, "products.edit"))) extra.push(`${low.low} size${low.low === 1 ? "" : "s"} low on stock`);
    return { title: "Today at Crossbow Fit", body: [...parts, ...extra].join(" · "), url: "/", tag: `summary-${day}` };
  });
}

/** Runs a job and swallows every error (logged). For waitUntil. */
async function safely<T>(job: string, run: () => Promise<T>): Promise<T | null> {
  try {
    const r = await run();
    if (r) console.log(JSON.stringify({ job: `push:${job}`, ...r }));
    return r;
  } catch (err) {
    console.error(`push ${job} failed`, err);
    return null;
  }
}

export const notifyStoreEvent = (db: Database, cfg: PushConfig, e: StoreNotifyEvent) => safely(e.kind, () => handleStoreEvent(db, cfg, e));
/** Admin → New order: the same "new order" / "payment to verify" push, to everyone except the person who typed it in. */
export const notifyManualOrder = (db: Database, cfg: PushConfig, orderNo: string, creatorId: number) =>
  safely("manual_order", async () => {
    const o = await getOrderForPush(db, orderNo);
    if (!o) return null;
    const pick = pickNewOrder(o);
    return dispatch(db, cfg, (r) => (r.adminId === creatorId ? null : pick(r)));
  });
export const notifyCourierProblem = (db: Database, cfg: PushConfig, p: CourierProblem) => safely("courier", () => handleCourierProblem(db, cfg, p));
export const sendDailySummary = (db: Database, cfg: PushConfig) => safely("summary", () => handleDailySummary(db, cfg));

/** "Send test notification": only the asking admin's devices, ignoring their type choices. */
export function sendTestPush(db: Database, cfg: PushConfig, adminId: number): Promise<DispatchResult> {
  const msg = { title: "Test notification", body: "Notifications work on this device.", url: "/notifications", tag: "test" };
  return dispatch(db, cfg, () => msg, adminId);
}
