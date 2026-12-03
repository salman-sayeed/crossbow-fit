// Order db tests against a real local D1 (workerd through wrangler).
// Each run applies the migrations to a fresh temp database; dev data is never touched.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkoutInput, productInput } from "../schema/index.ts";
import { upsertCategory } from "./categories.ts";
import type { Database } from "./client.ts";
import { createOrder, listOrders, updateOrderStatus } from "./orders.ts";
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
  await updateSettings(db, { storeOpen: true, deliveryCharge: { insideDhaka: 70, outsideDhaka: 130 } }, me);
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
async function placeOrder(items: { sku: string; qty: number }[], phone?: string, altPhone?: string): Promise<string> {
  const result = await createOrder(
    db,
    checkoutInput.parse({
      customer: { name: "Test", phone: phone ?? `0171${String(1000000 + ++phoneSeq).slice(-7)}`, altPhone },
      address: { zone: "inside_dhaka", district: "Dhaka", area: "Mirpur", full: "House 1, Road 1" },
      items,
      payment: { method: "cod" },
    }),
  );
  if (!result.ok) throw new Error(`createOrder: ${result.error}`);
  return result.orderNo;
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
