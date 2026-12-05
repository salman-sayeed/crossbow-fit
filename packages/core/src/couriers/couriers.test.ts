import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { BREAKER_OPEN_MS } from "../constants.ts";
import type { Database } from "../db/client.ts";
import { getIntegrationRow, setIntegrationEnabled } from "../db/integrations.ts";
import { type TestDb, createTestDb, insertTestAdmin } from "../db/test-db.ts";
import { checkPhone, runPendingPhoneChecks, testCourierConnection } from "./phoneCheck.ts";
import { courierRequest } from "./request.ts";
import { combineRisk } from "./risk.ts";
import { parseFraudCheck } from "./steadfast.ts";

const PHONE = "01712345678";
const NOW = new Date("2026-12-05T10:00:00.000Z");
const creds = { apiKey: "k", secretKey: "s" };
const jsonRes = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const GOOD = { total_parcels: 10, total_delivered: 9, total_cancelled: 1 };

/** A fetch mock that counts calls. */
function mockFetch(handler: (url: string, init?: RequestInit) => Promise<Response> | Response) {
  const calls: string[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(String(input));
    return handler(String(input), init);
  }) as typeof fetch;
  return { fn, calls };
}
/** Never answers, but rejects when aborted (like real fetch). */
const hang = (_: string, init?: RequestInit) =>
  new Promise<Response>((_r, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));

describe("courierRequest", () => {
  it("returns data on success and sends the headers", async () => {
    const m = mockFetch((_, init) => {
      expect((init!.headers as Record<string, string>)["Api-Key"]).toBe("k");
      return jsonRes({ a: 1 });
    });
    expect(await courierRequest("https://x", { headers: { "Api-Key": "k" } }, { fetch: m.fn })).toEqual({ ok: true, data: { a: 1 } });
  });
  it("times out instead of hanging", async () => {
    const r = await courierRequest("https://x", {}, { fetch: hang as typeof fetch, timeoutMs: 20 });
    expect(r).toMatchObject({ ok: false, kind: "timeout" });
  });
  it("maps 401 and 422 without throwing", async () => {
    expect(await courierRequest("https://x", {}, { fetch: mockFetch(() => jsonRes({}, 401)).fn })).toMatchObject({ ok: false, kind: "unauthorized", status: 401 });
    expect(await courierRequest("https://x", {}, { fetch: mockFetch(() => jsonRes({}, 422)).fn })).toMatchObject({ ok: false, kind: "rejected", status: 422 });
    expect(await courierRequest("https://x", {}, { fetch: mockFetch(() => { throw new Error("boom"); }).fn })).toMatchObject({ ok: false, kind: "network" });
  });
});

describe("parseFraudCheck", () => {
  it("reads flat and wrapped shapes", () => {
    expect(parseFraudCheck(GOOD)).toEqual({ total: 10, delivered: 9, cancelled: 1, fraudReports: 0 });
    expect(parseFraudCheck({ status: 200, data: { delivered: "4", cancelled: "1" }, fraud_reports: [{}, {}] })).toEqual({ total: 5, delivered: 4, cancelled: 1, fraudReports: 2 });
  });
  it("returns null for an unknown shape", () => {
    expect(parseFraudCheck({ message: "hi" })).toBeNull();
    expect(parseFraudCheck("nope")).toBeNull();
  });
});

describe("combineRisk", () => {
  const own = { total: 0, delivered: 0, returned: 0, cancelled: 0, unreachable: 0, blocked: false };
  const sf = (delivered: number, cancelled: number, fraudReports = 0) => ({ ok: true as const, stats: { total: delivered + cancelled, delivered, cancelled, fraudReports } });
  it("levels by delivered share", () => {
    expect(combineRisk({ own, couriers: { steadfast: sf(8, 2) } }).level).toBe("green");
    expect(combineRisk({ own, couriers: { steadfast: sf(6, 4) } }).level).toBe("yellow");
    const red = combineRisk({ own, couriers: { steadfast: sf(4, 6) } });
    expect([red.level, red.suggestAdvance]).toEqual(["red", true]);
  });
  it("any fraud report or a blocked phone is red", () => {
    expect(combineRisk({ own, couriers: { steadfast: sf(10, 0, 1) } }).level).toBe("red");
    expect(combineRisk({ own: { ...own, blocked: true }, couriers: {} }).level).toBe("red");
  });
  it("new without history, unavailable when every courier failed", () => {
    expect(combineRisk({ own, couriers: {} }).level).toBe("new");
    expect(combineRisk({ own: { ...own, delivered: 5 }, couriers: { steadfast: { ok: false, reason: "x" } } }).level).toBe("unavailable");
    expect(combineRisk({ own: { ...own, delivered: 4, returned: 1 }, couriers: {} })).toMatchObject({ level: "green", deliveredPct: 80 });
  });
});

describe("phone check with D1", () => {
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
    await db.batch([db.prepare("DELETE FROM phone_checks"), db.prepare("DELETE FROM integration_status"), db.prepare("DELETE FROM orders")]);
  });
  const ctx = (fetch: typeof globalThis.fetch, now = NOW) => ({ steadfast: creds, fetch, now: () => now });

  it("checks, caches for 72 h, and re-checks on force", async () => {
    const m = mockFetch(() => jsonRes(GOOD));
    const first = await checkPhone(db, ctx(m.fn), "+880 1712-345678");
    expect(first).toMatchObject({ phone: PHONE, cached: true, risk: { level: "green", deliveredPct: 90 } });
    expect(m.calls[0]).toBe(`https://portal.packzy.com/api/v1/fraud_check/score/${PHONE}`);
    await checkPhone(db, ctx(m.fn), PHONE);
    expect(m.calls).toHaveLength(1); // from the cache
    await checkPhone(db, ctx(m.fn), PHONE, { force: true });
    expect(m.calls).toHaveLength(2);
    expect((await getIntegrationRow(db, "steadfast")).lastOkAt).toBe(NOW.toISOString());
  });

  it("without keys uses our own history only", async () => {
    const r = await checkPhone(db, { now: () => NOW }, PHONE);
    expect(r).toMatchObject({ risk: { level: "new" }, cached: true, results: { couriers: {} } });
  });

  it("opens the breaker after 3 network failures and stops calling; nothing is cached", async () => {
    const m = mockFetch(() => jsonRes({}));
    const fast = { ...ctx(m.fn), fetch: (async (u: RequestInfo | URL) => { m.calls.push(String(u)); throw new TypeError("network down"); }) as typeof fetch };
    for (let i = 0; i < 3; i++) expect((await checkPhone(db, fast, PHONE, { force: true }))!.risk.level).toBe("unavailable");
    const row = await getIntegrationRow(db, "steadfast");
    expect(row.failCount).toBe(3);
    expect(row.disabledUntil).toBe(new Date(NOW.getTime() + BREAKER_OPEN_MS).toISOString());
    const before = m.calls.length;
    const r = await checkPhone(db, fast, PHONE, { force: true });
    expect(m.calls.length).toBe(before); // skipped while open
    expect(r).toMatchObject({ cached: false, results: { couriers: { steadfast: { ok: false } } } });
    expect((await db.prepare("SELECT count(*) AS n FROM phone_checks").first<{ n: number }>())!.n).toBe(0);
    // after 15 min it tries again, and success closes it
    const later = new Date(NOW.getTime() + BREAKER_OPEN_MS + 1000);
    await checkPhone(db, ctx(mockFetch(() => jsonRes(GOOD)).fn, later), PHONE, { force: true });
    expect(await getIntegrationRow(db, "steadfast")).toMatchObject({ failCount: 0, disabledUntil: null });
  });

  it("401 opens the breaker at once; 422 does not count", async () => {
    await checkPhone(db, ctx(mockFetch(() => jsonRes({}, 422)).fn), PHONE, { force: true });
    expect((await getIntegrationRow(db, "steadfast")).failCount).toBe(0);
    await checkPhone(db, ctx(mockFetch(() => jsonRes({}, 401)).fn), PHONE, { force: true });
    expect((await getIntegrationRow(db, "steadfast")).disabledUntil).not.toBeNull();
  });

  it("a switched-off provider is not called", async () => {
    await setIntegrationEnabled(db, { id: 1 }, "steadfast", false);
    const m = mockFetch(() => jsonRes(GOOD));
    expect((await checkPhone(db, ctx(m.fn), PHONE))!.risk.level).toBe("new");
    expect(m.calls).toHaveLength(0);
    await setIntegrationEnabled(db, { id: 1 }, "steadfast", true);
  });

  it("Test connection bypasses an open breaker and closes it on success", async () => {
    await checkPhone(db, ctx(mockFetch(() => jsonRes({}, 403)).fn), PHONE, { force: true });
    const r = await testCourierConnection(db, ctx(mockFetch(() => jsonRes({ status: 200, current_balance: 120 })).fn), "steadfast");
    expect(r).toEqual({ ok: true, detail: "Keys accepted. Balance: 120" });
    expect((await getIntegrationRow(db, "steadfast")).disabledUntil).toBeNull();
  });

  it("cron checks placed orders' phones once", async () => {
    const at = NOW.toISOString();
    for (const [no, phone, status] of [["CBF-AAA1", PHONE, "placed"], ["CBF-AAA2", PHONE, "placed"], ["CBF-AAA3", "01812345678", "confirmed"]]) {
      await db
        .prepare(
          `INSERT INTO orders (order_no, customer_name, customer_phone, address_zone, address_district, address_full, subtotal, delivery_charge, discount, total, currency, payment_method, payment_status, status, created_at, updated_at)
           VALUES (?, 'A', ?, 'inside_dhaka', 'Dhaka', 'x', 100, 60, 0, 160, 'BDT', 'cod', 'unpaid', ?, ?, ?)`,
        )
        .bind(no, phone, status, at, at)
        .run();
    }
    const m = mockFetch(() => jsonRes(GOOD));
    expect(await runPendingPhoneChecks(db, ctx(m.fn))).toEqual({ checked: 1, failed: 0 });
    expect(await runPendingPhoneChecks(db, ctx(m.fn))).toEqual({ checked: 0, failed: 0 });
    expect(m.calls).toHaveLength(1);
  });
});
