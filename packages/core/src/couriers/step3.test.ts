import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CourierProviderId } from "../constants.ts";
import type { Database } from "../db/client.ts";
import { getCourierToken, saveCourierToken } from "../db/courierTokens.ts";
import { getIntegrationRow, setIntegrationConfig } from "../db/integrations.ts";
import { type TestDb, createTestDb, insertTestAdmin } from "../db/test-db.ts";
import { bookOrder, handleCourierWebhook, requestReturnPickup, syncCourierOrders } from "./booking.ts";
import type { CourierContext } from "./phoneCheck.ts";

const NOW = new Date("2026-12-06T10:00:00.000Z");
const admin = { id: 1 };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const PT = "https://courier-api-sandbox.pathao.com/aladdin/api/v1";
const SF = "https://portal.packzy.com/api/v1";

let t: TestDb;
let db: Database;
let calls: { url: string; body: Record<string, unknown> | null; auth: string | null }[] = [];
let reply: (url: string, init?: RequestInit) => Response | Promise<Response>;
const fetchMock = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const h = new Headers(init?.headers);
  calls.push({ url: String(input), body: init?.body ? JSON.parse(String(init.body)) : null, auth: h.get("authorization") });
  return reply(String(input), init);
}) as typeof fetch;
const hang = (_: string, init?: RequestInit) =>
  new Promise<Response>((_r, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
const ctx = (now = NOW): CourierContext => ({
  steadfast: { apiKey: "k", secretKey: "s", webhookToken: "sf-hook" },
  pathao: { clientId: "c", clientSecret: "cs", username: "u@x", password: "pw", baseUrl: "https://courier-api-sandbox.pathao.com" },
  fetch: fetchMock,
  now: () => now,
  timeoutMs: 30,
});
const order = async (no: string) => (await db.prepare("SELECT * FROM orders WHERE order_no = ?").bind(no).first<Record<string, unknown>>())!;
const book = (no: string, provider: CourierProviderId) => bookOrder(db, ctx(), admin, no, { provider, weightGrams: 300, note: null, location: null });

async function addOrder(no: string, status: string, extra = "") {
  const at = NOW.toISOString();
  await db
    .prepare(
      `INSERT INTO orders (order_no, customer_name, customer_phone, address_zone, address_district, address_full, subtotal, delivery_charge, discount, total, currency, payment_method, payment_status, status, created_at, updated_at)
       VALUES (?, 'Karim', '01712345678', 'outside_dhaka', 'Sylhet', 'House 9, Zindabazar', 900, 120, 0, 1020, 'BDT', 'cod', 'unpaid', ?, ?, ?)`,
    )
    .bind(no, status, at, at)
    .run();
  if (extra) await db.prepare(`UPDATE orders SET ${extra} WHERE order_no = ?`).bind(no).run();
}

/** Pathao: token endpoint + orders endpoint. */
let seq = 0;
const pathaoOk = (url: string) =>
  url.endsWith("/issue-token")
    ? json({ token_type: "Bearer", expires_in: 432000, access_token: "AT1", refresh_token: "RT1" })
    : json({ message: "Order Created Successfully", type: "success", code: 200, data: { consignment_id: seq++ ? `DL1206-${seq}` : "DL1206", merchant_order_id: "x", order_status: "Pending", delivery_fee: 80 } });
const steadfastOk = () => json({ status: 200, message: "Consignment has been created successfully.", consignment: { consignment_id: 1424107, invoice: "x", tracking_code: "15BAEB8A", cod_amount: 1020, status: "in_review" } });

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  await insertTestAdmin(db);
}, 60_000);
afterAll(async () => {
  await t?.dispose();
});
beforeEach(async () => {
  calls = [];
  seq = 0;
  await db.batch(["courier_events", "order_status_history", "orders", "integration_status", "courier_tokens"].map((x) => db.prepare(`DELETE FROM ${x}`)));
  await setIntegrationConfig(db, admin, "pathao", { storeId: "149" });
});

describe.each([
  ["pathao", pathaoOk, "DL1206"],
  ["steadfast", steadfastOk, "1424107"],
] as const)("%s booking", (provider, ok, consignment) => {
  it("books once with the server's COD and our order number", async () => {
    reply = ok;
    await addOrder("CBF-PS22", "packed");
    expect(await book("CBF-PS22", provider)).toMatchObject({ ok: true, consignmentId: consignment });
    const create = calls.find((c) => c.url.endsWith("/orders") || c.url.endsWith("/create_order"))!;
    if (provider === "pathao") {
      expect(create.body).toMatchObject({ store_id: 149, merchant_order_id: "CBF-PS22", amount_to_collect: 1020, delivery_type: 48, item_type: 2, item_weight: 0.5 });
      expect(create.body).not.toHaveProperty("recipient_city"); // Pathao infers it
      expect(create.auth).toBe("Bearer AT1");
    } else {
      expect(create.body).toMatchObject({ invoice: "CBF-PS22", cod_amount: 1020, recipient_phone: "01712345678" });
      expect((await order("CBF-PS22")).courier_tracking_id).toBe("15BAEB8A");
    }
    expect((await book("CBF-PS22", provider)).ok).toBe(false); // already booked
  });

  it("timeout, 401 and 422 never throw; 3 timeouts open the breaker", async () => {
    await addOrder("CBF-PS23", "packed");
    reply = () => json({ message: "Validation error", errors: { recipient_phone: ["bad"] } }, 422);
    expect(await book("CBF-PS23", provider)).toMatchObject({ ok: false, retryable: false });
    expect((await getIntegrationRow(db, provider)).failCount).toBe(0); // a refused request isn't the courier's fault
    reply = (url) => (url.endsWith("/issue-token") ? pathaoOk(url) : json({ message: "Unauthenticated." }, 401));
    expect((await book("CBF-PS23", provider)).ok).toBe(false);
    expect((await getIntegrationRow(db, provider)).disabledUntil).not.toBeNull(); // 401 pauses at once
    await db.prepare("DELETE FROM integration_status WHERE provider = ?").bind(provider).run();
    await setIntegrationConfig(db, admin, "pathao", { storeId: "149" });
    await saveCourierToken(db, "pathao", { accessToken: "AT0", refreshToken: null, expiresAt: "2027-12-01T00:00:00.000Z" });
    reply = hang;
    for (let i = 0; i < 3; i++) expect(await book("CBF-PS23", provider)).toMatchObject({ ok: false, retryable: true });
    const n = calls.length;
    expect(await book("CBF-PS23", provider)).toMatchObject({ ok: false, reason: expect.stringContaining("paused") });
    expect(calls.length).toBe(n);
    expect((await order("CBF-PS23")).courier_lock_at).toBeNull();
  });
});

describe("Pathao token", () => {
  it("reuses a saved token, refreshes near expiry, falls back to the password", async () => {
    await addOrder("CBF-PT22", "packed");
    await addOrder("CBF-PT23", "packed");
    await addOrder("CBF-PT24", "packed");
    await saveCourierToken(db, "pathao", { accessToken: "OLD", refreshToken: "R0", expiresAt: "2026-12-06T12:00:00.000Z" }); // < 1 day left
    reply = (url, init) => {
      if (!url.endsWith("/issue-token")) return pathaoOk(url);
      const b = JSON.parse(String(init!.body));
      return b.grant_type === "refresh_token" ? json({ message: "invalid refresh token" }, 400) : pathaoOk(url);
    };
    expect((await book("CBF-PT22", "pathao")).ok).toBe(true);
    expect(calls.map((c) => c.body?.grant_type ?? "order")).toEqual(["refresh_token", "password", "order"]);
    expect(await getCourierToken(db, "pathao")).toMatchObject({ accessToken: "AT1", refreshToken: "RT1" });
    calls = [];
    expect((await book("CBF-PT23", "pathao")).ok).toBe(true);
    expect(calls).toHaveLength(1); // saved token reused
    // A 401 with a saved token: re-issue once, retry once.
    let first = true;
    reply = (url) => (url.endsWith("/orders") && first ? ((first = false), json({}, 401)) : pathaoOk(url));
    calls = [];
    expect((await book("CBF-PT24", "pathao")).ok).toBe(true);
    expect(calls.map((c) => (c.url.endsWith("/issue-token") ? "token" : "order"))).toEqual(["order", "token", "order"]);
  });

  it("polls Pathao bookings (no webhook) and moves them along", async () => {
    await addOrder("CBF-PT25", "packed", "courier_provider = 'pathao', courier_consignment_id = 'DL9', courier_name = 'Pathao', courier_last_event_at = '2026-12-06T09:30:00.000Z'");
    await saveCourierToken(db, "pathao", { accessToken: "AT", refreshToken: null, expiresAt: "2027-12-01T00:00:00.000Z" });
    reply = () => json({ code: 200, data: { consignment_id: "DL9", merchant_order_id: "CBF-PT25", order_status_slug: "Picked", updated_at: "2026-12-06 15:40:00" } });
    expect(await syncCourierOrders(db, ctx())).toMatchObject({ polled: 1, updated: 1 });
    expect(calls[0]!.url).toBe(`${PT}/orders/DL9/info`);
    expect((await order("CBF-PT25")).status).toBe("shipped");
    expect((await syncCourierOrders(db, ctx())).polled).toBe(0); // polled < 2 h ago
  });
});

describe("Steadfast", () => {
  const hook = (body: unknown, token = "sf-hook") => handleCourierWebhook(db, ctx(), "steadfast", new Headers({ Authorization: `Bearer ${token}` }), body);

  it("webhook: bearer token, idempotent, delivered", async () => {
    await addOrder("CBF-SF22", "shipped", "courier_provider = 'steadfast', courier_consignment_id = '1424107', courier_name = 'Steadfast'");
    const body = { notification_type: "delivery_status", consignment_id: 1424107, invoice: "CBF-SF22", cod_amount: 1020, status: "Delivered", updated_at: "2026-12-06 18:00:00" };
    expect((await hook(body, "wrong")).status).toBe(401);
    expect((await hook(body)).status).toBe(202);
    expect((await hook(body)).status).toBe(202);
    expect((await order("CBF-SF22")).status).toBe("delivered");
    expect((await db.prepare("SELECT count(*) AS n FROM courier_events").first<{ n: number }>())!.n).toBe(1);
  });

  it("return request only before delivery", async () => {
    await addOrder("CBF-SF23", "delivered", "courier_provider = 'steadfast', courier_consignment_id = '55', courier_name = 'Steadfast'");
    expect(await requestReturnPickup(db, ctx(), admin, "CBF-SF23", {})).toMatchObject({ ok: false });
    await addOrder("CBF-SF24", "shipped", "courier_provider = 'steadfast', courier_consignment_id = '56', courier_name = 'Steadfast'");
    reply = () => json({ id: 77, consignment_id: 56, status: "pending" });
    expect(await requestReturnPickup(db, ctx(), admin, "CBF-SF24", { note: "Wrong size" })).toEqual({ ok: true, consignmentId: "RR-77" });
    expect(calls[0]).toMatchObject({ url: `${SF}/create_return_request`, body: { consignment_id: 56, reason: "Wrong size" } });
  });
});
