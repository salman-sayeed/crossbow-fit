// Cost, profit (and later expenses / stock movements) against a real local D1.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { orderProfit, marginPct } from "../finance.ts";
import { checkoutInput, productInput, withoutCost } from "../schema/index.ts";
import { upsertCategory } from "./categories.ts";
import { getAdminProduct, listAdminProducts, restockProduct, updateStock } from "./catalog.ts";
import { countLowStock, listStockMovements } from "./stock.ts";
import type { Database } from "./client.ts";
import { getOrderFinance, getProfitReport, setOrderFees } from "./finance.ts";
import { dhakaToday, resolveReportRange } from "./reports.ts";
import { getSizeReport } from "./sizeReport.ts";
import { compareSizes } from "../sizes.ts";
import { createExpense, deleteExpense, listExpenses, monthBounds, monthsBack, updateExpense } from "./expenses.ts";
import { expenseInput, expenseQuery } from "../schema/index.ts";
import { createOrder, updateOrderStatus } from "./orders.ts";
import { createProduct, updateProduct } from "./products.ts";
import { updateSettings } from "./settings.ts";
import { type TestDb, createTestDb, insertTestAdmin } from "./test-db.ts";

let t: TestDb;
let db: Database;
const me = { id: 1 };
let categoryId = 0;
let productId = 0;

const base = (extra: Record<string, unknown> = {}) =>
  productInput.parse({
    slug: "cost-tee", name: "Cost Tee", audience: "unisex", categoryId, price: 1000, status: "active",
    variants: [{ sku: "CT-M", size: "M", stock: 50 }, { sku: "CT-L", size: "L", stock: 50 }],
    ...extra,
  });

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  await insertTestAdmin(db);
  await updateSettings(db, { storeOpen: true }, me);
  const cat = await upsertCategory(db, { name: "Tops", slug: "tops", sortOrder: 0, active: true }, me);
  if (!cat.ok) throw new Error("category");
  categoryId = cat.category.id;
  const p = await createProduct(db, base(), me);
  if (!p.ok) throw new Error("product");
  productId = p.id;
}, 60_000);

afterAll(async () => {
  await t?.dispose();
});

let phoneSeq = 0;
async function order(items: { sku: string; qty: number }[]): Promise<string> {
  const r = await createOrder(
    db,
    checkoutInput.parse({
      idempotencyKey: crypto.randomUUID(),
      customer: { name: "Cost Test", phone: `0181${String(1000000 + ++phoneSeq).slice(-7)}` },
      address: { district: "Dhaka", zone: "inside_dhaka", full: "House 1, Road 1, Mirpur" },
      items,
      payment: { method: "cod" },
    }),
  );
  if (!r.ok) throw new Error(r.error);
  return r.orderNo;
}
const move = async (no: string, ...ss: ("confirmed" | "packed" | "shipped" | "delivered" | "returned" | "cancelled")[]) => {
  for (const status of ss) {
    const r = await updateOrderStatus(db, no, { status, ...(status === "shipped" ? { courier: { name: "Pathao", trackingId: "P" } } : {}) }, me);
    if (!r.ok) throw new Error(r.error);
  }
};
const lines = async (no: string) =>
  (await db
    .prepare("SELECT sku, unit_cost, cost_estimated FROM order_items WHERE order_id = (SELECT id FROM orders WHERE order_no = ?) ORDER BY sku")
    .bind(no)
    .all<{ sku: string; unit_cost: number | null; cost_estimated: number }>()).results;

describe("orderProfit", () => {
  const o = { subtotal: 2000, discount: 100, deliveryCharge: 60, itemsCost: 900, courierFee: 60, codFee: 20, restocked: false };
  it("delivered = revenue − discount − cost − fees + delivery", () => {
    expect(orderProfit({ ...o, status: "delivered" })).toMatchObject({ kind: "sale", profit: 2000 - 100 - 900 - 80 + 60 });
    expect(orderProfit({ ...o, status: "shipped" }).kind).toBe("open");
    expect(orderProfit({ ...o, status: "placed" })).toMatchObject({ kind: "none", profit: 0 });
  });
  it("returned: no revenue, fees lost, cost only when not restocked", () => {
    expect(orderProfit({ ...o, status: "returned", restocked: true })).toMatchObject({ kind: "loss", itemsRevenue: 0, itemsCost: 0, profit: -80 });
    expect(orderProfit({ ...o, status: "returned", restocked: false })).toMatchObject({ itemsCost: 900, profit: -980 });
    expect(orderProfit({ ...o, status: "cancelled", restocked: true, courierFee: null, codFee: null })).toMatchObject({ kind: "none", profit: 0 });
  });
  it("margin %", () => {
    expect(marginPct(1000, 600)).toBe(40);
    expect(marginPct(1000, null)).toBeNull();
  });
});

describe("cost price + order profit", () => {
  it("backfills orders confirmed before a cost existed, marked estimated", async () => {
    const no = await order([{ sku: "CT-M", qty: 1 }]);
    await move(no, "confirmed");
    expect((await lines(no))[0]!.unit_cost).toBeNull();
    expect((await getOrderFinance(db, no))!.costMissing).toBe(true);

    expect((await updateProduct(db, productId, base({ costPrice: 400, variants: [{ sku: "CT-M", size: "M", stock: 0 }, { sku: "CT-L", size: "L", stock: 0, costPrice: 450 }] }), me)).ok).toBe(true);
    expect(await lines(no)).toEqual([{ sku: "CT-M", unit_cost: 400, cost_estimated: 1 }]);
    expect((await getOrderFinance(db, no))!.costEstimated).toBe(true);
  });

  it("snapshots the cost at confirm; a later cost change doesn't rewrite it", async () => {
    const no = await order([{ sku: "CT-M", qty: 2 }, { sku: "CT-L", qty: 1 }]);
    await move(no, "confirmed");
    expect(await lines(no)).toEqual([
      { sku: "CT-L", unit_cost: 450, cost_estimated: 0 },
      { sku: "CT-M", unit_cost: 400, cost_estimated: 0 },
    ]);
    await updateProduct(db, productId, base({ costPrice: 999, variants: [{ sku: "CT-M", size: "M", stock: 0 }, { sku: "CT-L", size: "L", stock: 0 }] }), me);
    expect((await lines(no)).map((l) => l.unit_cost)).toEqual([450, 400]);

    expect((await setOrderFees(db, no, { courierFee: 60, codFee: 25 }, me)).ok).toBe(true);
    await move(no, "packed", "shipped", "delivered");
    const f = (await getOrderFinance(db, no))!;
    expect(f.breakdown).toMatchObject({ kind: "sale", itemsRevenue: 3000, itemsCost: 1250, courierFees: 85 });
    expect(f.breakdown.profit).toBe(3000 - 1250 - 85 + f.breakdown.deliveryCharge);
    const log = await db.prepare("SELECT after FROM activity_logs WHERE action = 'order.fees' AND target = ?").bind(`order:${no}`).first<{ after: string }>();
    expect(JSON.parse(log!.after)).toEqual({ courierFee: 60, codFee: 25 });
  });

  it("returned before delivery: items back in stock, only fees lost", async () => {
    const no = await order([{ sku: "CT-M", qty: 1 }]);
    await move(no, "confirmed", "packed", "shipped");
    await setOrderFees(db, no, { courierFee: 60, codFee: null }, me);
    await move(no, "returned");
    expect((await getOrderFinance(db, no))!.breakdown).toMatchObject({ kind: "loss", itemsCost: 0, profit: -60 });
  });

  it("a save without finance.view keeps the cost prices", async () => {
    await updateProduct(db, productId, withoutCost(base({ costPrice: 1, variants: [{ sku: "CT-M", size: "M", stock: 0, costPrice: 1 }, { sku: "CT-L", size: "L", stock: 0, costPrice: 1 }] })), me);
    const p = (await getAdminProduct(db, productId))!;
    expect(p.costPrice).toBe(999);
    expect(p.variants.find((v) => v.sku === "CT-L")!.costPrice).toBe(450);
  });
});

describe("expenses", () => {
  it("month helpers", () => {
    expect(monthBounds("2026-12")).toEqual(["2026-12-01", "2027-01-01"]);
    expect(monthsBack("2026-02", 3)).toEqual(["2025-12", "2026-01", "2026-02"]);
    expect(expenseQuery.parse({ month: "2026-13" }).month).toBeUndefined();
    expect(expenseInput.safeParse({ date: "2026-02-30", category: "ads", amount: 5 }).success).toBe(false);
  });

  it("add, edit, delete, filter by month/category, monthly totals; every write logged", async () => {
    const add = (date: string, category: "ads" | "salary", amount: number) => createExpense(db, expenseInput.parse({ date, category, amount, note: "n" }), me);
    const a = await add("2026-11-03", "ads", 1500);
    await add("2026-11-20", "salary", 10000);
    await add("2026-10-31", "ads", 700);
    await add("2026-12-01", "ads", 999);

    const nov = await listExpenses(db, { month: "2026-11" });
    expect(nov.expenses.map((e) => e.amount)).toEqual([10000, 1500]);
    expect(nov.total).toBe(11500);
    expect(nov.byCategory).toEqual([{ category: "salary", total: 10000 }, { category: "ads", total: 1500 }]);
    expect(nov.monthly.slice(-2)).toEqual([{ month: "2026-10", total: 700 }, { month: "2026-11", total: 11500 }]);
    expect((await listExpenses(db, { month: "2026-11", category: "ads" })).expenses.map((e) => e.amount)).toEqual([1500]);

    expect((await updateExpense(db, a.id, expenseInput.parse({ date: "2026-11-04", category: "ads", amount: 2000 }), me)).ok).toBe(true);
    expect((await listExpenses(db, { month: "2026-11" })).total).toBe(12000);
    expect((await deleteExpense(db, a.id, me)).ok).toBe(true);
    expect((await deleteExpense(db, a.id, me)).ok).toBe(false);
    expect((await listExpenses(db, { month: "2026-11" })).total).toBe(10000);
    const logs = await db.prepare("SELECT action FROM activity_logs WHERE action LIKE 'expense.%' ORDER BY id").all<{ action: string }>();
    expect(logs.results.map((r) => r.action)).toEqual(["expense.create", "expense.create", "expense.create", "expense.create", "expense.update", "expense.delete"]);
  });
});

describe("reports: profit + sizes", () => {
  // Orders from the tests above (all created today): #1 confirmed (open, left out), #2 delivered
  // (M×2 @400 + L×1 @450, fees 85), #3 returned before delivery (M×1, fee 60).
  it("profit report: revenue, cost, fees, losses, expenses, net", async () => {
    await createExpense(db, expenseInput.parse({ date: dhakaToday(), category: "packaging", amount: 300 }), me);
    const range = resolveReportRange({ range: "today" });
    const p = await getProfitReport(db, range);
    const delivered = (await db.prepare("SELECT total FROM orders WHERE status = 'delivered'").first<{ total: number }>())!.total;
    expect(p).toMatchObject({ revenue: delivered, itemsCost: 1250, courierFees: 145, delivered: 1, lossOrders: 1, lossTotal: 60, expenses: 300, period: "day" });
    expect(p.grossProfit).toBe(delivered - 1250 - 145);
    expect(p.netProfit).toBe(p.grossProfit - 300);
    expect(p.perPeriod).toEqual([{ key: range.fromDay, revenue: delivered, profit: p.grossProfit }]);
    expect(p.bySource).toEqual([{ source: "website", delivered: 1, revenue: delivered, profit: p.grossProfit }]);
    expect(p.topProducts[0]).toMatchObject({ name: "Cost Tee", units: 3, sales: 3000, cost: 1250, profit: 1750, missingCost: false });
  });

  it("size report: units, return rate, stock vs last 30 days", async () => {
    const range = resolveReportRange({ range: "today" });
    const d = await getSizeReport(db, range, { basis: "delivered" });
    expect(d.overall).toEqual([
      { size: "M", units: 2, returned: 1, returnRate: 1 / 3 },
      { size: "L", units: 1, returned: 0, returnRate: 0 },
    ]);
    expect(d.byCategory).toEqual([{ categoryId, name: "Tops", total: 3, units: { M: 2, L: 1 } }]);
    expect(d.byProduct[0]).toMatchObject({ productId, total: 3, units: { M: 2, L: 1 } });
    expect(d.stockVsSold).toEqual([
      { size: "M", stock: 47, sold30: 3, daysOfStock: 470 },
      { size: "L", stock: 49, sold30: 1, daysOfStock: 1470 },
    ]);
    const c = await getSizeReport(db, range, { basis: "confirmed", categoryId });
    expect(c.overall.find((x) => x.size === "M")!.units).toBe(3);
    expect(c.byCategory).toEqual([]);
  });

  it("sorts sizes like clothes", () => {
    expect(["XL", "", "M", "42", "S", "2XL", "38", "Free"].sort(compareSizes)).toEqual(["S", "M", "XL", "2XL", "38", "42", "Free", ""]);
  });
});

describe("stock movements", () => {
  const variant = async (sku: string) => (await db.prepare("SELECT id, stock FROM product_variants WHERE sku = ?").bind(sku).first<{ id: number; stock: number }>())!;

  it("every order stock change is a movement, with the order no and the stock after", async () => {
    const { movements } = await listStockMovements(db, productId, { sku: "CT-M" });
    // Oldest first: starting stock, then the orders above.
    const seq = [...movements].reverse().map((m) => [m.reason, m.change, m.stockAfter]);
    expect(seq).toEqual([
      ["restock", 50, 50],
      ["order_confirmed", -1, 49],
      ["order_confirmed", -2, 47],
      ["order_confirmed", -1, 46],
      ["returned", 1, 47],
    ]);
    expect(movements.find((m) => m.reason === "returned")!.ref).toMatch(/^CBF-/);
    expect((await variant("CT-M")).stock).toBe(47);
  });

  it("manual edit is all-or-nothing and checks the value seen", async () => {
    const m = await variant("CT-M"), l = await variant("CT-L");
    expect(await updateStock(db, productId, { lines: [{ variantId: m.id, from: m.stock, to: 40 }, { variantId: l.id, from: l.stock + 5, to: 1 }] }, me)).toEqual({ ok: false, error: "conflict" });
    expect((await variant("CT-M")).stock).toBe(47);
    expect(await updateStock(db, productId, { lines: [{ variantId: m.id, from: 47, to: 40 }, { variantId: l.id, from: l.stock, to: 2 }], reason: "correction", note: "count" }, me)).toEqual({ ok: true });
    expect([(await variant("CT-M")).stock, (await variant("CT-L")).stock]).toEqual([40, 2]);
    const { movements } = await listStockMovements(db, productId, { reason: "correction" });
    expect(movements.map((x) => [x.sku, x.change, x.stockAfter, x.note])).toEqual([["CT-L", 2 - l.stock, 2, "count"], ["CT-M", -7, 40, "count"]]);
  });

  it("restock adds pieces with a note", async () => {
    const l = await variant("CT-L");
    expect((await restockProduct(db, productId, { lines: [{ variantId: l.id, qty: 10 }], note: "factory" }, me)).ok).toBe(true);
    expect((await variant("CT-L")).stock).toBe(12);
    const [top] = (await listStockMovements(db, productId)).movements;
    expect(top).toMatchObject({ reason: "restock", change: 10, stockAfter: 12, note: "factory", sku: "CT-L" });
  });

  it("low stock: counts sizes at or below the level, products filter", async () => {
    const l = await variant("CT-L");
    await updateStock(db, productId, { lines: [{ variantId: l.id, from: 12, to: 2 }] }, me);
    expect(await countLowStock(db, 3)).toMatchObject({ low: 1, soldOut: 0 });
    expect((await listAdminProducts(db, { stock: "low" }, 25, { lowStock: 3 })).products.map((p) => p.id)).toEqual([productId]);
    expect((await listAdminProducts(db, { stock: "low" }, 25, { lowStock: 1 })).products).toEqual([]);
  });

  it("a removed size kept for its orders goes to 0 as a correction; new sizes start as restock", async () => {
    await updateProduct(db, productId, base({ variants: [{ sku: "CT-M", size: "M", stock: 0 }, { sku: "CT-XL", size: "XL", stock: 7 }] }), me);
    expect((await variant("CT-L")).stock).toBe(0);
    const { movements } = await listStockMovements(db, productId);
    expect(movements.slice(0, 2).map((x) => [x.sku, x.reason, x.change, x.stockAfter]).sort()).toEqual([
      ["CT-L", "correction", -2, 0],
      ["CT-XL", "restock", 7, 7],
    ]);
  });
});
