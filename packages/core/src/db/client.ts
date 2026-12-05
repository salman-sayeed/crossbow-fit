/**
 * Database access for both apps: Cloudflare D1 (SQLite).
 *
 * D1 is a Worker binding (`env.DB`), not a network connection, so there is
 * nothing to open, pool or close. Every request just uses the binding.
 *
 * All SQL lives in packages/core/src/db/. Routes and pages call the functions
 * exported from db/store.ts or db/admin.ts and never run queries themselves.
 */
export type Database = D1Database;

/** Who did an admin write, for activityLogs / statusHistory. */
export interface Actor {
  /** null = the system (a courier webhook or cron), logged with admin_id NULL. */
  id: number | null;
}

/** Returns the database, or throws if the binding is missing (misconfigured wrangler.jsonc). */
export function getDb(db: Database | undefined): Database {
  if (!db) throw new Error('D1 binding "DB" is missing. Check d1_databases in wrangler.jsonc');
  return db;
}

/** Throws if the database can't be queried. */
export async function pingDb(db: Database | undefined): Promise<void> {
  const row = await getDb(db).prepare("SELECT 1 AS ok").first<{ ok: number }>();
  if (row?.ok !== 1) throw new Error("Unexpected ping result");
}

// ---- small internal helpers for the db/ files ----

export function nowIso(now: Date = new Date()): string {
  return now.toISOString();
}

export function parseJson<T>(text: string | null | undefined, fallback: T): T {
  if (!text) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

/** True if a D1 error is a UNIQUE/CHECK/FK failure, optionally on a specific column. */
export function isConstraintError(err: unknown, kind: "UNIQUE" | "CHECK" | "FOREIGN KEY", column?: string): boolean {
  const msg = err instanceof Error ? `${err.message} ${String((err as { cause?: unknown }).cause ?? "")}` : String(err);
  if (!msg.includes(`${kind} constraint failed`)) return false;
  return column ? msg.includes(column) : true;
}

/** "?, ?, ?" for an IN (...) list. */
export function placeholders(n: number): string {
  return Array.from({ length: n }, () => "?").join(", ");
}
