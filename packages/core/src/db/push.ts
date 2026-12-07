// Admin push notifications: device subscriptions, per-admin preferences, and the rows a notification needs.
// Sending lives in core/src/push/ (admin only). Tables in migration 0029.
import { type NotificationPrefs, parsePrefs } from "../notifications.ts";
import type { PaymentMethod, Role } from "../constants.ts";
import { logStatement } from "./activityLogs.ts";
import { type Actor, type Database, nowIso, placeholders } from "./client.ts";

/** Most devices one admin can have; a new one beyond that replaces their oldest. */
export const MAX_PUSH_DEVICES = 10;
/** Failures in a row before a device is dropped. */
export const PUSH_MAX_FAILS = 5;

export interface PushDevice {
  id: number;
  endpoint: string;
  label: string | null;
  createdAt: string;
  lastSuccessAt: string | null;
  failCount: number;
}

export interface NewPushSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
  label: string | null;
}

/** Save this device for `actor` (a device already saved, even for someone else, moves to them). Logged push.subscribe. */
export async function savePushSubscription(db: Database, actor: { id: number }, input: NewPushSubscription, now = new Date()): Promise<{ id: number }> {
  const at = nowIso(now);
  const [, , row] = await db.batch([
    // Over the cap: drop this admin's oldest devices (not this one).
    db.prepare(
      `DELETE FROM push_subscriptions WHERE id IN (
         SELECT id FROM push_subscriptions WHERE admin_id = ? AND endpoint != ? ORDER BY created_at DESC LIMIT -1 OFFSET ?)`,
    ).bind(actor.id, input.endpoint, MAX_PUSH_DEVICES - 1),
    db.prepare(
      `INSERT INTO push_subscriptions (admin_id, endpoint, p256dh, auth, device_label, created_at, fail_count)
       VALUES (?, ?, ?, ?, ?, ?, 0)
       ON CONFLICT (endpoint) DO UPDATE SET admin_id = excluded.admin_id, p256dh = excluded.p256dh, auth = excluded.auth,
         device_label = COALESCE(excluded.device_label, device_label), fail_count = 0`,
    ).bind(actor.id, input.endpoint, input.p256dh, input.auth, input.label, at),
    db.prepare("SELECT id FROM push_subscriptions WHERE endpoint = ?").bind(input.endpoint),
  ]);
  const id = (row?.results[0] as { id: number } | undefined)?.id ?? 0;
  await logStatement(db, actor, { action: "push.subscribe", target: `push:${id}`, after: { label: input.label } }, at).run();
  return { id };
}

export async function listPushDevices(db: Database, adminId: number): Promise<PushDevice[]> {
  const { results } = await db
    .prepare(
      `SELECT id, endpoint, device_label, created_at, last_success_at, fail_count
       FROM push_subscriptions WHERE admin_id = ? ORDER BY created_at DESC`,
    )
    .bind(adminId)
    .all<{ id: number; endpoint: string; device_label: string | null; created_at: string; last_success_at: string | null; fail_count: number }>();
  return results.map((r) => ({ id: r.id, endpoint: r.endpoint, label: r.device_label, createdAt: r.created_at, lastSuccessAt: r.last_success_at, failCount: r.fail_count }));
}

/** Remove one of your own devices (by id, or by endpoint on logout). Logged push.unsubscribe. */
export async function deletePushSubscription(
  db: Database,
  actor: { id: number },
  by: { id: number } | { endpoint: string },
): Promise<{ ok: true } | { ok: false; error: "not_found" }> {
  const row = await db
    .prepare(`SELECT id, device_label FROM push_subscriptions WHERE ${"id" in by ? "id" : "endpoint"} = ? AND admin_id = ?`)
    .bind("id" in by ? by.id : by.endpoint, actor.id)
    .first<{ id: number; device_label: string | null }>();
  if (!row) return { ok: false, error: "not_found" };
  await db.batch([
    db.prepare("DELETE FROM push_subscriptions WHERE id = ?").bind(row.id),
    logStatement(db, actor, { action: "push.unsubscribe", target: `push:${row.id}`, before: { label: row.device_label } }),
  ]);
  return { ok: true };
}

export async function getNotificationPrefs(db: Database, adminId: number): Promise<NotificationPrefs> {
  const row = await db.prepare("SELECT data FROM notification_prefs WHERE admin_id = ?").bind(adminId).first<{ data: string }>();
  return parsePrefs(row?.data);
}

/** Save the whole set. Logged push.prefs with before/after. */
export async function setNotificationPrefs(db: Database, actor: { id: number }, prefs: NotificationPrefs, now = new Date()): Promise<void> {
  const before = await getNotificationPrefs(db, actor.id);
  const at = nowIso(now);
  await db.batch([
    db.prepare(
      `INSERT INTO notification_prefs (admin_id, data, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (admin_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
    ).bind(actor.id, JSON.stringify(prefs), at),
    logStatement(db, actor, { action: "push.prefs", target: `admin:${actor.id}`, before, after: prefs }, at),
  ]);
}

export interface PushRecipient {
  subscriptionId: number;
  endpoint: string;
  p256dh: string;
  auth: string;
  adminId: number;
  role: Role;
  permissions: string[];
  active: true;
  prefs: NotificationPrefs;
}

/** Every device of every active admin, with their role, permissions and preferences. One query (small tables). */
export async function listPushRecipients(db: Database, onlyAdminId?: number): Promise<PushRecipient[]> {
  const { results } = await db
    .prepare(
      `SELECT s.id, s.endpoint, s.p256dh, s.auth, s.admin_id, a.role, a.permissions, p.data AS prefs
       FROM push_subscriptions s
       JOIN admins a ON a.id = s.admin_id AND a.active = 1
       LEFT JOIN notification_prefs p ON p.admin_id = s.admin_id
       ${onlyAdminId ? "WHERE s.admin_id = ?" : ""}`,
    )
    .bind(...(onlyAdminId ? [onlyAdminId] : []))
    .all<{ id: number; endpoint: string; p256dh: string; auth: string; admin_id: number; role: Role; permissions: string | null; prefs: string | null }>();
  return results.map((r) => {
    let permissions: string[] = [];
    try { permissions = r.permissions ? (JSON.parse(r.permissions) as string[]) : []; } catch {}
    return {
      subscriptionId: r.id, endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth, adminId: r.admin_id, role: r.role,
      permissions: Array.isArray(permissions) ? permissions : [], active: true as const, prefs: parsePrefs(r.prefs),
    };
  });
}

export type PushOutcome = { id: number; result: "ok" | "gone" | "failed" };

/** After a send: success resets fail_count, 404/410 deletes, other failures count up (deleted at PUSH_MAX_FAILS). One batch. */
export async function recordPushOutcomes(db: Database, outcomes: PushOutcome[], now = new Date()): Promise<void> {
  const ids = (r: PushOutcome["result"]) => outcomes.filter((o) => o.result === r).map((o) => o.id);
  const ok = ids("ok");
  const gone = ids("gone");
  const failed = ids("failed");
  const stmts: D1PreparedStatement[] = [];
  if (ok.length) stmts.push(db.prepare(`UPDATE push_subscriptions SET last_success_at = ?, fail_count = 0 WHERE id IN (${placeholders(ok.length)})`).bind(nowIso(now), ...ok));
  if (gone.length) stmts.push(db.prepare(`DELETE FROM push_subscriptions WHERE id IN (${placeholders(gone.length)})`).bind(...gone));
  if (failed.length) {
    stmts.push(db.prepare(`UPDATE push_subscriptions SET fail_count = fail_count + 1 WHERE id IN (${placeholders(failed.length)})`).bind(...failed));
    stmts.push(db.prepare(`DELETE FROM push_subscriptions WHERE fail_count >= ? AND id IN (${placeholders(failed.length)})`).bind(PUSH_MAX_FAILS, ...failed));
  }
  if (stmts.length) await db.batch(stmts);
}

/** The few order fields a notification shows (never phone or address). */
export interface PushOrderInfo {
  orderNo: string;
  total: number;
  currency: string;
  paymentMethod: PaymentMethod;
  district: string | null;
}

export async function getOrderForPush(db: Database, orderNo: string): Promise<PushOrderInfo | null> {
  const r = await db
    .prepare("SELECT order_no, total, currency, payment_method, address_district FROM orders WHERE order_no = ?")
    .bind(orderNo)
    .first<{ order_no: string; total: number; currency: string; payment_method: PaymentMethod; address_district: string | null }>();
  return r ? { orderNo: r.order_no, total: r.total, currency: r.currency, paymentMethod: r.payment_method, district: r.address_district } : null;
}

export async function getContactMessageForPush(db: Database, id: number): Promise<{ firstName: string; topic: string } | null> {
  const r = await db.prepare("SELECT name, topic FROM contact_messages WHERE id = ?").bind(id).first<{ name: string; topic: string }>();
  return r ? { firstName: r.name.trim().split(/\s+/)[0] ?? "", topic: r.topic } : null;
}
