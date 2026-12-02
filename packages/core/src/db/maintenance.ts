import { ACTIVITY_LOG_RETENTION_DAYS, CLEANUP_MAX_ROWS_PER_TABLE, PHONE_CHECK_TTL_MS } from "../constants.ts";
import { type Database, nowIso } from "./client.ts";

export interface CleanupResult {
  sessions: number;
  phoneChecks: number;
  activityLogs: number;
  /** True if a table hit the per-run cap; the rest is deleted on the next run. */
  more: boolean;
}

/**
 * Delete expired rows (the "TTL" rules), run daily by the admin Worker's cron:
 * - sessions past expires_at
 * - phone_checks older than 72 hours
 * - activity_logs older than ACTIVITY_LOG_RETENTION_DAYS
 * One batch; each DELETE uses an index and is capped per run.
 */
export async function cleanupExpired(db: Database, now: Date = new Date()): Promise<CleanupResult> {
  const max = CLEANUP_MAX_ROWS_PER_TABLE;
  const phoneCutoff = nowIso(new Date(now.getTime() - PHONE_CHECK_TTL_MS));
  const logCutoff = nowIso(new Date(now.getTime() - ACTIVITY_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000));

  const [sessions, phoneChecks, activityLogs] = await db.batch([
    db
      .prepare("DELETE FROM sessions WHERE id IN (SELECT id FROM sessions WHERE expires_at <= ? LIMIT ?)")
      .bind(nowIso(now), max),
    db
      .prepare("DELETE FROM phone_checks WHERE id IN (SELECT id FROM phone_checks WHERE checked_at < ? LIMIT ?)")
      .bind(phoneCutoff, max),
    db
      .prepare("DELETE FROM activity_logs WHERE id IN (SELECT id FROM activity_logs WHERE at < ? LIMIT ?)")
      .bind(logCutoff, max),
  ]);

  const counts = {
    sessions: sessions?.meta.changes ?? 0,
    phoneChecks: phoneChecks?.meta.changes ?? 0,
    activityLogs: activityLogs?.meta.changes ?? 0,
  };
  return { ...counts, more: Object.values(counts).some((n) => n >= max) };
}
