import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CLEANUP_MAX_ROWS_PER_TABLE } from "../constants.ts";
import { createSession, getSession } from "./admins.ts";
import type { Database } from "./client.ts";
import { cleanupExpired } from "./maintenance.ts";
import { type TestDb, createTestDb, insertTestAdmin } from "./test-db.ts";

const SECRET = "test-secret-test-secret-test-secret-1234";
const NOW = new Date("2026-12-03T21:00:00.000Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

let t: TestDb;
let db: Database;

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  await insertTestAdmin(db);
}, 60_000);

afterAll(async () => {
  await t?.dispose();
});

beforeEach(async () => {
  // activity_logs are append-only (trigger): tests count their own rows by action instead.
  await db.batch([db.prepare("DELETE FROM sessions"), db.prepare("DELETE FROM phone_checks"), db.prepare("DELETE FROM contact_messages")]);
});

const count = async (table: string) => (await db.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>())!.n;
const countLogs = async (action: string) =>
  (await db.prepare("SELECT count(*) AS n FROM activity_logs WHERE action = ?").bind(action).first<{ n: number }>())!.n;

async function addSession(id: string, expiresAt: string) {
  await db.prepare("INSERT INTO sessions (id, admin_id, expires_at, created_at) VALUES (?, 1, ?, ?)").bind(id, expiresAt, ago(DAY)).run();
}
async function addPhoneCheck(checkedAt: string) {
  await db.prepare("INSERT INTO phone_checks (phone, checked_at) VALUES ('01712345678', ?)").bind(checkedAt).run();
}
async function addLog(at: string) {
  await db.prepare("INSERT INTO activity_logs (admin_id, action, target, at) VALUES (1, 'test', 'x', ?)").bind(at).run();
}

describe("cleanupExpired", () => {
  it("deletes only expired sessions", async () => {
    await addSession("expired", ago(1));
    await addSession("exactly-now", NOW.toISOString());
    await addSession("valid", new Date(NOW.getTime() + HOUR).toISOString());
    const r = await cleanupExpired(db, NOW);
    expect(r.sessions).toBe(2);
    const left = await db.prepare("SELECT id FROM sessions").all<{ id: string }>();
    expect(left.results.map((s) => s.id)).toEqual(["valid"]);
  });

  it("a live login survives the cleanup", async () => {
    const { token } = await createSession(db, 1, SECRET);
    await cleanupExpired(db);
    expect(await getSession(db, token, SECRET)).not.toBeNull();
  });

  it("deletes phone checks older than 72 hours", async () => {
    await addPhoneCheck(ago(73 * HOUR));
    await addPhoneCheck(ago(72 * HOUR + 1));
    await addPhoneCheck(ago(71 * HOUR));
    await addPhoneCheck(ago(1 * HOUR));
    expect((await cleanupExpired(db, NOW)).phoneChecks).toBe(2);
    expect(await count("phone_checks")).toBe(2);
  });

  it("deletes activity logs older than a year", async () => {
    await addLog(ago(400 * DAY));
    await addLog(ago(366 * DAY));
    await addLog(ago(364 * DAY));
    await addLog(ago(1 * DAY));
    expect((await cleanupExpired(db, NOW)).activityLogs).toBe(2);
    expect(await countLogs("test")).toBe(2);
  });

  it("activity logs can't be edited or deleted (except by the yearly cleanup)", async () => {
    await addLog(new Date().toISOString());
    await expect(db.prepare("UPDATE activity_logs SET action = 'x' WHERE action = 'test'").run()).rejects.toThrow(/append-only/);
    await expect(db.prepare("DELETE FROM activity_logs WHERE action = 'test'").run()).rejects.toThrow(/append-only/);
  });

  it("deletes contact messages done > 30 days ago and any > 90 days old", async () => {
    const add = (name: string, status: string, created: string, doneAt: string | null) =>
      db
        .prepare("INSERT INTO contact_messages (name, phone, topic, message, status, created_at, done_at) VALUES (?, '01712345678', 'other', 'hello there', ?, ?, ?)")
        .bind(name, status, created, doneAt);
    await db.batch([
      add("old-new", "new", ago(91 * DAY), null),
      add("recent-new", "new", ago(89 * DAY), null),
      add("done-long-ago", "done", ago(60 * DAY), ago(31 * DAY)),
      add("done-recently", "done", ago(60 * DAY), ago(29 * DAY)),
    ]);
    expect(await cleanupExpired(db, NOW)).toMatchObject({ contactMessages: 2 });
    const { results } = await db.prepare("SELECT name FROM contact_messages ORDER BY name").all<{ name: string }>();
    expect(results.map((r) => r.name)).toEqual(["done-recently", "recent-new"]);
  });

  it("returns zeros when there is nothing to delete", async () => {
    expect(await cleanupExpired(db, NOW)).toEqual({ sessions: 0, phoneChecks: 0, activityLogs: 0, contactMessages: 0, more: false });
  });

  it(
    "stops at the per-run cap and finishes on the next run",
    async () => {
      const extra = 3;
      const total = CLEANUP_MAX_ROWS_PER_TABLE + extra;
      // Insert in one statement (a recursive CTE), not a loop.
      await db
        .prepare(
          `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
           INSERT INTO activity_logs (admin_id, action, target, at) SELECT 1, 'bulk', 'x', ? FROM n`,
        )
        .bind(total, ago(500 * DAY))
        .run();
      const first = await cleanupExpired(db, NOW);
      expect(first).toMatchObject({ activityLogs: CLEANUP_MAX_ROWS_PER_TABLE, more: true });
      const second = await cleanupExpired(db, NOW);
      expect(second).toMatchObject({ activityLogs: extra, more: false });
      expect(await countLogs("bulk")).toBe(0);
    },
    30_000,
  );
});
