import {
  ACTIVITY_LOG_RETENTION_DAYS,
  CLEANUP_MAX_ROWS_PER_TABLE,
  CONTACT_MESSAGE_DONE_TTL_DAYS,
  CONTACT_MESSAGE_TTL_DAYS,
  PHONE_CHECK_TTL_MS,
} from "../constants.ts";
import { type Database, nowIso } from "./client.ts";

export interface CleanupResult {
  sessions: number;
  phoneChecks: number;
  activityLogs: number;
  contactMessages: number;
  /** True if a table hit the per-run cap; the rest is deleted on the next run. */
  more: boolean;
}

/**
 * Delete expired rows (the "TTL" rules), run daily by the admin Worker's cron:
 * - sessions past expires_at
 * - phone_checks older than 72 hours
 * - activity_logs older than ACTIVITY_LOG_RETENTION_DAYS
 * - contact_messages marked done more than 30 days ago, and any older than 90 days
 * One batch; each DELETE uses an index and is capped per run.
 */
export async function cleanupExpired(db: Database, now: Date = new Date()): Promise<CleanupResult> {
  const max = CLEANUP_MAX_ROWS_PER_TABLE;
  const phoneCutoff = nowIso(new Date(now.getTime() - PHONE_CHECK_TTL_MS));
  const daysAgo = (days: number) => nowIso(new Date(now.getTime() - days * 24 * 60 * 60 * 1000));
  const logCutoff = daysAgo(ACTIVITY_LOG_RETENTION_DAYS);
  const msgCutoff = daysAgo(CONTACT_MESSAGE_TTL_DAYS);

  const [sessions, phoneChecks, activityLogs, oldMessages, doneMessages] = await db.batch([
    db
      .prepare("DELETE FROM sessions WHERE id IN (SELECT id FROM sessions WHERE expires_at <= ? LIMIT ?)")
      .bind(nowIso(now), max),
    db
      .prepare("DELETE FROM phone_checks WHERE id IN (SELECT id FROM phone_checks WHERE checked_at < ? LIMIT ?)")
      .bind(phoneCutoff, max),
    db
      .prepare("DELETE FROM activity_logs WHERE id IN (SELECT id FROM activity_logs WHERE at < ? LIMIT ?)")
      .bind(logCutoff, max),
    // Both statuses as index ranges on (status, created_at).
    db
      .prepare(
        `DELETE FROM contact_messages WHERE id IN (
           SELECT id FROM contact_messages WHERE status IN ('new', 'done') AND created_at < ? LIMIT ?)`,
      )
      .bind(msgCutoff, max),
    // Done rows are at most 90 days of messages (the statement above), so this scan stays small.
    db
      .prepare("DELETE FROM contact_messages WHERE id IN (SELECT id FROM contact_messages WHERE status = 'done' AND done_at < ? LIMIT ?)")
      .bind(daysAgo(CONTACT_MESSAGE_DONE_TTL_DAYS), max),
  ]);

  const counts = {
    sessions: sessions?.meta.changes ?? 0,
    phoneChecks: phoneChecks?.meta.changes ?? 0,
    activityLogs: activityLogs?.meta.changes ?? 0,
    contactMessages: (oldMessages?.meta.changes ?? 0) + (doneMessages?.meta.changes ?? 0),
  };
  return { ...counts, more: Object.values(counts).some((n) => n >= max) };
}
