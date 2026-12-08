// Order db tests against a real local D1 (workerd through wrangler).
// Each run applies the migrations to a fresh temp database; dev data is never touched.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkoutInput, couponInput, manualOrderInput, productInput } from "../schema/index.ts";
import { upsertCategory } from "./categories.ts";
import type { Database } from "./client.ts";
import { validateCart } from "./cart.ts";
import { couponStatus, createCoupon, deactivateCoupon, getCouponByCode, listCoupons, updateCoupon, validateCoupon } from "./coupons.ts";
import { bulkUpdateOrderStatus, getOrdersByNo, createManualOrder, quoteManualOrder, countOrdersNeedingAction, editOrderItems, getOrderDashboard, markCodCollected, setCourier, createOrder, getOrderForTracking, getPlacedOrder, listOrders, requestCancellation, resolveCancelRequest, shortenAddress, updateOrderStatus, getOrder } from "./orders.ts";
import { blockPhone, getCustomerHistory, listBlockedPhones, unblockPhone } from "./customers.ts";
import { getReport, resolveReportRange } from "./reports.ts";
import { listActivity } from "./activityLogs.ts";
import { EXPORT_CHUNK, csvLine, exportOrdersByNo, exportOrdersChunk, exportProductsChunk } from "./exports.ts";
import { createProduct, deleteProduct, productHasOrders } from "./products.ts";
import { updateSettings } from "./settings.ts";
import { type TestDb, createTestDb, insertTestAdmin } from "./test-db.ts";

let t: TestDb;
let db: Database;
const me = { id: 1 };

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  await insertTestAdmin(db);
  await updateSettings(
    db,
    { storeOpen: true, paymentNumbers: { bkash: "01700000000", nagad: "" }, paymentMethods: { cod: true, bkash: true, nagad: true, bank: false, card: false } },
    me,
  );
  const cat = await upsertCategory(db, { name: "Clothing", slug: "clothing", sortOrder: 0, active: true }, me);
  if (!cat.ok) throw new Error("category");
  const prod = await createProduct(
    db,
    productInput.parse({
      slug: "tee",
      name: "Tee",
      audience: "unisex",
      categoryId: cat.category.id,
      price: 500,
      status: "active",
      variants: [
        { sku: "TEE-A", size: "M", stock: 100 },
        { sku: "TEE-B", size: "L", stock: 100 },
      ],
    }),
    me,
  );
  if (!prod.ok) throw new Error("product");
}, 60_000);

afterAll(async () => {
  await t?.dispose();
});

// ---- helpers ----

async function stock(sku: string): Promise<number> {
  const row = await db.prepare("SELECT stock FROM product_variants WHERE sku = ?").bind(sku).first<{ stock: number }>();
  return row!.stock;
}

async function sold(): Promise<number> {
  const row = await db.prepare("SELECT sold_count FROM products WHERE slug = 'tee'").first<{ sold_count: number }>();
  return row!.sold_count;
}

async function setStock(sku: string, n: number): Promise<void> {
  await db.prepare("UPDATE product_variants SET stock = ? WHERE sku = ?").bind(n, sku).run();
}

let phoneSeq = 0;
function checkout(items: { sku: string; qty: number }[], extra: Record<string, unknown> = {}, address: Record<string, unknown> = {}) {
  return checkoutInput.parse({
    idempotencyKey: crypto.randomUUID(),
    customer: { name: "Test Customer", phone: `0171${String(1000000 + ++phoneSeq).slice(-7)}` },
    address: { district: "Dhaka", zone: "inside_dhaka", full: "House 1, Road 1, Mirpur", ...address },
    items,
    payment: { method: "cod" },
    ...extra,
  });
}

async function placeOrder(items: { sku: string; qty: number }[], phone?: string, altPhone?: string): Promise<string> {
  const input = checkout(items);
  if (phone) input.customer.phone = phone;
  const result = await createOrder(db, input);
  if (!result.ok) throw new Error(`createOrder: ${result.error}`);
  if (altPhone) {
    // Checkout no longer asks for an alt phone; staff may add one later.
    await db.prepare("UPDATE orders SET customer_alt_phone = ? WHERE order_no = ?").bind(altPhone, result.orderNo).run();
  }
  return result.orderNo;
}

async function orderRow(orderNo: string) {
  return (await db.prepare("SELECT * FROM orders WHERE order_no = ?").bind(orderNo).first<Record<string, unknown>>())!;
}

async function move(orderNo: string, ...statuses: Parameters<typeof updateOrderStatus>[2]["status"][]) {
  let last;
  for (const status of statuses) {
    const courier = status === "shipped" ? { courier: { name: "Pathao", trackingId: "P-1" } } : {};
    last = await updateOrderStatus(db, orderNo, { status, ...courier }, me);
    if (!last.ok) return last;
  }
  return last!;
}

async function lastLog(orderNo: string) {
  const row = await db
    .prepare("SELECT action, before, after FROM activity_logs WHERE target = ? ORDER BY id DESC LIMIT 1")
    .bind(`order:${orderNo}`)
    .first<{ action: string; before: string; after: string }>();
  return { action: row!.action, before: JSON.parse(row!.before), after: JSON.parse(row!.after) };
}

// ---- stock ----

describe("stock on status changes", () => {
  it("confirm reduces every line", async () => {
    const [a, b, s] = [await stock("TEE-A"), await stock("TEE-B"), await sold()];
    const no = await placeOrder([{ sku: "TEE-A", qty: 2 }, { sku: "TEE-B", qty: 1 }]);
    expect(await stock("TEE-A")).toBe(a); // placing doesn't touch stock
    expect(await sold()).toBe(s);
    expect(await move(no, "confirmed")).toMatchObject({ ok: true, stock: "reduce" });
    expect([await stock("TEE-A"), await stock("TEE-B")]).toEqual([a - 2, b - 1]);
    expect(await sold()).toBe(s + 3); // both lines are the same product
  });

  it.each([
    ["confirmed → cancelled", ["confirmed"], "cancelled"],
    ["packed → cancelled", ["confirmed", "packed"], "cancelled"],
    ["shipped → returned", ["confirmed", "packed", "shipped"], "returned"],
  ] as const)("%s puts the stock back", async (_label, path, last) => {
    const [a, b, s] = [await stock("TEE-A"), await stock("TEE-B"), await sold()];
    const no = await placeOrder([{ sku: "TEE-A", qty: 3 }, { sku: "TEE-B", qty: 2 }]);
    await move(no, ...path);
    expect([await stock("TEE-A"), await stock("TEE-B")]).toEqual([a - 3, b - 2]);
    expect(await sold()).toBe(s + 5);

    expect(await move(no, last)).toMatchObject({ ok: true, to: last, stock: "restore" });
    expect([await stock("TEE-A"), await stock("TEE-B")]).toEqual([a, b]);
    expect(await sold()).toBe(s);

    const log = await lastLog(no);
    expect(log.action).toBe("order.status");
    expect(log.after).toMatchObject({
      status: last,
      stock: { change: "restore", lines: [{ sku: "TEE-A", qty: 3 }, { sku: "TEE-B", qty: 2 }] },
    });
  });

  it.each([
    ["placed → cancelled", [], "cancelled"],
    ["unreachable → cancelled", ["unreachable"], "cancelled"],
    ["delivered → returned", ["confirmed", "packed", "shipped", "delivered"], "returned"],
  ] as const)("%s doesn't change stock", async (_label, path, last) => {
    const no = await placeOrder([{ sku: "TEE-A", qty: 1 }]);
    if (path.length) await move(no, ...path);
    const [before, s] = [await stock("TEE-A"), await sold()];
    expect(await move(no, last)).toMatchObject({ ok: true, stock: null });
    expect(await stock("TEE-A")).toBe(before);
    expect(await sold()).toBe(s);
  });

  it("two cancels at the same time restore only once", async () => {
    const no = await placeOrder([{ sku: "TEE-A", qty: 4 }]);
    await move(no, "confirmed");
    const before = await stock("TEE-A");
    const results = await Promise.all([move(no, "cancelled"), move(no, "cancelled"), move(no, "cancelled")]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await stock("TEE-A")).toBe(before + 4);
    const history = await db
      .prepare("SELECT count(*) AS n FROM order_status_history h JOIN orders o ON o.id = h.order_id WHERE o.order_no = ? AND h.status = 'cancelled'")
      .bind(no)
      .first<{ n: number }>();
    expect(history!.n).toBe(1);
  });

  it("can't cancel a cancelled order again", async () => {
    const no = await placeOrder([{ sku: "TEE-A", qty: 1 }]);
    await move(no, "confirmed", "cancelled");
    const before = await stock("TEE-A");
    expect(await move(no, "cancelled")).toEqual({ ok: false, error: "invalid_transition" });
    expect(await stock("TEE-A")).toBe(before);
  });

  it("confirm with too little stock changes nothing", async () => {
    await setStock("TEE-B", 5);
    const no = await placeOrder([{ sku: "TEE-A", qty: 1 }, { sku: "TEE-B", qty: 5 }]);
    await setStock("TEE-B", 4); // someone else took one meanwhile
    const [a, s] = [await stock("TEE-A"), await sold()];
    expect(await move(no, "confirmed")).toEqual({ ok: false, error: "insufficient_stock" });
    expect(await sold()).toBe(s); // rolled back with the stock
    expect([await stock("TEE-A"), await stock("TEE-B")]).toEqual([a, 4]); // TEE-A not reduced either
    await setStock("TEE-B", 100);
  });

  it("cancel after a restock still restores the exact quantity", async () => {
    const no = await placeOrder([{ sku: "TEE-A", qty: 2 }]);
    await move(no, "confirmed");
    await setStock("TEE-A", 50); // admin edited stock in between
    await move(no, "cancelled");
    expect(await stock("TEE-A")).toBe(52);
  });
});

// ---- listOrders ----

describe("listOrders", () => {
  it("pages with a cursor without gaps or repeats", async () => {
    for (let i = 0; i < 7; i++) await placeOrder([{ sku: "TEE-B", qty: 1 }]);
    const all = (await listOrders(db, { pageSize: 100 })).orders.map((o) => o.orderNo);

    const seen: string[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 100; i++) {
      const page = await listOrders(db, { pageSize: 3, cursor });
      seen.push(...page.orders.map((o) => o.orderNo));
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    expect(seen).toEqual(all);
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("finds orders by main phone or alt phone, in any format", async () => {
    const byMain = await placeOrder([{ sku: "TEE-B", qty: 1 }], "01999000111");
    const byAlt = await placeOrder([{ sku: "TEE-B", qty: 1 }], "01888000222", "01999000111");
    const found = (await listOrders(db, { phone: "+880 1999-000111" })).orders.map((o) => o.orderNo);
    expect(found.sort()).toEqual([byMain, byAlt].sort());
  });

  it("filters by status", async () => {
    const result = await listOrders(db, { status: "cancelled", pageSize: 100 });
    expect(result.orders.length).toBeGreaterThan(0);
    expect(result.orders.every((o) => o.status === "cancelled")).toBe(true);
  });

  it("returns nothing for a bad cursor or bad phone", async () => {
    expect((await listOrders(db, { cursor: "garbage" })).orders).toEqual([]);
    expect((await listOrders(db, { phone: "123" })).orders).toEqual([]);
  });
});

// ---- checkout ----

describe("createOrder: zone, delivery, payment", () => {
  it.each([
    ["Dhaka", "inside_dhaka", "inside_dhaka", 70],
    ["Dhaka", "dhaka_suburb", "dhaka_suburb", 100],
    ["Gazipur", "inside_dhaka", "dhaka_suburb", 100], // browser's zone ignored
    ["Narayanganj", undefined, "dhaka_suburb", 100],
    ["Sylhet", "inside_dhaka", "outside_dhaka", 130],
  ] as const)("%s + %s → %s (%i)", async (district, zone, expected, charge) => {
    const result = await createOrder(db, checkout([{ sku: "TEE-A", qty: 1 }], {}, { district, zone }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const row = await orderRow(result.orderNo);
    expect(row).toMatchObject({ address_zone: expected, delivery_charge: charge, subtotal: 500, total: 500 + charge });
  });

  it("Dhaka without a city/outside choice is rejected by the schema", () => {
    const bad = checkoutInput.safeParse({ ...checkout([{ sku: "TEE-A", qty: 1 }]), address: { district: "Dhaka", full: "House 1, Road 1, Mirpur" } });
    expect(bad.success).toBe(false);
  });

  it("bKash starts pending_verification with nothing paid; a method without a number is refused", async () => {
    const ok = await createOrder(db, checkout([{ sku: "TEE-A", qty: 1 }], { payment: { method: "bkash" } }));
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(await orderRow(ok.orderNo)).toMatchObject({ payment_status: "pending_verification", payment_amount_paid: 0 });
    const nagad = await createOrder(db, checkout([{ sku: "TEE-A", qty: 1 }], { payment: { method: "nagad" } }));
    expect(nagad).toEqual({ ok: false, error: "payment_method_unavailable" });
  });

  it("sold-out and short lines are named", async () => {
    await setStock("TEE-B", 0);
    const r = await createOrder(db, checkout([{ sku: "TEE-A", qty: 1 }, { sku: "TEE-B", qty: 1 }]));
    expect(r).toMatchObject({ ok: false, error: "unavailable", lines: [{ sku: "TEE-B", name: "Tee", size: "L", available: 0 }] });
    await setStock("TEE-B", 2);
    const short = await createOrder(db, checkout([{ sku: "TEE-B", qty: 3 }]));
    expect(short).toMatchObject({ ok: false, error: "insufficient_stock", lines: [{ sku: "TEE-B", available: 2 }] });
    await setStock("TEE-B", 100);
  });

  it("the same idempotency key returns the same order", async () => {
    const input = checkout([{ sku: "TEE-A", qty: 1 }]);
    const [a, b] = await Promise.all([createOrder(db, input), createOrder(db, input)]);
    const c = await createOrder(db, input);
    expect(a.ok && b.ok && c.ok).toBe(true);
    if (!a.ok || !b.ok || !c.ok) return;
    expect(new Set([a.orderNo, b.orderNo, c.orderNo]).size).toBe(1);
    expect(c.existing).toBe(true);
  });

  it("getPlacedOrder shows only the first name and a masked phone", async () => {
    const no = await placeOrder([{ sku: "TEE-A", qty: 1 }], "01712345234");
    expect(await getPlacedOrder(db, no)).toEqual({
      orderNo: no, firstName: "Test", phoneMasked: "017•••••234", phoneLast3: "234", paymentMethod: "cod", status: "placed",
    });
    expect(await getPlacedOrder(db, "CBF-ZZZZ")).toBeNull();
  });
});

describe("validateCart", () => {
  it("flags unavailable, price changes and reduced quantities", async () => {
    await setStock("TEE-B", 2);
    const lines = await validateCart(db, [
      { sku: "TEE-A", qty: 1, price: 450 },
      { sku: "TEE-B", qty: 5, price: 500 },
      { sku: "NOPE-1", qty: 1 },
    ], "BDT");
    expect(lines.map((l) => [l.sku, l.qty, l.flags])).toEqual([
      ["TEE-A", 1, { unavailable: false, priceChanged: true, qtyReduced: false }],
      ["TEE-B", 2, { unavailable: false, priceChanged: false, qtyReduced: true }],
      ["NOPE-1", 0, { unavailable: true, priceChanged: false, qtyReduced: false }],
    ]);
    expect(lines[0]).toMatchObject({ price: 500, product: { slug: "tee", name: "Tee", size: "M" }, maxQty: 10 });
    await setStock("TEE-B", 100);
  });
});

describe("coupons", () => {
  beforeAll(async () => {
    await createCoupon(db, couponInput.parse({ code: "WELCOME10", type: "percent", value: 10, maxDiscount: 200 }), me);
    await createCoupon(db, couponInput.parse({ code: "FLAT100", type: "fixed", value: 100, minSubtotal: 1000 }), me);
    await createCoupon(db, couponInput.parse({ code: "ONCE", type: "fixed", value: 50, usageLimit: 1 }), me);
  });

  it("validates code, minimum and cap", async () => {
    expect(await validateCoupon(db, "welcome10", 1500)).toEqual({ ok: true, code: "WELCOME10", discount: 150 });
    expect(await validateCoupon(db, "WELCOME10", 5000)).toMatchObject({ discount: 200 });
    expect(await validateCoupon(db, "FLAT100", 999)).toEqual({ ok: false, reason: "min_subtotal", minSubtotal: 1000 });
    expect(await validateCoupon(db, "NOPE", 999)).toEqual({ ok: false, reason: "not_found" });
  });

  it("discount is on the subtotal only and used_count follows place/cancel", async () => {
    const r = await createOrder(db, checkout([{ sku: "TEE-A", qty: 3 }], { couponCode: "FLAT100" }, { district: "Sylhet" }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(await orderRow(r.orderNo)).toMatchObject({ subtotal: 1500, discount: 100, delivery_charge: 130, total: 1530, coupon_code: "FLAT100" });
    expect((await getCouponByCode(db, "FLAT100"))!.usedCount).toBe(1);
    await updateOrderStatus(db, r.orderNo, { status: "cancelled" }, me);
    expect((await getCouponByCode(db, "FLAT100"))!.usedCount).toBe(0);
  });

  it("usage limit holds when two orders race", async () => {
    const results = await Promise.all([
      createOrder(db, checkout([{ sku: "TEE-A", qty: 1 }], { couponCode: "ONCE" })),
      createOrder(db, checkout([{ sku: "TEE-A", qty: 1 }], { couponCode: "ONCE" })),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({ error: "coupon_invalid", coupon: { reason: "used_up" } });
    expect((await getCouponByCode(db, "ONCE"))!.usedCount).toBe(1);
  });

  it("a deactivated coupon looks like a missing one", async () => {
    await deactivateCoupon(db, "WELCOME10", me);
    expect(await validateCoupon(db, "WELCOME10", 1500)).toEqual({ ok: false, reason: "not_found" });
    const r = await createOrder(db, checkout([{ sku: "TEE-A", qty: 1 }], { couponCode: "WELCOME10" }));
    expect(r).toMatchObject({ ok: false, error: "coupon_invalid" });
  });

  it("status: active / scheduled / expired / disabled, same in SQL and in code", async () => {
    const now = new Date();
    const day = 86_400_000;
    const iso = (ms: number) => new Date(now.getTime() + ms).toISOString();
    await createCoupon(db, couponInput.parse({ code: "LATER", type: "fixed", value: 10, startsAt: iso(day) }), me);
    await createCoupon(db, couponInput.parse({ code: "PAST", type: "fixed", value: 10, endsAt: iso(-day) }), me);
    await createCoupon(db, couponInput.parse({ code: "USEDUP", type: "fixed", value: 10, usageLimit: 1 }), me);
    await db.prepare("UPDATE coupons SET used_count = 1 WHERE code = 'USEDUP'").run();
    const all = await listCoupons(db);
    const byCode = Object.fromEntries(all.map((c) => [c.code, couponStatus(c, now)]));
    expect(byCode).toMatchObject({ LATER: "scheduled", PAST: "expired", USEDUP: "expired", WELCOME10: "disabled", FLAT100: "active" });
    for (const status of ["active", "scheduled", "expired", "disabled"] as const) {
      const codes = (await listCoupons(db, { status, now })).map((c) => c.code).sort();
      expect(codes).toEqual(all.filter((c) => byCode[c.code] === status).map((c) => c.code).sort());
    }
  });

  it("update keeps the code, logs before/after, and lists orders that used it", async () => {
    const r = await updateCoupon(db, "FLAT100", { value: 120 }, me);
    expect(r).toMatchObject({ ok: true, coupon: { code: "FLAT100", value: 120 } });
    const log = await db.prepare("SELECT before, after FROM activity_logs WHERE action = 'coupon.update' ORDER BY id DESC").first<{ before: string; after: string }>();
    expect(JSON.parse(log!.before).value).toBe(100);
    expect(JSON.parse(log!.after).value).toBe(120);
    const { orders } = await listOrders(db, { couponCode: "flat100" });
    expect(orders.length).toBeGreaterThan(0);
    expect((await listOrders(db, { couponCode: "WELCOME10" })).orders).toEqual([]);
  });
});

// ---- tracking (customer) ----

/** Every key, nested, as "a.b" paths. Arrays use "[]". */
function keyPaths(value: unknown, prefix = ""): string[] {
  if (Array.isArray(value)) return [...new Set(value.flatMap((v) => keyPaths(v, `${prefix}[]`)))];
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([k, v]) => {
      const path = prefix ? `${prefix}.${k}` : k;
      return v && typeof v === "object" ? [path, ...keyPaths(v, path)] : [path];
    });
  }
  return [];
}

describe("getOrderForTracking", () => {
  it("returns exactly the customer-safe keys, nothing internal", async () => {
    const no = await placeOrder([{ sku: "TEE-A", qty: 2 }], "01812345234");
    // Fill every internal field so a leak would show up.
    await db
      .prepare(
        `UPDATE orders SET customer_email = 'a@b.c', customer_alt_phone = '01900000000', address_note = 'gate code 1234',
           address_full = 'House 12, Road 5, Block C, Mirpur 10, near the blue mosque',
           payment_sender_number = '01811111111', payment_trx_id = 'TRX123', payment_verified_by = 1,
           payment_verified_at = '2026-01-01T00:00:00Z', flags = '["vip"]', courier_name = 'Pathao', courier_tracking_id = 'P-1'
         WHERE order_no = ?`,
      )
      .bind(no)
      .run();
    await db.prepare("INSERT INTO order_call_notes (order_id, text, at, by) SELECT id, 'secret note', '2026-01-01T00:00:00Z', 1 FROM orders WHERE order_no = ?").bind(no).run();
    await move(no, "confirmed", "packed", "shipped");

    const t = await getOrderForTracking(db, no, "01812345234");
    expect(keyPaths(t).sort()).toEqual(
      [
        "orderNo", "createdAt", "status",
        "statusHistory", "statusHistory[].status", "statusHistory[].at",
        "courier", "courier.name", "courier.trackingId",
        "items", "items[].name", "items[].size", "items[].qty", "items[].unitPrice", "items[].image", "items[].slug",
        "subtotal", "discount", "deliveryCharge", "total", "currency",
        "payment", "payment.method", "payment.status", "payment.codAmount",
        "customer", "customer.firstName", "customer.phoneMasked",
        "delivery", "delivery.district", "delivery.address",
        "cancelRequest",
      ].sort(),
    );
    const text = JSON.stringify(t);
    for (const secret of ["a@b.c", "01900000000", "gate code", "01811111111", "TRX123", "vip", "secret note", "01812345234", "blue mosque"]) {
      expect(text).not.toContain(secret);
    }
    expect(t!.customer).toEqual({ firstName: "Test", phoneMasked: "018•••••234" });
    expect(t!.delivery).toEqual({ district: "Dhaka", address: "House 12, Road 5, Block C…" });
    expect(t!.courier).toEqual({ name: "Pathao", trackingId: "P-1" });
    expect(t!.items).toEqual([{ name: "Tee", size: "M", qty: 2, unitPrice: 500, image: null, slug: "tee" }]);
    expect(t!.statusHistory.map((h) => h.status)).toEqual(["placed", "confirmed", "packed", "shipped"]);
  });

  it("hides the courier until the order is shipped", async () => {
    const no = await placeOrder([{ sku: "TEE-A", qty: 1 }], "01812345235");
    await db.prepare("UPDATE orders SET courier_name = 'Pathao', courier_tracking_id = 'P-2' WHERE order_no = ?").bind(no).run();
    expect((await getOrderForTracking(db, no, "01812345235"))!.courier).toBeNull();
  });

  it("needs order number AND phone; accepts any common input form", async () => {
    const no = await placeOrder([{ sku: "TEE-A", qty: 1 }], "01812345236", "01912345236");
    const code = no.slice(4).toLowerCase();
    expect(await getOrderForTracking(db, ` ${code} `, "+880 1812-345236")).not.toBeNull();
    expect(await getOrderForTracking(db, no, "01912345236")).not.toBeNull(); // staff-added alt phone
    expect(await getOrderForTracking(db, no, "01812345299")).toBeNull();
    expect(await getOrderForTracking(db, "CBF-2222", "01812345236")).toBeNull();
    expect(await getOrderForTracking(db, "junk", "01812345236")).toBeNull();
  });

  it("shortens the address", () => {
    expect(shortenAddress("House 12, Road 5, Block C, Mirpur 10, Dhaka")).toBe("House 12, Road 5, Block C…");
    expect(shortenAddress("  Short   address ")).toBe("Short address");
  });
});

describe("requestCancellation", () => {
  async function cancelLogs(no: string) {
    const { results } = await db
      .prepare("SELECT admin_id, after FROM activity_logs WHERE target = ? AND action = 'order.cancel_request'")
      .bind(`order:${no}`)
      .all<{ admin_id: number | null; after: string }>();
    return results;
  }

  it("records a pending request + customer log, without changing status or stock", async () => {
    const no = await placeOrder([{ sku: "TEE-B", qty: 1 }], "01812345240");
    await move(no, "confirmed");
    const before = await stock("TEE-B");

    expect(await requestCancellation(db, { orderNo: no, phone: "01812345240", reason: "mistake", note: "sorry" })).toEqual({ ok: true });
    const row = await orderRow(no);
    expect(row.status).toBe("confirmed");
    expect(JSON.parse(row.cancel_request as string)).toMatchObject({ state: "pending", reason: "mistake", note: "sorry" });
    expect(await stock("TEE-B")).toBe(before);
    const logs = await cancelLogs(no);
    expect(logs).toHaveLength(1);
    expect(logs[0]!.admin_id).toBeNull();
    expect(JSON.parse(logs[0]!.after)).toMatchObject({ actor: "customer", state: "pending", reason: "mistake" });

    expect((await getOrderForTracking(db, no, "01812345240"))!.cancelRequest).toEqual({ state: "pending" });
  });

  it("refuses a second pending request (and writes no second log)", async () => {
    const no = await placeOrder([{ sku: "TEE-A", qty: 1 }], "01812345241");
    expect((await requestCancellation(db, { orderNo: no, phone: "01812345241" })).ok).toBe(true);
    expect(await requestCancellation(db, { orderNo: no, phone: "01812345241" })).toEqual({ ok: false, error: "already_requested" });
    expect(await cancelLogs(no)).toHaveLength(1);
  });

  it("two requests at once: exactly one wins", async () => {
    const no = await placeOrder([{ sku: "TEE-A", qty: 1 }], "01812345242");
    const results = await Promise.all([1, 2, 3].map(() => requestCancellation(db, { orderNo: no, phone: "01812345242" })));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await cancelLogs(no)).toHaveLength(1);
  });

  it("only while placed or confirmed", async () => {
    const no = await placeOrder([{ sku: "TEE-A", qty: 1 }], "01812345243");
    await move(no, "confirmed", "packed");
    expect(await requestCancellation(db, { orderNo: no, phone: "01812345243" })).toEqual({ ok: false, error: "not_allowed" });
    expect((await orderRow(no)).cancel_request).toBeNull();
  });

  it("same not_found for a wrong phone and a missing order", async () => {
    const no = await placeOrder([{ sku: "TEE-A", qty: 1 }], "01812345244");
    expect(await requestCancellation(db, { orderNo: no, phone: "01812345299" })).toEqual({ ok: false, error: "not_found" });
    expect(await requestCancellation(db, { orderNo: "CBF-2222", phone: "01812345244" })).toEqual({ ok: false, error: "not_found" });
  });

  it("the pending filter uses the partial index", async () => {
    const { results } = await db
      .prepare(
        `EXPLAIN QUERY PLAN SELECT id FROM orders WHERE json_extract(cancel_request, '$.state') = 'pending'
         ORDER BY created_at DESC, id DESC LIMIT 50`,
      )
      .all<{ detail: string }>();
    expect(results.map((r) => r.detail).join("\n")).toContain("orders_cancel_pending");
  });
});

describe("resolveCancelRequest (admin)", () => {
  it("lists pending requests with a badge flag, resolves with by/at + log, and leaves the status alone", async () => {
    const no = await placeOrder([{ sku: "TEE-A", qty: 1 }], "01812345250");
    const other = await placeOrder([{ sku: "TEE-A", qty: 1 }], "01812345251");
    await requestCancellation(db, { orderNo: no, phone: "01812345250", reason: "too_slow" });

    const listed = await listOrders(db, { cancelRequested: true, pageSize: 100 });
    expect(listed.orders.map((o) => o.orderNo)).toContain(no);
    expect(listed.orders.map((o) => o.orderNo)).not.toContain(other);
    expect(listed.orders.every((o) => o.cancelRequested)).toBe(true);
    const all = await listOrders(db, { pageSize: 100 });
    expect(all.orders.find((o) => o.orderNo === other)!.cancelRequested).toBe(false);

    expect(await resolveCancelRequest(db, no, me)).toEqual({ ok: true });
    const order = (await getOrder(db, no))!;
    expect(order.status).toBe("placed");
    expect(order.cancelRequest).toMatchObject({ state: "resolved", reason: "too_slow", resolvedBy: 1 });
    expect(order.cancelRequest!.resolvedAt).toMatch(/Z$/);
    expect((await listOrders(db, { cancelRequested: true, pageSize: 100 })).orders.map((o) => o.orderNo)).not.toContain(no);

    const log = await lastLog(no);
    expect(log.action).toBe("order.cancel_request_resolve");
    expect(log.before).toMatchObject({ state: "pending", orderStatus: "placed" });
    expect(log.after).toMatchObject({ state: "resolved", resolvedBy: 1 });

    expect(await resolveCancelRequest(db, no, me)).toEqual({ ok: false, error: "not_pending" });
    expect(await resolveCancelRequest(db, other, me)).toEqual({ ok: false, error: "not_pending" });
    expect(await resolveCancelRequest(db, "CBF-2222", me)).toEqual({ ok: false, error: "not_found" });

    // After it is resolved the customer may ask again.
    expect((await requestCancellation(db, { orderNo: no, phone: "01812345250" })).ok).toBe(true);
  });

  it("resolving twice at once: one wins, one log row", async () => {
    const no = await placeOrder([{ sku: "TEE-A", qty: 1 }], "01812345252");
    await requestCancellation(db, { orderNo: no, phone: "01812345252" });
    const results = await Promise.all([1, 2].map(() => resolveCancelRequest(db, no, me)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const { results: logs } = await db
      .prepare("SELECT 1 FROM activity_logs WHERE target = ? AND action = 'order.cancel_request_resolve'")
      .bind(`order:${no}`)
      .all();
    expect(logs).toHaveLength(1);
  });

  it("cancelling still goes through updateOrderStatus and puts stock back", async () => {
    const no = await placeOrder([{ sku: "TEE-B", qty: 2 }], "01812345253");
    await move(no, "confirmed");
    const held = await stock("TEE-B");
    await requestCancellation(db, { orderNo: no, phone: "01812345253" });
    expect((await move(no, "cancelled")).ok).toBe(true);
    expect(await stock("TEE-B")).toBe(held + 2);
    expect((await resolveCancelRequest(db, no, me)).ok).toBe(true);
  });

  it("the filter with keyset paging still uses the partial index", async () => {
    const { results } = await db
      .prepare(
        `EXPLAIN QUERY PLAN SELECT id FROM orders WHERE json_extract(cancel_request, '$.state') = 'pending'
         AND (created_at, id) < ('2027-01-01T00:00:00Z', 999) ORDER BY created_at DESC, id DESC LIMIT 51`,
      )
      .all<{ detail: string }>();
    expect(results.map((r) => r.detail).join("\n")).toContain("orders_cancel_pending");
  });
});

describe("admin order tools", () => {
  it("searches by order no, phone and name prefix, and filters by payment", async () => {
    const no = await placeOrder([{ sku: "TEE-A", qty: 1 }], "01755500001");
    await db.prepare("UPDATE orders SET customer_name = 'Zubair Searchable' WHERE order_no = ?").bind(no).run();
    expect((await listOrders(db, { q: no })).orders.map((o) => o.orderNo)).toEqual([no]);
    expect((await listOrders(db, { q: "01755500001" })).orders.map((o) => o.orderNo)).toEqual([no]);
    expect((await listOrders(db, { q: "zubair s" })).orders.map((o) => o.orderNo)).toEqual([no]);
    expect((await listOrders(db, { q: "%" })).orders.length).toBe(0);
    const cod = await listOrders(db, { q: no, paymentMethod: "cod", statuses: ["placed"] });
    expect(cod.orders[0]?.itemCount).toBe(1);
    expect((await listOrders(db, { q: no, paymentMethod: "bkash" })).orders.length).toBe(0);
  });

  it("counts the dashboard and the badge", async () => {
    await placeOrder([{ sku: "TEE-A", qty: 1 }]);
    const d = await getOrderDashboard(db);
    expect(d.placed).toBeGreaterThan(0);
    expect(d.today.count).toBeGreaterThan(0);
    expect(await countOrdersNeedingAction(db)).toBeGreaterThanOrEqual(d.placed);
  });

  it("edits lines with server totals, only before confirm", async () => {
    const no = await placeOrder([{ sku: "TEE-A", qty: 1 }]);
    const v = await db.prepare("SELECT id, sku FROM product_variants WHERE sku IN ('TEE-A','TEE-B') ORDER BY sku").all<{ id: number }>();
    const [a, b] = v.results;
    const r = await editOrderItems(db, no, { lines: [{ variantId: a!.id, qty: 2, unitPrice: 300 }, { variantId: b!.id, qty: 1, unitPrice: 100 }] }, me);
    expect(r).toMatchObject({ ok: true, subtotal: 700 });
    const o = await getOrder(db, no);
    expect(o!.items.map((i) => [i.sku, i.qty])).toEqual([["TEE-A", 2], ["TEE-B", 1]]);
    expect(o!.total).toBe(700 + o!.deliveryCharge);
    expect(await editOrderItems(db, no, { lines: [{ variantId: a!.id, qty: 1, unitPrice: 1 }, { variantId: a!.id, qty: 1, unitPrice: 1 }] }, me)).toEqual({ ok: false, error: "duplicate_line" });
    await move(no, "confirmed");
    expect(await editOrderItems(db, no, { lines: [{ variantId: a!.id, qty: 1, unitPrice: 1 }] }, me)).toEqual({ ok: false, error: "locked" });
  });

  it("needs a courier before shipped, then COD can be collected once", async () => {
    const no = await placeOrder([{ sku: "TEE-A", qty: 1 }]);
    await move(no, "confirmed", "packed");
    expect(await updateOrderStatus(db, no, { status: "shipped" }, me)).toEqual({ ok: false, error: "courier_required" });
    expect(await markCodCollected(db, no, me)).toEqual({ ok: false, error: "not_allowed" });
    expect(await setCourier(db, no, { name: "Steadfast", trackingId: "S1" }, me)).toEqual({ ok: true });
    expect((await updateOrderStatus(db, no, { status: "shipped" }, me)).ok).toBe(true);
    expect(await markCodCollected(db, no, me)).toEqual({ ok: true });
    expect(await markCodCollected(db, no, me)).toEqual({ ok: false, error: "not_allowed" });
  });
});

// ---- customers (history, blocked phones) ----

describe("customers", () => {
  const phone = "01811111111";

  it("history counts by status and spend from delivered orders; risky over 50% returned/cancelled", async () => {
    const a = await placeOrder([{ sku: "TEE-A", qty: 1 }], phone);
    const b = await placeOrder([{ sku: "TEE-A", qty: 1 }], phone);
    const c = await placeOrder([{ sku: "TEE-A", qty: 1 }], "01822222222", phone); // alt phone counts too
    await move(a, "confirmed", "packed", "shipped", "delivered");
    await move(b, "cancelled");
    let h = await getCustomerHistory(db, "+8801811111111");
    const total = Number((await orderRow(a)).total);
    expect(h).toMatchObject({ phone, total: 3, delivered: 1, cancelled: 1, returned: 0, totalSpent: total, blocked: null, risky: false });
    await move(c, "cancelled");
    h = await getCustomerHistory(db, phone);
    expect(h).toMatchObject({ cancelled: 2, risky: true });
    expect(await getCustomerHistory(db, "123")).toBeNull();
  });

  it("blocked numbers are rejected at checkout; unblock lets them order again; both logged", async () => {
    expect(await blockPhone(db, me, "01933333333", "Fake orders")).toEqual({ ok: true });
    expect(await blockPhone(db, me, "+8801933333333", "again")).toEqual({ ok: false, error: "already_blocked" });
    expect(await blockPhone(db, me, "12", "")).toEqual({ ok: false, error: "invalid_phone" });
    const input = checkout([{ sku: "TEE-A", qty: 1 }]);
    input.customer.phone = "01933333333";
    expect(await createOrder(db, input)).toEqual({ ok: false, error: "blocked" });
    expect((await getCustomerHistory(db, "01933333333"))!).toMatchObject({ blocked: { reason: "Fake orders" }, risky: true });
    expect((await listBlockedPhones(db))[0]).toMatchObject({ phone: "01933333333", reason: "Fake orders" });
    expect(await unblockPhone(db, me, "01933333333")).toEqual({ ok: true });
    expect(await unblockPhone(db, me, "01933333333")).toEqual({ ok: false, error: "not_found" });
    expect((await createOrder(db, { ...input, idempotencyKey: crypto.randomUUID() })).ok).toBe(true);
    const logs = await db.prepare("SELECT action FROM activity_logs WHERE target = 'phone:01933333333' ORDER BY id").all<{ action: string }>();
    expect(logs.results.map((l) => l.action)).toEqual(["customer.block", "customer.unblock"]);
  });

  it("history query uses the phone indexes", async () => {
    const plan = await db
      .prepare("EXPLAIN QUERY PLAN SELECT count(*) FROM orders WHERE id IN (SELECT id FROM orders WHERE customer_phone = ? UNION SELECT id FROM orders WHERE customer_alt_phone = ?)")
      .bind(phone, phone)
      .all<{ detail: string }>();
    const text = plan.results.map((r) => r.detail).join(" | ");
    expect(text).toContain("orders_customer_phone");
    expect(text).toContain("orders_customer_alt_phone");
  });
});

describe("reports", () => {
  it("resolves Dhaka-day ranges; bad custom input falls back to 7 days", () => {
    const now = new Date("2026-03-15T20:00:00Z"); // 16 Mar 02:00 in Dhaka
    expect(resolveReportRange({ range: "today" }, now)).toMatchObject({ fromDay: "2026-03-16", from: "2026-03-15T18:00:00.000Z", to: "2026-03-16T18:00:00.000Z", days: ["2026-03-16"] });
    expect(resolveReportRange({}, now)).toMatchObject({ id: "7d", fromDay: "2026-03-10", toDay: "2026-03-16" });
    expect(resolveReportRange({ range: "month" }, now).days).toHaveLength(16);
    expect(resolveReportRange({ range: "custom", from: "2026-02-01", to: "2026-02-28" }, now)).toMatchObject({ id: "custom", invalid: false });
    expect(resolveReportRange({ range: "custom", from: "2026-03-01", to: "2026-02-01" }, now)).toMatchObject({ id: "7d", invalid: true });
    expect(resolveReportRange({ range: "custom", from: "2024-01-01", to: "2026-01-01" }, now).invalid).toBe(true);
  });

  it("aggregates cards, days, products, sections and payment methods", async () => {
    const day = resolveReportRange({ range: "today" });
    const before = await getReport(db, day);
    const a = await placeOrder([{ sku: "TEE-A", qty: 2 }]);
    const b = await placeOrder([{ sku: "TEE-B", qty: 1 }]);
    await placeOrder([{ sku: "TEE-A", qty: 1 }]); // placed: not a sale
    await move(a, "confirmed", "packed", "shipped", "delivered");
    await move(b, "cancelled");
    const r = await getReport(db, day);
    const total = Number((await orderRow(a)).total);
    expect(r.orders - before.orders).toBe(3);
    expect(r.delivered - before.delivered).toBe(1);
    expect(r.cancelled - before.cancelled).toBe(1);
    expect(r.revenue - before.revenue).toBe(total);
    expect(r.perDay).toHaveLength(1);
    expect(r.perDay[0]!.orders).toBe(r.orders);
    const tee = (x: typeof r) => x.topProducts.find((p) => p.name === "Tee")?.units ?? 0;
    expect(tee(r) - tee(before)).toBe(2);
    expect(r.bySection.find((s) => s.section === "unisex")!.sales).toBeGreaterThanOrEqual(1000);
    expect(r.byPayment.find((p) => p.method === "cod")!.orders).toBeGreaterThanOrEqual(3);
    expect(r.cancellationRate).toBeCloseTo(r.cancelled / r.orders);
  });

  it("range queries use the created_at index", async () => {
    const plan = await db
      .prepare("EXPLAIN QUERY PLAN SELECT i.product_id, sum(i.qty) FROM orders o JOIN order_items i ON i.order_id = o.id WHERE o.created_at >= ? AND o.created_at < ? AND o.status IN ('confirmed','delivered') GROUP BY i.product_id")
      .bind("2026-01-01", "2026-02-01")
      .all<{ detail: string }>();
    const text = plan.results.map((r) => r.detail).join(" | ");
    expect(text).toMatch(/orders_(status_)?created/);
    expect(text).toContain("order_items_order");
    expect(text).not.toMatch(/SCAN o\b(?! USING)/);
  });
});

describe("activity log + export", () => {
  it("lists newest first with keyset pages and filters by person, action prefix and date", async () => {
    const a = await placeOrder([{ sku: "TEE-A", qty: 1 }]);
    await move(a, "confirmed", "cancelled");
    const first = await listActivity(db, { action: "order.", limit: 1 });
    expect(first.rows).toHaveLength(1);
    expect(first.rows[0]!.target).toBe(`order:${a}`);
    expect(first.rows[0]!.adminName).toBeTruthy();
    const second = await listActivity(db, { action: "order.", limit: 1, before: first.next! });
    expect(second.rows[0]!.id).toBeLessThan(first.rows[0]!.id);
    expect((await listActivity(db, { person: 1, action: "order.status" })).rows.every((r) => r.adminId === 1 && r.action.startsWith("order.status"))).toBe(true);
    expect((await listActivity(db, { person: "none" })).rows.every((r) => r.adminId === null)).toBe(true);
    expect((await listActivity(db, { from: "2999-01-01T00:00:00.000Z" })).rows).toHaveLength(0);
    expect(typeof first.rows[0]!.after).toBe("object");
  });

  it("log queries use an index for each filter", async () => {
    const plan = async (where: string, ...b: unknown[]) =>
      (await db.prepare(`EXPLAIN QUERY PLAN SELECT id FROM activity_logs l WHERE ${where} ORDER BY l.at DESC, l.id DESC LIMIT 51`).bind(...b).all<{ detail: string }>()).results.map((r) => r.detail).join(" | ");
    expect(await plan("l.action >= ? AND l.action < ?", "order.", "order/")).toContain("activity_logs_action");
    expect(await plan("l.admin_id = ?", 1)).toContain("activity_logs_admin");
    expect(await plan("l.at <= ? AND (l.at < ? OR l.id < ?)", "x", "x", 9)).toContain("activity_logs_at");
  });

  it("exports orders in a range by keyset chunks and products per variant; CSV escapes", async () => {
    const range = resolveReportRange({ range: "today" });
    const { rows, next } = await exportOrdersChunk(db, range, null);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length < EXPORT_CHUNK ? next : "skip").toBe(rows.length < EXPORT_CHUNK ? null : "skip");
    expect(String(rows[0]!.items)).toMatch(/TEE-[AB] ×\d/);
    const after = await exportOrdersChunk(db, range, { at: String(rows.at(-1)!.created_at), id: Number(rows.at(-1)!._id) });
    expect(after.rows).toHaveLength(0);
    const products = await exportProductsChunk(db, 0);
    expect(products.rows.map((r) => r.sku)).toEqual(expect.arrayContaining(["TEE-A", "TEE-B"]));
    expect(csvLine(["a,b", 'say "hi"', "=SUM(A1)", null, 12])).toBe('"a,b","say ""hi""",\'=SUM(A1),,12\r\n');
  });
});

describe("manual orders (Admin → New order)", () => {
  const manual = (extra: Record<string, unknown> = {}, payment: Record<string, unknown> = { method: "cod" }) =>
    manualOrderInput.parse({
      idempotencyKey: crypto.randomUUID(),
      source: "facebook",
      customer: { name: "Walk In", phone: `0181${String(1000000 + ++phoneSeq).slice(-7)}` },
      address: { district: "Dhaka", zone: "inside_dhaka", full: "House 9, Road 2, Banani" },
      items: [{ sku: "TEE-A", qty: 2 }],
      payment,
      ...extra,
    });

  it("prices like checkout, saves source + creator, logs and is idempotent", async () => {
    const input = manual();
    const quote = await quoteManualOrder(db, input);
    const web = await createOrder(db, checkout([{ sku: "TEE-A", qty: 2 }]));
    const r = await createManualOrder(db, input, me);
    if (!r.ok || !quote.ok || !web.ok) throw new Error("create");
    expect(r.total).toBe(web.total);
    expect(quote.total).toBe(r.total);
    const row = await orderRow(r.orderNo);
    expect(row).toMatchObject({ source: "facebook", created_by: 1, status: "placed", payment_status: "unpaid" });
    expect((await orderRow(web.orderNo)).source).toBe("website");
    expect((await listOrders(db, { q: r.orderNo })).orders[0]!.source).toBe("facebook");
    const log = (await listActivity(db, { action: "order.create_manual", limit: 1 })).rows[0]!;
    expect(log).toMatchObject({ target: `order:${r.orderNo}`, adminId: 1 });
    const again = await createManualOrder(db, input, me);
    expect(again).toMatchObject({ ok: true, orderNo: r.orderNo, existing: true });
  });

  it("'customer already confirmed' takes stock in the same batch; all or nothing", async () => {
    const before = await stock("TEE-A");
    const soldBefore = await sold();
    const r = await createManualOrder(db, manual({ confirmed: true }), me);
    if (!r.ok) throw new Error(r.error);
    expect(await stock("TEE-A")).toBe(before - 2);
    expect(await sold()).toBe(soldBefore + 2);
    expect((await getOrder(db, r.orderNo))!.statusHistory.map((h) => [h.status, h.by])).toEqual([["placed", 1], ["confirmed", 1]]);
    // Cancelling it puts the stock back like any confirmed order.
    expect((await updateOrderStatus(db, r.orderNo, { status: "cancelled" }, me)).ok).toBe(true);
    expect(await stock("TEE-A")).toBe(before);

    await setStock("TEE-B", 1);
    const short = await createManualOrder(db, manual({ confirmed: true, items: [{ sku: "TEE-B", qty: 2 }] }), me);
    expect(short).toMatchObject({ ok: false, error: "insufficient_stock" });
    expect(await stock("TEE-B")).toBe(1);
    await setStock("TEE-B", 100);
  });

  it("price and delivery overrides, verified bKash payment, COD = total − paid", async () => {
    const r = await createManualOrder(
      db,
      manual({ items: [{ sku: "TEE-A", qty: 1, unitPrice: 350 }], deliveryCharge: 0 }, { method: "bkash", status: "verified", amountPaid: 100, trxId: "ABC12345" }),
      me,
    );
    if (!r.ok) throw new Error(r.error);
    expect(r.total).toBe(350);
    expect(r.codAmount).toBe(250);
    const row = await orderRow(r.orderNo);
    expect(row).toMatchObject({ delivery_charge: 0, payment_status: "verified", payment_amount_paid: 100, payment_trx_id: "ABC12345", payment_verified_by: 1 });
    const log = (await listActivity(db, { action: "order.create_manual", limit: 1 })).rows[0]!.after as Record<string, unknown>;
    expect(log.manualPrices).toEqual([{ sku: "TEE-A", unitPrice: 350 }]);
    expect(log.deliveryCharge).toMatchObject({ manual: 0 });
    // Same TrxID again, and more paid than the total, are refused.
    expect(await createManualOrder(db, manual({}, { method: "bkash", status: "verified", amountPaid: 100, trxId: "ABC12345" }), me)).toMatchObject({ ok: false, error: "duplicate_trx" });
    expect(await createManualOrder(db, manual({}, { method: "nagad", status: "verified", amountPaid: 999_999, trxId: "ZZZ99999" }), me)).toMatchObject({ ok: false, error: "amount_exceeds_total" });
    // bKash not yet received = pending_verification, like checkout.
    const later = await createManualOrder(db, manual({}, { method: "bkash" }), me);
    if (!later.ok) throw new Error(later.error);
    expect((await orderRow(later.orderNo)).payment_status).toBe("pending_verification");
  });

  it("schema: verified needs amount + TrxID and isn't for COD", () => {
    const bad = (payment: Record<string, unknown>) => manualOrderInput.safeParse({ ...manual(), payment }).success;
    expect(bad({ method: "cod", status: "verified", amountPaid: 10, trxId: "ABC12345" })).toBe(false);
    expect(bad({ method: "bkash", status: "verified" })).toBe(false);
    expect(manualOrderInput.safeParse({ ...manual(), source: "website" }).success).toBe(false);
  });

  it("reports and exports include the source", async () => {
    const day = resolveReportRange({ range: "today" });
    const r = await getReport(db, day);
    expect(r.bySource.find((s) => s.source === "facebook")!.orders).toBeGreaterThan(0);
    expect(r.bySource.find((s) => s.source === "website")!.orders).toBeGreaterThan(0);
    const { rows } = await exportOrdersChunk(db, day, null);
    expect(rows.map((x) => x.source)).toEqual(expect.arrayContaining(["website", "facebook"]));
  });
});

describe("bulk status (orders list)", () => {
  it("moves each valid order with one log each, reports the rest", async () => {
    const a = await placeOrder([{ sku: "TEE-A", qty: 1 }]);
    const b = await placeOrder([{ sku: "TEE-A", qty: 2 }]);
    const shipped = await placeOrder([{ sku: "TEE-B", qty: 1 }]);
    await move(shipped, "confirmed", "packed");
    const before = await stock("TEE-A");
    const r = await bulkUpdateOrderStatus(db, [a, b, shipped, "CBF-ZZZZ"], "confirmed", me);
    expect(r).toEqual([
      { orderNo: a, ok: true },
      { orderNo: b, ok: true },
      { orderNo: shipped, ok: false, error: "invalid_transition" },
      { orderNo: "CBF-ZZZZ", ok: false, error: "not_found" },
    ]);
    expect(await stock("TEE-A")).toBe(before - 3);
    for (const no of [a, b]) {
      expect((await listActivity(db, { action: "order.status" })).rows.filter((l) => l.target === `order:${no}`)).toHaveLength(1);
    }
    // Shipped needs a courier first.
    expect(await bulkUpdateOrderStatus(db, [shipped], "shipped", me)).toEqual([{ orderNo: shipped, ok: false, error: "courier_required" }]);
  });

  it("one order short of stock fails alone; the others still go through", async () => {
    await setStock("TEE-B", 3);
    const ok1 = await placeOrder([{ sku: "TEE-B", qty: 1 }]);
    const short = await placeOrder([{ sku: "TEE-B", qty: 2 }]);
    const ok2 = await placeOrder([{ sku: "TEE-A", qty: 1 }]);
    await setStock("TEE-B", 2); // after placing: now only one of the TEE-B orders fits
    const r = await bulkUpdateOrderStatus(db, [ok1, short, ok2], "confirmed", me);
    expect(r.map((x) => [x.ok, x.error])).toEqual([[true, undefined], [false, "insufficient_stock"], [true, undefined]]);
    expect(await stock("TEE-B")).toBe(1);
    expect((await orderRow(short)).status).toBe("placed");
    await setStock("TEE-B", 100);
  });

  it("loads orders for printing in the order asked, with their lines", async () => {
    const a = await placeOrder([{ sku: "TEE-A", qty: 1 }, { sku: "TEE-B", qty: 2 }]);
    const b = await placeOrder([{ sku: "TEE-B", qty: 1 }]);
    const list = await getOrdersByNo(db, [b, "CBF-ZZZZ", a.toLowerCase()]);
    expect(list.map((o) => o.orderNo)).toEqual([b, a]);
    expect(list[1]!.items.map((i) => [i.sku, i.qty])).toEqual([["TEE-A", 1], ["TEE-B", 2]]);
    expect(list[1]!.payment.codAmount).toBe(list[1]!.total);
  });

  it("exports exactly the selected orders", async () => {
    const a = await placeOrder([{ sku: "TEE-A", qty: 1 }]);
    const b = await placeOrder([{ sku: "TEE-A", qty: 1 }]);
    const rows = await exportOrdersByNo(db, [a, b, "nonsense"]);
    expect(rows.map((r) => r.order_no).sort()).toEqual([a, b].sort());
    expect(String(rows[0]!.items)).toMatch(/TEE-A ×1/);
  });
});

describe("delete product (sysadmin)", () => {
  it("deletes a product nobody ordered with its variants and search terms, logs a snapshot; refuses one with orders", async () => {
    const cat = await db.prepare("SELECT id FROM categories WHERE slug = 'clothing'").first<{ id: number }>();
    const spare = await createProduct(
      db,
      productInput.parse({ slug: "spare", name: "Spare Shirt", audience: "men", categoryId: cat!.id, price: 900, variants: [{ sku: "SPARE-M", size: "M", stock: 4 }] }),
      me,
    );
    if (!spare.ok) throw new Error("spare");
    expect(await productHasOrders(db, spare.id)).toBe(false);
    expect(await deleteProduct(db, spare.id, { confirmName: "spare shirt" }, me)).toEqual({ ok: false, error: "name_mismatch" });
    expect(await deleteProduct(db, spare.id, { confirmName: " Spare Shirt " }, me)).toEqual({ ok: true, slug: "spare" });
    expect(await db.prepare("SELECT 1 FROM products WHERE id = ?").bind(spare.id).first()).toBeNull();
    expect(await db.prepare("SELECT 1 FROM product_variants WHERE sku = 'SPARE-M'").first()).toBeNull();
    expect(await db.prepare("SELECT 1 FROM product_search_terms WHERE product_id = ?").bind(spare.id).first()).toBeNull();
    const log = await db.prepare("SELECT target, before FROM activity_logs WHERE action = 'product.delete'").first<{ target: string; before: string }>();
    expect(log!.target).toBe(`product:${spare.id}`);
    expect(JSON.parse(log!.before)).toMatchObject({ name: "Spare Shirt", slug: "spare", variants: [{ sku: "SPARE-M", stock: 4 }] });
    expect(await deleteProduct(db, spare.id, { confirmName: "Spare Shirt" }, me)).toEqual({ ok: false, error: "not_found" });

    // "Tee" is in earlier orders: order history keeps it.
    await placeOrder([{ sku: "TEE-A", qty: 1 }]);
    const tee = await db.prepare("SELECT id FROM products WHERE slug = 'tee'").first<{ id: number }>();
    expect(await productHasOrders(db, tee!.id)).toBe(true);
    expect(await deleteProduct(db, tee!.id, { confirmName: "Tee" }, me)).toEqual({ ok: false, error: "has_orders" });
    expect(await db.prepare("SELECT 1 FROM products WHERE id = ?").bind(tee!.id).first()).not.toBeNull();
  });

  it("the orders check uses indexes", async () => {
    const plan = (await db
      .prepare("EXPLAIN QUERY PLAN SELECT 1 FROM order_items WHERE variant_id IN (SELECT id FROM product_variants WHERE product_id = ?) LIMIT 1")
      .bind(1)
      .all<{ detail: string }>()).results.map((r) => r.detail).join("\n");
    expect(plan).toMatch(/order_items_variant/);
    expect(plan).toMatch(/product_variants_product/);
    expect(plan).not.toMatch(/^SCAN/m);
  });
});
