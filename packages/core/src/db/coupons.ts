import type { CouponType } from "../constants.ts";
import { type CouponInput, type CouponPatch, couponInput } from "../schema/order.ts";
import { calcCouponDiscount } from "../utils/money.ts";
import { logStatement } from "./activityLogs.ts";
import { validateCart } from "./cart.ts";
import { type Actor, type Database, isConstraintError, nowIso } from "./client.ts";

export interface Coupon {
  id: number;
  code: string;
  type: CouponType;
  value: number;
  minSubtotal: number;
  maxDiscount: number | null;
  startsAt: string | null;
  endsAt: string | null;
  usageLimit: number | null;
  usedCount: number;
  active: boolean;
  createdAt: string;
}

interface CouponRow {
  id: number;
  code: string;
  type: CouponType;
  value: number;
  min_subtotal: number;
  max_discount: number | null;
  starts_at: string | null;
  ends_at: string | null;
  usage_limit: number | null;
  used_count: number;
  active: number;
  created_at: string;
}

const toCoupon = (r: CouponRow): Coupon => ({
  id: r.id,
  code: r.code,
  type: r.type,
  value: r.value,
  minSubtotal: r.min_subtotal,
  maxDiscount: r.max_discount,
  startsAt: r.starts_at,
  endsAt: r.ends_at,
  usageLimit: r.usage_limit,
  usedCount: r.used_count,
  active: r.active === 1,
  createdAt: r.created_at,
});

export type CouponRejection = "not_found" | "not_started" | "expired" | "used_up" | "min_subtotal";

export type CouponCheck =
  | { ok: true; code: string; discount: number }
  | { ok: false; reason: CouponRejection; minSubtotal?: number };

/** Is this coupon usable now for this subtotal? Pure: no database. */
export function checkCoupon(coupon: Coupon | null, subtotal: number, now = new Date()): CouponCheck {
  // An inactive coupon looks the same as a missing one, so codes can't be probed.
  if (!coupon || !coupon.active) return { ok: false, reason: "not_found" };
  const at = now.toISOString();
  if (coupon.startsAt && at < coupon.startsAt) return { ok: false, reason: "not_started" };
  if (coupon.endsAt && at >= coupon.endsAt) return { ok: false, reason: "expired" };
  if (coupon.usageLimit != null && coupon.usedCount >= coupon.usageLimit) return { ok: false, reason: "used_up" };
  if (subtotal < coupon.minSubtotal) return { ok: false, reason: "min_subtotal", minSubtotal: coupon.minSubtotal };
  return { ok: true, code: coupon.code, discount: calcCouponDiscount(coupon, subtotal) };
}

export async function getCouponByCode(db: Database, code: string): Promise<Coupon | null> {
  const row = await db.prepare("SELECT * FROM coupons WHERE code = ?").bind(code.trim().toUpperCase()).first<CouponRow>();
  return row ? toCoupon(row) : null;
}

/**
 * Discount for a coupon code on a subtotal (server-calculated), or why it can't be used.
 * The discount applies to the subtotal only, never to delivery.
 */
export async function validateCoupon(db: Database, code: string, subtotal: number): Promise<CouponCheck> {
  return checkCoupon(await getCouponByCode(db, code), subtotal);
}

// ---- admin ----

export const COUPON_STATUSES = ["active", "scheduled", "expired", "disabled"] as const;
export type CouponStatus = (typeof COUPON_STATUSES)[number];

/** Admin list pill. Used up counts as expired. Pure. */
export function couponStatus(c: Coupon, now = new Date()): CouponStatus {
  if (!c.active) return "disabled";
  const at = now.toISOString();
  if (c.endsAt && at >= c.endsAt) return "expired";
  if (c.usageLimit != null && c.usedCount >= c.usageLimit) return "expired";
  if (c.startsAt && at < c.startsAt) return "scheduled";
  return "active";
}

/** SQL for each status, same rules as couponStatus(). */
const STATUS_SQL: Record<CouponStatus, string> = {
  disabled: "active = 0",
  expired: "active = 1 AND ((ends_at IS NOT NULL AND ends_at <= ?) OR (usage_limit IS NOT NULL AND used_count >= usage_limit))",
  scheduled:
    "active = 1 AND starts_at > ? AND (ends_at IS NULL OR ends_at > ?) AND (usage_limit IS NULL OR used_count < usage_limit)",
  active:
    "active = 1 AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at > ?) AND (usage_limit IS NULL OR used_count < usage_limit)",
};

/**
 * Admin coupon list, newest first (rowid order, no extra index needed).
 * The coupons table stays small (a few hundred rows at most); capped at 500.
 */
export async function listCoupons(db: Database, opts: { status?: CouponStatus; now?: Date } = {}): Promise<Coupon[]> {
  const now = (opts.now ?? new Date()).toISOString();
  const where = opts.status ? `WHERE ${STATUS_SQL[opts.status]}` : "";
  const sql = `SELECT * FROM coupons ${where} ORDER BY id DESC LIMIT 500`;
  const binds = Array<string>(sql.split("?").length - 1).fill(now);
  const stmt = db.prepare(sql).bind(...binds);
  const { results } = await stmt.all<CouponRow>();
  return results.map(toCoupon);
}

export type CouponWriteResult = { ok: true; coupon: Coupon } | { ok: false; error: "not_found" | "code_taken" | "invalid" };

export async function createCoupon(db: Database, input: CouponInput, actor: Actor): Promise<CouponWriteResult> {
  const at = nowIso();
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO coupons (code, type, value, min_subtotal, max_discount, starts_at, ends_at, usage_limit, active, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          input.code, input.type, input.value, input.minSubtotal, input.maxDiscount,
          input.startsAt, input.endsAt, input.usageLimit, input.active ? 1 : 0, at,
        ),
      logStatement(db, actor, { action: "coupon.create", target: `coupon:${input.code}`, after: input }, at),
    ]);
  } catch (err) {
    if (isConstraintError(err, "UNIQUE", "coupons.code")) return { ok: false, error: "code_taken" };
    throw err;
  }
  return { ok: true, coupon: (await getCouponByCode(db, input.code))! };
}

/** The code can't change (orders refer to it). Lowering usage_limit below used_count is refused. */
export async function updateCoupon(db: Database, code: string, patch: CouponPatch, actor: Actor): Promise<CouponWriteResult> {
  const before = await getCouponByCode(db, code);
  if (!before) return { ok: false, error: "not_found" };
  const merged = couponInput.safeParse({
    code: before.code,
    type: before.type,
    value: before.value,
    minSubtotal: before.minSubtotal,
    maxDiscount: before.maxDiscount,
    startsAt: before.startsAt,
    endsAt: before.endsAt,
    usageLimit: before.usageLimit,
    active: before.active,
    ...patch,
  });
  if (!merged.success) return { ok: false, error: "invalid" };
  const next = merged.data;
  const at = nowIso();
  try {
    await db.batch([
      db
        .prepare(
          `UPDATE coupons SET type = ?, value = ?, min_subtotal = ?, max_discount = ?, starts_at = ?, ends_at = ?,
             usage_limit = ?, active = ? WHERE id = ?`,
        )
        .bind(
          next.type, next.value, next.minSubtotal, next.maxDiscount, next.startsAt, next.endsAt,
          next.usageLimit, next.active ? 1 : 0, before.id,
        ),
      logStatement(db, actor, { action: "coupon.update", target: `coupon:${before.code}`, before, after: next }, at),
    ]);
  } catch (err) {
    if (isConstraintError(err, "CHECK")) return { ok: false, error: "invalid" };
    throw err;
  }
  return { ok: true, coupon: (await getCouponByCode(db, before.code))! };
}

export async function deactivateCoupon(db: Database, code: string, actor: Actor): Promise<CouponWriteResult> {
  return updateCoupon(db, code, { active: false }, actor);
}

/**
 * Coupon check for a cart (POST /api/coupon). The subtotal comes from the
 * database: current prices, unavailable lines left out, quantities capped at stock.
 */
export async function validateCouponForCart(
  db: Database,
  code: string,
  items: readonly { sku: string; qty: number }[],
  currency: string,
): Promise<CouponCheck & { subtotal: number }> {
  const lines = await validateCart(db, items, currency);
  const subtotal = lines.reduce((sum, l) => sum + (l.price ?? 0) * l.qty, 0);
  return { ...(await validateCoupon(db, code, subtotal)), subtotal };
}
