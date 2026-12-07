import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CONTACT_MESSAGES_PER_PHONE_PER_DAY } from "../constants.ts";
import { contactMessageInput } from "../schema/contact.ts";
import type { Database } from "./client.ts";
import { countNewContactMessages, createContactMessage, listContactMessages, setContactMessageStatus } from "./contactMessages.ts";
import { type TestDb, createTestDb, insertTestAdmin } from "./test-db.ts";

let t: TestDb;
let db: Database;
const actor = { id: 1 };

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  await insertTestAdmin(db);
}, 60_000);
afterAll(async () => t?.dispose());
beforeEach(async () => {
  await db.prepare("DELETE FROM contact_messages").run();
});

const msg = (phone = "01712345678", name = "Rahim") => ({ name, phone, topic: "size" as const, message: "Which size fits 40 chest?" });

describe("contactMessageInput", () => {
  it("normalises the phone and rejects a filled honeypot or short message", () => {
    expect(contactMessageInput.parse({ ...msg("+880 1712-345678"), website: "" }).phone).toBe("01712345678");
    expect(contactMessageInput.safeParse({ ...msg(), website: "x" }).success).toBe(false);
    expect(contactMessageInput.safeParse({ ...msg(), message: "short" }).success).toBe(false);
    expect(contactMessageInput.safeParse({ ...msg(), topic: "spam" }).success).toBe(false);
  });
});

describe("contact messages", () => {
  it("caps messages per phone per day", async () => {
    for (let i = 0; i < CONTACT_MESSAGES_PER_PHONE_PER_DAY; i++) expect(await createContactMessage(db, msg())).toMatchObject({ ok: true });
    expect(await createContactMessage(db, msg())).toEqual({ ok: false, error: "too_many" });
    expect(await createContactMessage(db, msg("01812345678"))).toMatchObject({ ok: true, id: expect.any(Number) });
    // A day later the phone can write again.
    expect(await createContactMessage(db, msg(), new Date(Date.now() + 25 * 3_600_000))).toMatchObject({ ok: true });
  });

  it("lists newest first with keyset pages, counts new, marks done and reopens with logs", async () => {
    const base = Date.parse("2026-12-01T10:00:00Z");
    for (let i = 0; i < 3; i++) await createContactMessage(db, msg(`0171234567${i}`, `N${i}`), new Date(base + i * 60_000));
    const p1 = await listContactMessages(db, { status: "new", pageSize: 2 });
    expect(p1.messages.map((m) => m.name)).toEqual(["N2", "N1"]);
    const p2 = await listContactMessages(db, { status: "new", pageSize: 2, before: p1.next });
    expect(p2.messages.map((m) => m.name)).toEqual(["N0"]);
    expect(p2.next).toBeNull();
    expect(await countNewContactMessages(db)).toBe(3);

    const id = p1.messages[0]!.id;
    expect(await setContactMessageStatus(db, actor, id, "done")).toEqual({ ok: true });
    expect(await setContactMessageStatus(db, actor, id, "done")).toEqual({ ok: false, error: "unchanged" });
    const done = await listContactMessages(db, { status: "done" });
    expect(done.messages[0]).toMatchObject({ id, doneBy: "Sys", status: "done" });
    expect(await countNewContactMessages(db)).toBe(2);
    expect(await setContactMessageStatus(db, actor, id, "new")).toEqual({ ok: true });
    expect(await setContactMessageStatus(db, actor, 999_999, "done")).toEqual({ ok: false, error: "not_found" });
    const logs = await db.prepare("SELECT action FROM activity_logs WHERE target = ? ORDER BY id").bind(`message:${id}`).all<{ action: string }>();
    expect(logs.results.map((r) => r.action)).toEqual(["message.done", "message.reopen"]);
  });
});
