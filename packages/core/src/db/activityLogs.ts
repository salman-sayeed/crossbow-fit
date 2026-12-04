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

// ---- Admin: the activity log page (logs.view) ----

export interface ActivityRow {
  id: number;
  at: string;
  adminId: number | null;
  adminName: string | null;
  action: string;
  target: string;
  before: unknown;
  after: unknown;
}

export interface ActivityFilter {
  /** An admin id, or "none" for rows without one (customer requests, system). */
  person?: number | "none";
  /** Action or its start, e.g. "order." or "order.status". */
  action?: string;
  /** UTC ISO bounds: from inclusive, to exclusive. */
  from?: string;
  to?: string;
  /** Keyset cursor: the last row of the previous page. */
  before?: { at: string; id: number };
  limit?: number;
}

/** Newest first, keyset pages. Each filter has its own index: (admin_id, at), (action, at), (at). */
export async function listActivity(db: Database, f: ActivityFilter = {}): Promise<{ rows: ActivityRow[]; next: { at: string; id: number } | null }> {
  const limit = Math.min(Math.max(f.limit ?? 50, 1), 100);
  const where: string[] = [];
  const binds: unknown[] = [];
  if (f.person === "none") where.push("l.admin_id IS NULL");
  else if (f.person !== undefined) { where.push("l.admin_id = ?"); binds.push(f.person); }
  if (f.action) {
    // Prefix as an index range: "order." → [ "order.", "order/" ).
    const end = f.action.slice(0, -1) + String.fromCharCode(f.action.charCodeAt(f.action.length - 1) + 1);
    where.push("l.action >= ? AND l.action < ?");
    binds.push(f.action, end);
  }
  if (f.from) { where.push("l.at >= ?"); binds.push(f.from); }
  if (f.to) { where.push("l.at < ?"); binds.push(f.to); }
  if (f.before) { where.push("l.at <= ? AND (l.at < ? OR l.id < ?)"); binds.push(f.before.at, f.before.at, f.before.id); } // first part = index range
  const { results } = await db
    .prepare(
      `SELECT l.id, l.at, l.admin_id AS adminId, a.name AS adminName, l.action, l.target, l.before, l.after
       FROM activity_logs l LEFT JOIN admins a ON a.id = l.admin_id
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY l.at DESC, l.id DESC LIMIT ?`,
    )
    .bind(...binds, limit + 1)
    .all<Omit<ActivityRow, "before" | "after"> & { before: string | null; after: string | null }>();
  const rows = results.slice(0, limit).map((r) => ({ ...r, before: parseJson(r.before), after: parseJson(r.after) }));
  const last = rows.at(-1);
  return { rows, next: results.length > limit && last ? { at: last.at, id: last.id } : null };
}

/** Everyone who can appear in the log (the admins table is small). */
export async function listActivityPeople(db: Database): Promise<{ id: number; name: string }[]> {
  const { results } = await db.prepare("SELECT id, name FROM admins ORDER BY name COLLATE NOCASE").all<{ id: number; name: string }>();
  return results;
}

function parseJson(s: string | null): unknown {
  if (s === null) return null;
  try { return JSON.parse(s); } catch { return s; }
}
