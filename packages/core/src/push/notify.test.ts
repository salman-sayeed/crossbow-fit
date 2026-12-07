import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createContactMessage } from "../db/contactMessages.ts";
import type { Database } from "../db/client.ts";
import { deletePushSubscription, getNotificationPrefs, listPushDevices, savePushSubscription, setNotificationPrefs } from "../db/push.ts";
import { type TestDb, createTestDb, insertTestAdmin } from "../db/test-db.ts";
import { DEFAULT_NOTIFICATION_PREFS } from "../notifications.ts";
import { type PushConfig, dispatch, newOrderMessages, notifyStoreEvent, pickNewOrder } from "./notify.ts";
import { fakeBrowser, testVapid } from "./test-helpers.ts";

let t: TestDb;
let db: Database;
let cfg: PushConfig;
let status: Record<string, number> = {};
const posted: string[] = [];

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  await insertTestAdmin(db); // 1 sysadmin
  await db.batch([
    db.prepare("INSERT INTO admins (name, email, password_hash, role, permissions, created_at) VALUES ('Mod A', 'a@test', 'x', 'mod', '[\"messages.view\"]', '2026-01-01T00:00:00Z')"),
    db.prepare("INSERT INTO admins (name, email, password_hash, role, permissions, created_at) VALUES ('Mod B', 'b@test', 'x', 'mod', '[\"orders.view\"]', '2026-01-01T00:00:00Z')"),
  ]);
  cfg = {
    keys: (await testVapid()).keys,
    fetch: async (url) => {
      posted.push(String(url));
      return new Response(null, { status: status[String(url)] ?? 201 });
    },
  };
}, 60_000);
afterAll(async () => t?.dispose());
beforeEach(async () => {
  await db.batch([db.prepare("DELETE FROM push_subscriptions"), db.prepare("DELETE FROM notification_prefs")]);
  status = {};
  posted.length = 0;
});

const ep = (n: string) => `https://fcm.googleapis.com/fcm/send/${n}`;
async function subscribe(adminId: number, name: string) {
  const b = await fakeBrowser();
  return savePushSubscription(db, { id: adminId }, { endpoint: ep(name), p256dh: b.p256dh, auth: b.auth, label: name });
}

describe("subscriptions and prefs", () => {
  it("saves, moves a shared device to the new admin, removes only your own", async () => {
    const { id } = await subscribe(1, "phone");
    await subscribe(2, "phone"); // same browser, other admin logged in
    expect(await listPushDevices(db, 1)).toEqual([]);
    expect((await listPushDevices(db, 2)).map((d) => d.id)).toEqual([id]);
    expect(await deletePushSubscription(db, { id: 1 }, { id })).toEqual({ ok: false, error: "not_found" });
    expect(await deletePushSubscription(db, { id: 2 }, { endpoint: ep("phone") })).toEqual({ ok: true });
    expect(await listPushDevices(db, 2)).toEqual([]);
  });

  it("defaults to everything on and saves a choice", async () => {
    expect(await getNotificationPrefs(db, 1)).toEqual(DEFAULT_NOTIFICATION_PREFS);
    await setNotificationPrefs(db, { id: 1 }, { ...DEFAULT_NOTIFICATION_PREFS, daily_summary: false });
    expect((await getNotificationPrefs(db, 1)).daily_summary).toBe(false);
  });
});

describe("sending", () => {
  it("respects permissions: a mod without orders.view gets no order news", async () => {
    await subscribe(1, "sys");
    await subscribe(2, "modA"); // messages.view only
    await subscribe(3, "modB"); // orders.view, not payments.verify
    const order = { orderNo: "CBF-7K2Q", total: 2450, currency: "BDT", paymentMethod: "bkash" as const, district: "Dhaka" };
    const r = await dispatch(db, cfg, pickNewOrder(order));
    expect(r).toEqual({ sent: 2, failed: 0, removed: 0 });
    expect(posted.sort()).toEqual([ep("modB"), ep("sys")]);

    posted.length = 0;
    const saved = await createContactMessage(db, { name: "Rahim Uddin", phone: "01712345678", topic: "size", message: "Which size fits a 40 chest?" });
    await notifyStoreEvent(db, cfg, { kind: "contact_message", id: saved.ok ? saved.id : 0 });
    expect(posted.sort()).toEqual([ep("modA"), ep("sys")]);
  });

  it("bKash/Nagad orders: payment message for verifiers, new order otherwise; no phone or address", () => {
    const o = { orderNo: "CBF-7K2Q", total: 2450, currency: "BDT", paymentMethod: "nagad" as const, district: "Gazipur" };
    const m = newOrderMessages(o);
    expect(m.order).toEqual({ title: "New order CBF-7K2Q", body: "৳2,450 · Nagad · Gazipur", url: "/orders/CBF-7K2Q", tag: "order-CBF-7K2Q" });
    expect(m.payment?.title).toBe("Nagad payment to verify · CBF-7K2Q");
    expect(newOrderMessages({ ...o, paymentMethod: "cod" }).payment).toBeNull();
  });

  it("honours each admin's off switch", async () => {
    await subscribe(1, "sys");
    await setNotificationPrefs(db, { id: 1 }, { ...DEFAULT_NOTIFICATION_PREFS, order_new: false, payment_verify: false });
    const r = await dispatch(db, cfg, pickNewOrder({ orderNo: "CBF-1", total: 1, currency: "BDT", paymentMethod: "cod", district: null }));
    expect(r.sent).toBe(0);
  });

  it("deletes a device on 404/410 and after 5 other failures", async () => {
    await subscribe(1, "gone");
    await subscribe(1, "flaky");
    status = { [ep("gone")]: 410, [ep("flaky")]: 500 };
    const msg = { title: "t", body: "b", url: "/", tag: "x" };
    expect(await dispatch(db, cfg, () => msg)).toEqual({ sent: 0, failed: 1, removed: 1 });
    expect((await listPushDevices(db, 1)).map((d) => [d.label, d.failCount])).toEqual([["flaky", 1]]);
    for (let i = 0; i < 4; i++) await dispatch(db, cfg, () => msg);
    expect(await listPushDevices(db, 1)).toEqual([]);
  });
});
