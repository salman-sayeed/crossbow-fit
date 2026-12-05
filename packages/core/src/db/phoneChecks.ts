// Phone check cache (phone_checks): kept PHONE_CHECK_TTL_MS (72 h), deleted by the daily cleanup.
// Indexes: phone_checks_phone (phone, checked_at), orders_status_created (status, created_at).
import { PHONE_CHECK_TTL_MS } from "../constants.ts";
import { type Database, nowIso, parseJson } from "./client.ts";

export interface StoredPhoneCheck<R, C> {
  phone: string;
  checkedAt: string;
  results: R;
  combined: C;
}

const cutoff = (now: Date) => nowIso(new Date(now.getTime() - PHONE_CHECK_TTL_MS));

/** Newest check for a phone if it is younger than 72 h. */
export async function getLatestPhoneCheck<R, C>(db: Database, phone: string, now = new Date()): Promise<StoredPhoneCheck<R, C> | null> {
  const r = await db
    .prepare("SELECT phone, results, combined, checked_at FROM phone_checks WHERE phone = ? AND checked_at >= ? ORDER BY checked_at DESC LIMIT 1")
    .bind(phone, cutoff(now))
    .first<{ phone: string; results: string; combined: string; checked_at: string }>();
  if (!r) return null;
  return { phone: r.phone, checkedAt: r.checked_at, results: parseJson(r.results, {} as R), combined: parseJson(r.combined, {} as C) };
}

export async function savePhoneCheck(db: Database, phone: string, results: unknown, combined: unknown, at: string): Promise<void> {
  await db
    .prepare("INSERT INTO phone_checks (phone, results, combined, checked_at) VALUES (?, ?, ?, ?)")
    .bind(phone, JSON.stringify(results), JSON.stringify(combined), at)
    .run();
}

/** Distinct phones of `placed` orders without a check in the last 72 h, newest orders first. */
export async function listPhonesNeedingCheck(db: Database, limit: number, now = new Date()): Promise<string[]> {
  const { results } = await db
    .prepare(
      `SELECT customer_phone AS phone, max(created_at) AS latest FROM orders o
       WHERE status = 'placed'
         AND NOT EXISTS (SELECT 1 FROM phone_checks p WHERE p.phone = o.customer_phone AND p.checked_at >= ?)
       GROUP BY customer_phone ORDER BY latest DESC LIMIT ?`,
    )
    .bind(cutoff(now), limit)
    .all<{ phone: string }>();
  return results.map((r) => r.phone);
}
