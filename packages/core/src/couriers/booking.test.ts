import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "../db/client.ts";
import { setIntegrationConfig } from "../db/integrations.ts";
import { type TestDb, createTestDb, insertTestAdmin } from "../db/test-db.ts";
import { bookOrder, cancelBooking, handleCourierWebhook, syncCourierOrders } from "./booking.ts";
import type { CourierContext } from "./phoneCheck.ts";

const NOW = new Date("2026-12-06T10:00:00.000Z");
const SECRET = "whsec-test";
const INTEGRATION = "40489fe0-0000-0000-0000-000000000000";
const admin = { id: 1 };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const BOOKED = { error: false, message: "Order created successfully", data: { order: { consignment_id: "FX100", store_id: "S1", merchant_order_id: "CBF-BKA2", collectable_amount: "1060", cod_fee: 15, delivery_fee: "83.46" } } };

let t: TestDb;
let db: Database;
let calls: { url: string; method: string; body: Record<string, unknown> | null }[] = [];
let reply: (url: string) => Response | Promise<Response> = () => json(BOOKED, 201);
const fetchMock = (async (input: RequestInfo | URL, init?: RequestInit) => {
  calls.push({ url: String(input), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
  return reply(String(input));
}) as typeof fetch;
const ctx = (now = NOW): CourierContext => ({
  carrybee: { clientId: "id", clientSecret: "sec", clientContext: "cx", baseUrl: "https://sandbox.carrybee.com", webhookSecret: SECRET, webhookIntegrationId: INTEGRATION },
  fetch: fetchMock,
  now: () => now,
});
const order = async (no: string) => (await db.prepare("SELECT * FROM orders WHERE order_no = ?").bind(no).first<Record<string, unknown>>())!;
const hook = (body: unknown, secret = SECRET) => handleCourierWebhook(db, ctx(), "carrybee", new Headers({ "X-CB-Webhook-Integration-Header": secret }), body);

async function addOrder(no: string, status: string, extra = "") {
  const at = NOW.toISOString();
  await db
    .prepare(
      `INSERT INTO orders (order_no, customer_name, customer_phone, customer_alt_phone, address_zone, address_district, address_full, subtotal, delivery_charge, discount, total, currency, payment_method, payment_status, status, created_at, updated_at)
       VALUES (?, 'Rahim', '01712345678', '01812345678', 'inside_dhaka', 'Dhaka', 'House 5, Road 3, Banani', 1000, 60, 0, 1060, 'BDT', 'cod', 'unpaid', ?, ?, ?)`,
    )
    .bind(no, status, at, at)
    .run();
  if (extra) await db.prepare(`UPDATE orders SET ${extra} WHERE order_no = ?`).bind(no).run();
}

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
  reply = () => json(BOOKED, 201);
  await db.batch([db.prepare("DELETE FROM courier_events"), db.prepare("DELETE FROM order_status_history"), db.prepare("DELETE FROM orders"), db.prepare("DELETE FROM integration_status")]);
  await setIntegrationConfig(db, admin, "carrybee", { storeId: "S1" });
});

describe("bookOrder (Carrybee)", () => {
  it("books with the server's COD amount and our order number, and shows it as the courier", async () => {
    await addOrder("CBF-BKA2", "packed");
    const r = await bookOrder(db, ctx(), admin, "CBF-BKA2", { provider: "carrybee", weightGrams: 700, note: "Call first", location: { cityId: 14, zoneId: 286, areaId: null, label: "Dhaka › Banani" } });
    expect(r).toEqual({ ok: true, consignmentId: "FX100", deliveryFee: 83, codFee: 15 });
    expect(calls[0]).toMatchObject({ url: "https://sandbox.carrybee.com/api/v2/orders", method: "POST" });
    expect(calls[0]!.body).toMatchObject({
      store_id: "S1", merchant_order_id: "CBF-BKA2", delivery_type: 1, product_type: 1, collectable_amount: 1060, item_weight: 700,
      recipient_phone: "01712345678", recipient_secendary_phone: "01812345678", city_id: 14, zone_id: 286, special_instruction: "Call first",
    });
    expect(await order("CBF-BKA2")).toMatchObject({ courier_provider: "carrybee", courier_consignment_id: "FX100", courier_name: "Carrybee", courier_tracking_id: "FX100", courier_lock_at: null });
    expect((await bookOrder(db, ctx(), admin, "CBF-BKA2", { provider: "carrybee", weightGrams: 500, note: null, location: null })).ok).toBe(false);
    expect(calls).toHaveLength(1); // never booked twice
  });

  it("needs a pickup store, a bookable status, and reports a 422 without booking", async () => {
    await addOrder("CBF-BKB2", "placed");
    expect(await bookOrder(db, ctx(), admin, "CBF-BKB2", { provider: "carrybee", weightGrams: 500, note: null, location: null })).toMatchObject({ ok: false });
    await addOrder("CBF-BKC2", "confirmed");
    reply = () => json({ error: true, message: "Validation error", causes: { recipient_phone: [{ type: "phone" }] } }, 422);
    const r = await bookOrder(db, ctx(), admin, "CBF-BKC2", { provider: "carrybee", weightGrams: 500, note: null, location: { cityId: 1, zoneId: 2, areaId: null, label: "x" } });
    expect(r).toEqual({ ok: false, reason: "HTTP 422: Validation error (recipient_phone)", retryable: false });
    expect(await order("CBF-BKC2")).toMatchObject({ courier_consignment_id: null, courier_lock_at: null, courier_location: expect.stringContaining('"cityId":1') });
    const log = await db.prepare("SELECT after FROM activity_logs WHERE action = 'order.courier_book_failed' ORDER BY id DESC").first<{ after: string }>();
    expect(log!.after).not.toContain("01712345678"); // no customer data in logs
  });

  it("a network failure never throws and opens the breaker after 3", async () => {
    await addOrder("CBF-BKD2", "packed");
    reply = () => { throw new TypeError("down"); };
    for (let i = 0; i < 3; i++) expect((await bookOrder(db, ctx(), admin, "CBF-BKD2", { provider: "carrybee", weightGrams: 500, note: null, location: null })).ok).toBe(false);
    const before = calls.length;
    const r = await bookOrder(db, ctx(), admin, "CBF-BKD2", { provider: "carrybee", weightGrams: 500, note: null, location: null });
    expect(r).toMatchObject({ ok: false, reason: expect.stringContaining("paused") });
    expect(calls.length).toBe(before);
  });

  it("cancel clears the booking so it can be booked again", async () => {
    await addOrder("CBF-BKE2", "packed", "courier_provider = 'carrybee', courier_consignment_id = 'FX5', courier_name = 'Carrybee', courier_tracking_id = 'FX5'");
    reply = () => json({ error: false, message: "Cancellation confirmed", data: null }, 202);
    expect(await cancelBooking(db, ctx(), admin, "CBF-BKE2", "Customer changed mind")).toEqual({ ok: true });
    expect(calls[0]).toMatchObject({ url: "https://sandbox.carrybee.com/api/v2/orders/FX5/cancel", body: { cancellation_reason: "Customer changed mind" } });
    expect(await order("CBF-BKE2")).toMatchObject({ courier_consignment_id: null, courier_name: null });
  });
});

describe("Carrybee webhook", () => {
  it("rejects a wrong secret and answers the handshake with 202", async () => {
    expect((await hook({ event: "webhook.integration" }, "nope")).status).toBe(401);
    expect(await hook({ event: "webhook.integration" })).toMatchObject({ status: 202, echo: true });
  });

  it("moves the order along once per event and marks COD collected on paid", async () => {
    await addOrder("CBF-WHA2", "confirmed", "courier_provider = 'carrybee', courier_consignment_id = 'FX9', courier_name = 'Carrybee', courier_tracking_id = 'FX9'");
    const ev = (event: string, ts: string, extra = {}) => ({ event, store_id: "S1", consignment_id: "FX9", merchant_order_id: "CBF-WHA2", timestamptz: ts, ...extra });
    expect((await hook(ev("order.picked", "2026-12-06T11:00:00+06:00"))).status).toBe(202);
    expect((await order("CBF-WHA2")).status).toBe("shipped"); // confirmed → packed → shipped
    await hook(ev("order.picked", "2026-12-06T11:00:00+06:00")); // retry: ignored
    expect((await db.prepare("SELECT count(*) AS n FROM order_status_history").first<{ n: number }>())!.n).toBe(2);
    await hook(ev("order.delivery-failed", "2026-12-06T12:00:00+06:00", { attempt: 1, reason: "Not home" }));
    expect(JSON.parse(String((await order("CBF-WHA2")).flags))).toEqual(["Delivery failed"]);
    await hook(ev("order.delivered", "2026-12-07T12:00:00+06:00", { collected_amount: 1060 }));
    await hook(ev("order.paid", "2026-12-08T12:00:00+06:00", { invoice_id: "IX1" }));
    expect(await order("CBF-WHA2")).toMatchObject({ status: "delivered", payment_cod_collected: 1, courier_last_status: "order.paid" });
    await hook({ ...ev("order.at-the-sorting-hub", "2026-12-06T13:00:00+06:00"), consignment_id: "UNKNOWN", merchant_order_id: "CBF-ZZZZ" }); // stored, ignored
    expect((await db.prepare("SELECT count(*) AS n FROM courier_events WHERE order_id IS NULL").first<{ n: number }>())!.n).toBe(1);
  });

  it("a returned parcel puts the order to returned; a mismatch becomes a flag", async () => {
    await addOrder("CBF-WHB2", "shipped", "courier_provider = 'carrybee', courier_consignment_id = 'FX10', courier_name = 'Carrybee'");
    await hook({ event: "order.returned-to-merchant", consignment_id: "FX10", merchant_order_id: "CBF-WHB2", timestamptz: "2026-12-06T10:00:00Z" });
    expect((await order("CBF-WHB2")).status).toBe("returned");
    await addOrder("CBF-WHC2", "cancelled", "courier_provider = 'carrybee', courier_consignment_id = 'FX11', courier_name = 'Carrybee'");
    await hook({ event: "order.delivered", consignment_id: "FX11", timestamptz: "2026-12-06T10:00:00Z" });
    expect(await order("CBF-WHC2")).toMatchObject({ status: "cancelled", flags: expect.stringContaining("courier says delivered") });
  });
});

describe("fallback sync", () => {
  it("polls shipped bookings with no news for 6 h", async () => {
    await addOrder("CBF-SYA2", "shipped", "courier_provider = 'carrybee', courier_consignment_id = 'FX20', courier_name = 'Carrybee', courier_last_event_at = '2026-12-05T00:00:00.000Z'");
    await addOrder("CBF-SYB2", "shipped", "courier_provider = 'carrybee', courier_consignment_id = 'FX21', courier_name = 'Carrybee', courier_last_event_at = '2026-12-06T09:00:00.000Z'");
    reply = () => json({ error: false, data: { transfer_status: "Delivered", consignment_id: "FX20", merchant_order_id: "CBF-SYA2", updated_at: "2026-12-06T08:00:00+00:00" } });
    expect(await syncCourierOrders(db, ctx())).toEqual({ polled: 1, updated: 1 });
    expect(calls[0]!.url).toBe("https://sandbox.carrybee.com/api/v2/orders/FX20/details");
    expect((await order("CBF-SYA2")).status).toBe("delivered");
    expect(await syncCourierOrders(db, ctx())).toEqual({ polled: 0, updated: 0 }); // synced_at is fresh now
  });
});
