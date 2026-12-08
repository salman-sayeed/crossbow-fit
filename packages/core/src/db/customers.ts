// Customers (admin): phone profile / history and blocked phones.
// Every query goes through orders_customer_phone / orders_customer_alt_phone or blocked_phones.phone.
import { normalizeBdPhone } from "../utils/phone.ts";
import { logStatement } from "./activityLogs.ts";
import { type Actor, type Database, isConstraintError, nowIso } from "./client.ts";

/** Same rows as listOrders({ phone }): the main or the alt number. Both indexed. */
const BY_PHONE = "id IN (SELECT id FROM orders WHERE customer_phone = ? UNION SELECT id FROM orders WHERE customer_alt_phone = ?)";

export interface CustomerHistory {
  phone: string;
  total: number;
  delivered: number;
  cancelled: number;
  returned: number;
  unreachable: number;
  /** Sum of delivered order totals. */
  totalSpent: number;
  blocked: { reason: string; at: string } | null;
  /** Blocked, or more than half of the orders were returned or cancelled. */
  risky: boolean;
}

export async function isPhoneBlocked(db: Database, phone: string): Promise<boolean> {
  return (await db.prepare("SELECT 1 FROM blocked_phones WHERE phone = ?").bind(phone).first()) !== null;
}

/** Order counts and spend for one phone (order detail box, customer profile). null = not a valid BD number. */
export async function getCustomerHistory(db: Database, phoneInput: string): Promise<CustomerHistory | null> {
  const phone = normalizeBdPhone(phoneInput);
  if (!phone) return null;
  const [stats, block] = await db.batch([
    db
      .prepare(
        `SELECT count(*) AS total,
                coalesce(sum(status = 'delivered'), 0) AS delivered,
                coalesce(sum(status = 'cancelled'), 0) AS cancelled,
                coalesce(sum(status = 'returned'), 0) AS returned,
                coalesce(sum(status = 'unreachable'), 0) AS unreachable,
                coalesce(sum(CASE WHEN status = 'delivered' THEN total ELSE 0 END), 0) AS spent
         FROM orders WHERE ${BY_PHONE}`,
      )
      .bind(phone, phone),
    db.prepare("SELECT reason, blocked_at FROM blocked_phones WHERE phone = ?").bind(phone),
  ]);
  const s = stats!.results[0] as { total: number; delivered: number; cancelled: number; returned: number; unreachable: number; spent: number };
  const b = block!.results[0] as { reason: string; blocked_at: string } | undefined;
  const blocked = b ? { reason: b.reason, at: b.blocked_at } : null;
  return {
    phone,
    total: s.total,
    delivered: s.delivered,
    cancelled: s.cancelled,
    returned: s.returned,
    unreachable: s.unreachable,
    totalSpent: s.spent,
    blocked,
    risky: !!blocked || (s.total > 0 && (s.returned + s.cancelled) / s.total > 0.5),
  };
}

/** Name, email and address of this phone's newest order (New order page prefill). */
export interface LastOrderContact {
  name: string;
  email: string | null;
  district: string;
  zone: string;
  full: string;
  postalCode: string | null;
}

/** Newest order on this main phone (index orders_customer_phone; one phone has few orders). */
export async function getLastOrderContact(db: Database, phoneInput: string): Promise<LastOrderContact | null> {
  const phone = normalizeBdPhone(phoneInput);
  if (!phone) return null;
  const r = await db
    .prepare(
      `SELECT customer_name, customer_email, address_district, address_zone, address_full, address_postal_code
       FROM orders WHERE customer_phone = ? ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(phone)
    .first<{ customer_name: string; customer_email: string | null; address_district: string; address_zone: string; address_full: string; address_postal_code: string | null }>();
  return r
    ? { name: r.customer_name, email: r.customer_email, district: r.address_district, zone: r.address_zone, full: r.address_full, postalCode: r.address_postal_code }
    : null;
}

export interface BlockedPhone {
  phone: string;
  reason: string;
  blockedBy: string | null;
  blockedAt: string;
}

/** Newest first (rowid order). Capped; the table stays small. */
export async function listBlockedPhones(db: Database, limit = 500): Promise<BlockedPhone[]> {
  const { results } = await db
    .prepare(
      `SELECT b.phone, b.reason, b.blocked_at, a.name FROM blocked_phones b LEFT JOIN admins a ON a.id = b.blocked_by
       ORDER BY b.id DESC LIMIT ?`,
    )
    .bind(limit)
    .all<{ phone: string; reason: string; blocked_at: string; name: string | null }>();
  return results.map((r) => ({ phone: r.phone, reason: r.reason, blockedBy: r.name, blockedAt: r.blocked_at }));
}

export type BlockResult = { ok: true } | { ok: false; error: "invalid_phone" | "already_blocked" | "not_found" };

export async function blockPhone(db: Database, actor: Actor, phoneInput: string, reason: string): Promise<BlockResult> {
  const phone = normalizeBdPhone(phoneInput);
  if (!phone) return { ok: false, error: "invalid_phone" };
  const at = nowIso();
  try {
    await db.batch([
      db.prepare("INSERT INTO blocked_phones (phone, reason, blocked_by, blocked_at) VALUES (?, ?, ?, ?)").bind(phone, reason, actor.id, at),
      logStatement(db, actor, { action: "customer.block", target: `phone:${phone}`, after: { reason } }, at),
    ]);
  } catch (err) {
    if (isConstraintError(err, "UNIQUE")) return { ok: false, error: "already_blocked" };
    throw err;
  }
  return { ok: true };
}

export async function unblockPhone(db: Database, actor: Actor, phoneInput: string): Promise<BlockResult> {
  const phone = normalizeBdPhone(phoneInput);
  if (!phone) return { ok: false, error: "invalid_phone" };
  const before = await db.prepare("SELECT reason FROM blocked_phones WHERE phone = ?").bind(phone).first<{ reason: string }>();
  if (!before) return { ok: false, error: "not_found" };
  const at = nowIso();
  await db.batch([
    db.prepare("DELETE FROM blocked_phones WHERE phone = ?").bind(phone),
    logStatement(db, actor, { action: "customer.unblock", target: `phone:${phone}`, before }, at),
  ]);
  return { ok: true };
}
