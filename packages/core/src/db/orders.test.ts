// Order db tests against a real local D1 (workerd through wrangler).
// Each run applies the migrations to a fresh temp database; dev data is never touched.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkoutInput, couponInput, productInput } from "../schema/index.ts";
import { upsertCategory } from "./categories.ts";
import type { Database } from "./client.ts";
import { validateCart } from "./cart.ts";
import { createCoupon, deactivateCoupon, getCouponByCode, validateCoupon } from "./coupons.ts";
import { createOrder, getPlacedOrder, listOrders, updateOrderStatus } from "./orders.ts";
import { createProduct } from "./products.ts";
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
    last = await updateOrderStatus(db, orderNo, { status }, me);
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
});
