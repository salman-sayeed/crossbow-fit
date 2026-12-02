import { type Actor, type Database, nowIso } from "./client.ts";

export interface ActivityEntry {
  action: string; // e.g. "order.status", "product.update"
  target: string; // e.g. "order:CBF-7K2Q", "product:12"
  before?: unknown;
  after?: unknown;
}

/**
 * Prepared INSERT for a log row, so other db functions can put it in the same
 * batch (transaction) as the write it describes.
 */
export function logStatement(db: Database, actor: Actor, entry: ActivityEntry, at = nowIso()): D1PreparedStatement {
  return db
    .prepare("INSERT INTO activity_logs (admin_id, action, target, before, after, at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(actor.id, entry.action, entry.target, toJson(entry.before), toJson(entry.after), at);
}

/** Write one activity log row on its own. */
export async function logActivity(db: Database, actor: Actor, entry: ActivityEntry): Promise<void> {
  await logStatement(db, actor, entry).run();
}

function toJson(value: unknown): string | null {
  return value === undefined ? null : JSON.stringify(value);
}
