// Contact form messages: the store writes them (createContactMessage),
// the admin Messages inbox reads and marks them done (messages.view).
// Deleted by cleanupExpired (maintenance.ts). Indexes in 0021.
import { CONTACT_MESSAGES_PER_PHONE_PER_DAY, type ContactMessageStatus, type ContactTopic } from "../constants.ts";
import { logStatement } from "./activityLogs.ts";
import { type Actor, type Database, nowIso } from "./client.ts";

export interface NewContactMessage {
  name: string;
  /** Normalized 01XXXXXXXXX (contactMessageInput does that). */
  phone: string;
  topic: ContactTopic;
  message: string;
}

/** Saves a message. Refuses a phone that already sent CONTACT_MESSAGES_PER_PHONE_PER_DAY in the last 24 h. */
export async function createContactMessage(
  db: Database,
  input: NewContactMessage,
  now: Date = new Date(),
): Promise<{ ok: true; id: number } | { ok: false; error: "too_many" }> {
  const since = nowIso(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  const recent = await db
    .prepare("SELECT COUNT(*) AS n FROM contact_messages WHERE phone = ? AND created_at > ?")
    .bind(input.phone, since)
    .first<{ n: number }>();
  if ((recent?.n ?? 0) >= CONTACT_MESSAGES_PER_PHONE_PER_DAY) return { ok: false, error: "too_many" };
  const r = await db
    .prepare("INSERT INTO contact_messages (name, phone, topic, message, status, created_at) VALUES (?, ?, ?, ?, 'new', ?)")
    .bind(input.name, input.phone, input.topic, input.message, nowIso(now))
    .run();
  return { ok: true, id: Number(r.meta.last_row_id) };
}

export interface ContactMessage {
  id: number;
  name: string;
  phone: string;
  topic: string;
  message: string;
  status: ContactMessageStatus;
  createdAt: string;
  doneBy: string | null;
  doneAt: string | null;
}

interface Row {
  id: number;
  name: string;
  phone: string;
  topic: string;
  message: string;
  status: ContactMessageStatus;
  created_at: string;
  done_by_name: string | null;
  done_at: string | null;
}

export interface ListContactMessagesOptions {
  status: ContactMessageStatus;
  /** Keyset cursor: the last row of the previous page. */
  before?: { at: string; id: number } | null;
  pageSize?: number;
}

/** One tab of the inbox, newest first, keyset pages (index contact_messages_status). */
export async function listContactMessages(
  db: Database,
  { status, before = null, pageSize = 25 }: ListContactMessagesOptions,
): Promise<{ messages: ContactMessage[]; next: { at: string; id: number } | null }> {
  const size = Math.min(Math.max(pageSize, 1), 100);
  const cursor = before ? "AND m.created_at <= ? AND (m.created_at < ? OR m.id < ?)" : "";
  const binds: unknown[] = before ? [status, before.at, before.at, before.id, size + 1] : [status, size + 1];
  const { results } = await db
    .prepare(
      `SELECT m.id, m.name, m.phone, m.topic, m.message, m.status, m.created_at, m.done_at, a.name AS done_by_name
       FROM contact_messages m LEFT JOIN admins a ON a.id = m.done_by
       WHERE m.status = ? ${cursor}
       ORDER BY m.created_at DESC, m.id DESC LIMIT ?`,
    )
    .bind(...binds)
    .all<Row>();
  const rows = results.slice(0, size);
  const last = rows.at(-1);
  return {
    messages: rows.map((r) => ({
      id: r.id,
      name: r.name,
      phone: r.phone,
      topic: r.topic,
      message: r.message,
      status: r.status,
      createdAt: r.created_at,
      doneBy: r.done_by_name,
      doneAt: r.done_at,
    })),
    next: results.length > size && last ? { at: last.created_at, id: last.id } : null,
  };
}

/** Sidebar badge + dashboard card. Counts only 'new' rows (index range). */
export async function countNewContactMessages(db: Database): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) AS n FROM contact_messages WHERE status = 'new'").first<{ n: number }>();
  return row?.n ?? 0;
}

/** Mark done / reopen, logged message.done / message.reopen in the same batch. */
export async function setContactMessageStatus(
  db: Database,
  actor: Actor,
  id: number,
  status: ContactMessageStatus,
): Promise<{ ok: true } | { ok: false; error: "not_found" | "unchanged" }> {
  const current = await db.prepare("SELECT status FROM contact_messages WHERE id = ?").bind(id).first<{ status: ContactMessageStatus }>();
  if (!current) return { ok: false, error: "not_found" };
  if (current.status === status) return { ok: false, error: "unchanged" };
  const at = nowIso();
  const done = status === "done";
  const [update] = await db.batch([
    db
      .prepare("UPDATE contact_messages SET status = ?, done_by = ?, done_at = ? WHERE id = ? AND status = ?")
      .bind(status, done ? actor.id : null, done ? at : null, id, current.status),
    logStatement(db, actor, { action: done ? "message.done" : "message.reopen", target: `message:${id}`, before: { status: current.status }, after: { status } }, at),
  ]);
  // Changed by someone else between the read and the write (rare; the extra log row is harmless).
  if (!update?.meta.changes) return { ok: false, error: "unchanged" };
  return { ok: true };
}
