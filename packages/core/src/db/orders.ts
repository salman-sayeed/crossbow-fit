import {
  CANCEL_REQUESTABLE_STATUSES,
  COURIER_VISIBLE_STATUSES,
  type CancelReason,
  type CancelRequestState,
  type DeliveryZone,
  ORDER_STATUS_TRANSITIONS,
  stockChangeFor,
  type OrderSource,
  type OrderStatus,
  type PaymentMethod,
  type PaymentStatus,
  type RiskLevel,
} from "../constants.ts";
import type { CheckoutInput, EditOrderItemsInput, ManualOrderInput, SetCourierInput, UpdateOrderStatusInput, VerifyPaymentInput } from "../schema/order.ts";
import { deliveryZoneFor } from "../data/districts.ts";
import { checkoutPaymentMethods } from "../schema/settings.ts";
import { calcCodAmount, calcCouponDiscount, calcDeliveryCharge, calcSubtotal, calcTotal } from "../utils/money.ts";
import { generateOrderNo, normalizeOrderNo } from "../utils/orderNo.ts";
import { maskPhone, normalizeBdPhone } from "../utils/phone.ts";
import { type ActivityEntry, logStatement } from "./activityLogs.ts";
import { loadCartVariants, mergeCartItems } from "./cart.ts";
import { type Actor, type Database, isConstraintError, nowIso, parseJson, placeholders } from "./client.ts";
import { type CouponCheck, validateCoupon } from "./coupons.ts";
import { isPhoneBlocked } from "./customers.ts";
import { type StockGuard, type StockMeta, stockChangeStatements } from "./stock.ts";
import { getSettings } from "./settings.ts";
import type { Settings } from "../schema/settings.ts";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface OrderItem {
  productId: number;
  variantId: number;
  sku: string;
  name: string;
  size: string;
  color: string;
  image: string | null;
  unitPrice: number;
  qty: number;
}

/** Stored in orders.cancel_request (JSON). */
export interface CancelRequest {
  requestedAt: string;
  reason?: CancelReason;
  note?: string;
  state: CancelRequestState;
  resolvedBy?: number;
  resolvedAt?: string;
}

/**
 * What a customer sees on the tracking page. Built field by field from an
 * explicit column list, so a new column never leaks by accident. NEVER add:
 * call notes, flags, admin ids, full address/phone, email, trxId/sender
 * number/verification fields. orders.test.ts checks the exact keys.
 */
export interface TrackedOrder {
  orderNo: string;
  createdAt: string;
  status: OrderStatus;
  /** Status + date only (no "by"). */
  statusHistory: { status: OrderStatus; at: string }[];
  /** Only once shipped (shipped, delivered, returned). */
  courier: { name: string; trackingId: string } | null;
  items: TrackedItem[];
  subtotal: number;
  discount: number;
  deliveryCharge: number;
  total: number;
  currency: string;
  payment: { method: PaymentMethod; status: PaymentStatus; codAmount: number };
  customer: { firstName: string; phoneMasked: string };
  delivery: { district: string; address: string };
  cancelRequest: { state: CancelRequestState } | null;
}

export interface TrackedItem {
  name: string;
  size: string;
  qty: number;
  unitPrice: number;
  image: string | null;
  /** Product page link; null if the product is gone or no longer on sale. */
  slug: string | null;
}

/** Full order for the admin app. */
export interface AdminOrder {
  id: number;
  orderNo: string;
  status: OrderStatus;
  customer: { name: string; phone: string; altPhone: string | null; email: string | null };
  address: { zone: DeliveryZone; district: string; area: string | null; full: string; postalCode: string | null; note: string | null };
  items: OrderItem[];
  subtotal: number;
  deliveryCharge: number;
  discount: number;
  couponCode: string | null;
  total: number;
  currency: string;
  payment: {
    method: PaymentMethod;
    status: PaymentStatus;
    senderNumber: string | null;
    trxId: string | null;
    amountPaid: number;
    verifiedBy: number | null;
    verifiedAt: string | null;
    codAmount: number;
    codCollected: boolean;
    codCollectedAt: string | null;
    codCollectedBy: number | null;
    courierCharge: number | null;
  };
  courier: { name: string; trackingId: string } | null;
  flags: string[];
  statusHistory: { status: OrderStatus; at: string; by: number | null }[];
  callNotes: { text: string; at: string; by: number }[];
  /** Customer's cancellation request from /track, or null. */
  cancelRequest: CancelRequest | null;
  /** website = store checkout; else typed in by staff (createdBy). */
  source: OrderSource;
  createdBy: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface OrderSummary {
  orderNo: string;
  status: OrderStatus;
  customerName: string;
  customerPhone: string;
  zone: DeliveryZone;
  total: number;
  currency: string;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  codAmount: number;
  /** A customer cancellation request is waiting (badge in the list). */
  /** Newest phone check level for the customer phone (phone_checks), null = not checked. */
  phoneRisk: RiskLevel | null;
  cancelRequested: boolean;
  /** Total quantity across the lines. */
  itemCount: number;
  source: OrderSource;
  /** A courier name is set (needed before `shipped`). */
  hasCourier: boolean;
  /** Booked through a courier API (consignment id). */
  courierBooked: boolean;
  createdAt: string;
}

interface OrderRow {
  id: number;
  order_no: string;
  customer_name: string;
  customer_phone: string;
  customer_alt_phone: string | null;
  customer_email: string | null;
  address_zone: DeliveryZone;
  address_district: string;
  address_area: string | null;
  address_full: string;
  address_postal_code: string | null;
  address_note: string | null;
  subtotal: number;
  delivery_charge: number;
  discount: number;
  coupon_code: string | null;
  total: number;
  currency: string;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
  payment_sender_number: string | null;
  payment_trx_id: string | null;
  payment_amount_paid: number;
  payment_verified_by: number | null;
  payment_verified_at: string | null;
  payment_cod_amount: number;
  payment_cod_collected: number;
  payment_cod_collected_at: string | null;
  payment_cod_collected_by: number | null;
  payment_courier_charge: number | null;
  status: OrderStatus;
  courier_name: string | null;
  courier_tracking_id: string | null;
  flags: string;
  cancel_request: string | null;
  source: OrderSource;
  created_by: number | null;
  created_at: string;
  updated_at: string;
}

interface ItemRow {
  product_id: number;
  variant_id: number;
  sku: string;
  name: string;
  size: string;
  color: string;
  image: string | null;
  unit_price: number;
  qty: number;
}

const toItem = (r: ItemRow): OrderItem => ({
  productId: r.product_id,
  variantId: r.variant_id,
  sku: r.sku,
  name: r.name,
  size: r.size,
  color: r.color,
  image: r.image,
  unitPrice: r.unit_price,
  qty: r.qty,
});

const firstNameOf = (name: string) => name.trim().split(/\s+/)[0] ?? "";

const courierOf = (r: OrderRow) => (r.courier_name ? { name: r.courier_name, trackingId: r.courier_tracking_id ?? "" } : null);

async function itemsOf(db: Database, orderId: number): Promise<OrderItem[]> {
  const { results } = await db
    .prepare(
      "SELECT product_id, variant_id, sku, name, size, color, image, unit_price, qty FROM order_items WHERE order_id = ? ORDER BY id",
    )
    .bind(orderId)
    .all<ItemRow>();
  return results.map(toItem);
}

async function historyOf(db: Database, orderId: number) {
  const { results } = await db
    .prepare("SELECT status, at, by FROM order_status_history WHERE order_id = ? ORDER BY id")
    .bind(orderId)
    .all<{ status: OrderStatus; at: string; by: number | null }>();
  return results;
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export type CreateOrderError =
  | "store_closed"
  | "blocked" // route should show a generic "please call us" message
  | "unavailable" // product/variant missing, not active, or sold out
  | "insufficient_stock"
  | "payment_method_unavailable"
  | "coupon_invalid"
  | "zone_required";

/** A line that stops the order, for "X (Size M) is sold out" messages. */
export interface OrderProblemLine {
  sku: string;
  name: string | null;
  size: string | null;
  /** What is left (0 = sold out / gone). */
  available: number;
}

export type CreateOrderResult =
  | {
      ok: true;
      orderNo: string;
      total: number;
      codAmount: number;
      currency: string;
      /** true when this idempotency key already had an order and that order is returned. */
      existing: boolean;
    }
  | { ok: false; error: CreateOrderError; lines?: OrderProblemLine[]; coupon?: CouponCheck };

/**
 * The order already placed with this idempotency key (same phone), or null.
 * The route calls this before spending the Turnstile token, so a retried
 * submit gets its order back instead of an error.
 */
export async function findOrderByIdempotencyKey(
  db: Database,
  key: string,
  phone: string,
): Promise<Extract<CreateOrderResult, { ok: true }> | null> {
  const row = await db
    .prepare("SELECT order_no, total, payment_cod_amount, currency, customer_phone FROM orders WHERE idempotency_key = ?")
    .bind(key)
    .first<{ order_no: string; total: number; payment_cod_amount: number; currency: string; customer_phone: string }>();
  if (!row || row.customer_phone !== phone) return null;
  return { ok: true, orderNo: row.order_no, total: row.total, codAmount: row.payment_cod_amount, currency: row.currency, existing: true };
}

/** Prices, delivery and totals of an order, all from the database (checkout and manual orders). */
export interface PricedOrder {
  items: OrderItem[];
  subtotal: number;
  deliveryCharge: number;
  discount: number;
  couponCode: string | null;
  total: number;
  currency: string;
  /** SKUs whose unit price was typed by staff instead of the product price. */
  manualPrices: string[];
}

export type PriceOrderResult =
  | ({ ok: true } & PricedOrder)
  | { ok: false; error: "unavailable" | "insufficient_stock" | "coupon_invalid"; lines?: OrderProblemLine[]; coupon?: CouponCheck };

/**
 * The one pricing function: checkout, Admin → New order and its live quote all
 * call it. Lines (same SKU twice = one line), stock check, product prices,
 * delivery charge from settings.deliveryZones, coupon on the subtotal only.
 * `unitPrice` / `deliveryCharge` overrides are staff-only (the admin route
 * checks orders.edit); checkout never passes them.
 */
export async function priceOrder(
  db: Database,
  settings: Pick<Settings, "currency" | "deliveryZones">,
  req: { items: readonly { sku: string; qty: number; unitPrice?: number }[]; zone: DeliveryZone; couponCode?: string; deliveryCharge?: number },
): Promise<PriceOrderResult> {
  const wanted = mergeCartItems(req.items);
  const variants = await loadCartVariants(db, wanted.map((i) => i.sku));

  const problems: OrderProblemLine[] = [];
  for (const item of wanted) {
    const v = variants.get(item.sku);
    if (!v || v.currency !== settings.currency || v.stock < item.qty) {
      problems.push({
        sku: item.sku,
        name: v?.name ?? null,
        size: v?.size ?? null,
        available: v && v.currency === settings.currency ? Math.max(v.stock, 0) : 0,
      });
    }
  }
  if (problems.length) {
    const soldOut = problems.some((p) => p.available === 0);
    return { ok: false, error: soldOut ? "unavailable" : "insufficient_stock", lines: problems };
  }

  const manualPrices: string[] = [];
  const items: OrderItem[] = wanted.map(({ sku, qty, unitPrice }) => {
    const v = variants.get(sku)!;
    if (unitPrice !== undefined && unitPrice !== v.price) manualPrices.push(sku);
    return {
      productId: v.productId,
      variantId: v.variantId,
      sku,
      name: v.name,
      size: v.size,
      color: v.color,
      image: v.image,
      unitPrice: unitPrice ?? v.price,
      qty,
    };
  });

  const subtotal = calcSubtotal(items);
  const deliveryCharge = req.deliveryCharge ?? calcDeliveryCharge(req.zone, settings.deliveryZones);

  let discount = 0;
  let couponCode: string | null = null;
  if (req.couponCode) {
    const coupon = await validateCoupon(db, req.couponCode, subtotal);
    if (!coupon.ok) return { ok: false, error: "coupon_invalid", coupon };
    discount = coupon.discount;
    couponCode = coupon.code;
  }
  const total = calcTotal({ subtotal, deliveryCharge, discount });
  return { ok: true, items, subtotal, deliveryCharge, discount, couponCode, total, currency: settings.currency, manualPrices };
}

/**
 * Stock + sold_count statements for a status change (see stockChangeFor), one
 * UPDATE per line and one per product. `guard` (SQL + its params) is appended
 * to every WHERE, so the change only happens while the order is still in the
 * expected state. CHECK (stock >= 0) fails the whole batch if a line would go negative.
 */
function stockStatements(
  db: Database,
  items: readonly Pick<OrderItem, "variantId" | "productId" | "qty">[],
  change: "reduce" | "restore",
  meta: StockMeta,
  guard: StockGuard = { sql: "1", params: [] },
): D1PreparedStatement[] {
  // Stock + its stock_movements rows (db/stock.ts, the one place stock changes).
  const statements = stockChangeStatements(
    db,
    items.map((i) => ({ variantId: i.variantId, delta: change === "reduce" ? -i.qty : i.qty })),
    meta,
    guard,
  );
  // sold_count ("Popular" sort) moves with the stock: one UPDATE per product, not per line.
  const soldByProduct = new Map<number, number>();
  for (const item of items) soldByProduct.set(item.productId, (soldByProduct.get(item.productId) ?? 0) + item.qty);
  for (const [productId, qty] of soldByProduct) {
    statements.push(
      db
        .prepare(
          change === "reduce"
            ? `UPDATE products SET sold_count = sold_count + ? WHERE id = ? AND ${guard.sql}`
            : `UPDATE products SET sold_count = MAX(sold_count - ?, 0) WHERE id = ? AND ${guard.sql}`,
        )
        .bind(qty, productId, ...guard.params),
    );
  }
  return statements;
}

/**
 * Snapshot each line's cost (variant override, else product cost) when the order takes
 * stock, so later cost changes never rewrite this order's profit. `orderIdSql` = an id
 * or a subquery, with its params; `guard` as in stockStatements.
 */
function costSnapshotStatement(
  db: Database,
  orderIdSql: string,
  orderIdParams: readonly (string | number)[],
  guard: { sql: string; params: readonly (string | number)[] } = { sql: "1", params: [] },
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE order_items SET cost_estimated = 0,
         unit_cost = (SELECT COALESCE(v.cost_price, p.cost_price) FROM product_variants v JOIN products p ON p.id = v.product_id
                      WHERE v.id = order_items.variant_id)
       WHERE order_id = ${orderIdSql} AND ${guard.sql}`,
    )
    .bind(...orderIdParams, ...guard.params);
}

interface NewOrder {
  idempotencyKey: string;
  customer: { name: string; phone: string; email?: string };
  address: { zone: DeliveryZone; district: string; full: string; postalCode?: string; note?: string };
  priced: PricedOrder;
  payment: { method: PaymentMethod; status: PaymentStatus; amountPaid: number; trxId?: string; senderNumber?: string };
  status: "placed" | "confirmed";
  source: OrderSource;
  /** Staff member who typed it in (manual orders), else null. */
  actor: Actor | null;
  /** Activity log entry written in the same batch (manual orders). */
  log?: (orderNo: string) => ActivityEntry;
}

type InsertOrderResult = Extract<CreateOrderResult, { ok: true }> | { ok: false; error: "coupon_invalid" | "insufficient_stock" | "duplicate_trx"; coupon?: CouponCheck };

/**
 * One batch: coupon used_count +1, the order, its lines, its history, and for
 * `confirmed` the stock reduction (same statements as a normal confirm), plus
 * the activity log. Random order numbers: a clash is retried.
 */
async function insertOrder(db: Database, o: NewOrder): Promise<InsertOrderResult> {
  const { priced, payment } = o;
  const by = o.actor?.id ?? null;
  const verified = payment.status === "verified";
  for (let attempt = 0; attempt < 5; attempt++) {
    const orderNo = generateOrderNo();
    const at = nowIso();
    const orderId = "(SELECT id FROM orders WHERE order_no = ?)";
    const statements: D1PreparedStatement[] = [];
    if (priced.couponCode) {
      // Over usage_limit, the coupon_usage_limit CHECK fails the whole batch.
      statements.push(db.prepare("UPDATE coupons SET used_count = used_count + 1 WHERE code = ?").bind(priced.couponCode));
    }
    statements.push(
      db
        .prepare(
          `INSERT INTO orders (order_no, idempotency_key, customer_name, customer_phone, customer_email,
             address_zone, address_district, address_full, address_postal_code, address_note,
             subtotal, delivery_charge, discount, coupon_code, total, currency,
             payment_method, payment_status, payment_amount_paid, payment_trx_id, payment_sender_number,
             payment_verified_by, payment_verified_at, status, source, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          orderNo, o.idempotencyKey, o.customer.name, o.customer.phone, o.customer.email ?? null,
          o.address.zone, o.address.district, o.address.full, o.address.postalCode ?? null, o.address.note ?? null,
          priced.subtotal, priced.deliveryCharge, priced.discount, priced.couponCode, priced.total, priced.currency,
          payment.method, payment.status, payment.amountPaid, payment.trxId ?? null, payment.senderNumber ?? null,
          verified ? by : null, verified ? at : null, o.status, o.source, o.source === "website" ? null : by, at, at,
        ),
      ...priced.items.map((i) =>
        db
          .prepare(
            `INSERT INTO order_items (order_id, product_id, variant_id, sku, name, size, color, image, unit_price, qty)
             VALUES (${orderId}, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(orderNo, i.productId, i.variantId, i.sku, i.name, i.size, i.color, i.image, i.unitPrice, i.qty),
      ),
      db
        .prepare(`INSERT INTO order_status_history (order_id, status, at, by) VALUES (${orderId}, 'placed', ?, ?)`)
        .bind(orderNo, at, by),
    );
    if (o.status === "confirmed") {
      statements.push(
        db.prepare(`INSERT INTO order_status_history (order_id, status, at, by) VALUES (${orderId}, 'confirmed', ?, ?)`).bind(orderNo, at, by),
        ...stockStatements(db, priced.items, "reduce", { reason: "manual_order", ref: orderNo, by, at }),
        costSnapshotStatement(db, orderId, [orderNo]),
      );
    }
    if (o.log && o.actor) statements.push(logStatement(db, o.actor, o.log(orderNo), at));
    try {
      await db.batch(statements);
      return { ok: true, orderNo, total: priced.total, codAmount: calcCodAmount(priced.total, payment.amountPaid), currency: priced.currency, existing: false };
    } catch (err) {
      if (isConstraintError(err, "UNIQUE", "orders.order_no")) continue;
      if (isConstraintError(err, "UNIQUE", "orders.idempotency_key")) {
        // The same form was submitted twice at once: return the one that won.
        const won = await findOrderByIdempotencyKey(db, o.idempotencyKey, o.customer.phone);
        if (won) return won;
        throw err;
      }
      if (isConstraintError(err, "UNIQUE", "payment_trx_id")) return { ok: false, error: "duplicate_trx" };
      if (isConstraintError(err, "CHECK", "coupon_usage_limit")) {
        return { ok: false, error: "coupon_invalid", coupon: { ok: false, reason: "used_up" } };
      }
      // Only a `confirmed` insert touches stock: a line would go below 0.
      if (o.status === "confirmed" && isConstraintError(err, "CHECK")) return { ok: false, error: "insufficient_stock" };
      throw err;
    }
  }
  throw new Error("insertOrder: could not generate a unique order number");
}

/**
 * Place an order from a validated checkout. Prices, delivery zone and charge,
 * coupon discount and totals all come from the database, never from the client.
 * Stock is checked here but only reduced when an admin confirms the order.
 * A coupon's used_count goes up in the same batch as the order insert.
 */
export async function createOrder(db: Database, input: CheckoutInput): Promise<CreateOrderResult> {
  const existing = await findOrderByIdempotencyKey(db, input.idempotencyKey, input.customer.phone);
  if (existing) return existing;

  const settings = await getSettings(db);
  if (!settings.storeOpen) return { ok: false, error: "store_closed" };
  if (await isPhoneBlocked(db, input.customer.phone)) return { ok: false, error: "blocked" };
  if (!checkoutPaymentMethods(settings).includes(input.payment.method)) {
    return { ok: false, error: "payment_method_unavailable" };
  }

  // The server picks the zone. The browser's zone only counts for Dhaka (city or outside the city).
  const zone = deliveryZoneFor(input.address.district, input.address.zone);
  if (!zone) return { ok: false, error: "zone_required" };

  const priced = await priceOrder(db, settings, { items: input.items, zone, couponCode: input.couponCode });
  if (!priced.ok) return priced;

  // No money is collected at checkout: the team calls about bKash/Nagad.
  const paymentStatus: PaymentStatus = input.payment.method === "cod" ? "unpaid" : "pending_verification";
  const r = await insertOrder(db, {
    idempotencyKey: input.idempotencyKey,
    customer: input.customer,
    address: { ...input.address, zone },
    priced,
    payment: { method: input.payment.method, status: paymentStatus, amountPaid: 0 },
    status: "placed",
    source: "website",
    actor: null,
  });
  if (!r.ok && r.error === "duplicate_trx") throw new Error("createOrder: unexpected TrxID clash");
  return r as CreateOrderResult;
}

// ---------------------------------------------------------------------------
// Admin: manual orders (Admin → New order)
// ---------------------------------------------------------------------------

export type ManualOrderError =
  | "blocked"
  | "zone_required"
  | "unavailable"
  | "insufficient_stock"
  | "coupon_invalid"
  | "amount_exceeds_total"
  | "duplicate_trx";

export type ManualOrderResult =
  | Extract<CreateOrderResult, { ok: true }>
  | { ok: false; error: ManualOrderError; lines?: OrderProblemLine[]; coupon?: CouponCheck };

export type ManualQuoteResult =
  | ({ ok: true } & Omit<PricedOrder, "items"> & { lines: OrderItem[]; zone: DeliveryZone; codAmount: number; /** The zone's charge from settings (to show an override). */ zoneCharge: number })
  | { ok: false; error: ManualOrderError; lines?: OrderProblemLine[]; coupon?: CouponCheck };

type QuoteInput = Pick<ManualOrderInput, "items" | "couponCode" | "deliveryCharge"> & {
  address: Pick<ManualOrderInput["address"], "district" | "zone">;
  payment?: { amountPaid?: number; status?: string };
};

/** Live totals for the New order page: the same priceOrder as checkout, nothing written. */
export async function quoteManualOrder(db: Database, input: QuoteInput): Promise<ManualQuoteResult> {
  const zone = deliveryZoneFor(input.address.district, input.address.zone);
  if (!zone) return { ok: false, error: "zone_required" };
  const settings = await getSettings(db);
  const priced = await priceOrder(db, settings, { items: input.items, zone, couponCode: input.couponCode, deliveryCharge: input.deliveryCharge });
  if (!priced.ok) return priced;
  const paid = input.payment?.status === "verified" ? (input.payment.amountPaid ?? 0) : 0;
  if (paid > priced.total) return { ok: false, error: "amount_exceeds_total" };
  const { items, ...rest } = priced;
  return { ...rest, lines: items, zone, codAmount: calcCodAmount(priced.total, paid), zoneCharge: calcDeliveryCharge(zone, settings.deliveryZones) };
}

/**
 * Admin → New order. Works while the store is closed (staff take the order),
 * refuses a blocked phone like checkout. Priced by priceOrder (same as checkout).
 * `confirmed` = the customer already confirmed: the order starts `confirmed`
 * and its stock is taken in the same batch (same statements as a normal confirm).
 * Logged `order.create_manual` in the same batch. Same idempotency key + phone = same order.
 */
export async function createManualOrder(db: Database, input: ManualOrderInput, actor: Actor): Promise<ManualOrderResult> {
  const existing = await findOrderByIdempotencyKey(db, input.idempotencyKey, input.customer.phone);
  if (existing) return existing;
  if (await isPhoneBlocked(db, input.customer.phone)) return { ok: false, error: "blocked" };

  const quote = await quoteManualOrder(db, input);
  if (!quote.ok) return quote;
  const { lines, zone, zoneCharge, codAmount: _cod, ...totals } = quote;
  const priced: PricedOrder = { ...totals, items: lines };

  const verified = input.payment.status === "verified";
  const payment = {
    method: input.payment.method,
    status: (verified ? "verified" : input.payment.method === "cod" ? "unpaid" : "pending_verification") as PaymentStatus,
    amountPaid: verified ? (input.payment.amountPaid ?? 0) : 0,
    trxId: verified ? input.payment.trxId : undefined,
    senderNumber: verified ? input.payment.senderNumber : undefined,
  };
  const status = input.confirmed ? "confirmed" : "placed";

  const r = await insertOrder(db, {
    idempotencyKey: input.idempotencyKey,
    customer: input.customer,
    address: { ...input.address, zone },
    priced,
    payment,
    status,
    source: input.source,
    actor,
    log: (orderNo) => ({
      action: "order.create_manual",
      target: `order:${orderNo}`,
      after: {
        source: input.source,
        status,
        total: priced.total,
        payment: { method: payment.method, status: payment.status, amountPaid: payment.amountPaid, trxId: payment.trxId },
        manualPrices: priced.manualPrices.length
          ? priced.items.filter((i) => priced.manualPrices.includes(i.sku)).map((i) => ({ sku: i.sku, unitPrice: i.unitPrice }))
          : undefined,
        deliveryCharge: priced.deliveryCharge !== zoneCharge ? { manual: priced.deliveryCharge, zone: zoneCharge } : undefined,
        stock: status === "confirmed" ? { change: "reduce", lines: priced.items.map((i) => ({ sku: i.sku, qty: i.qty })) } : undefined,
      },
    }),
  });
  return r;
}

/** What the order-placed page may show: no address, no full phone, first name only. */
export interface PlacedOrder {
  orderNo: string;
  firstName: string;
  /** "017•••••234" */
  phoneMasked: string;
  phoneLast3: string;
  paymentMethod: PaymentMethod;
  status: OrderStatus;
}

/**
 * For /order/placed?no=…: only the order number is known, so only non-identifying
 * bits are returned. Orders older than a day aren't shown (the link is for right after checkout).
 */
export async function getPlacedOrder(db: Database, orderNoInput: string | null | undefined, now = new Date()): Promise<PlacedOrder | null> {
  const orderNo = normalizeOrderNo(orderNoInput ?? "");
  if (!orderNo) return null;
  const r = await db
    .prepare("SELECT order_no, customer_name, customer_phone, payment_method, status, created_at FROM orders WHERE order_no = ?")
    .bind(orderNo)
    .first<Pick<OrderRow, "order_no" | "customer_name" | "customer_phone" | "payment_method" | "status" | "created_at">>();
  if (!r || now.getTime() - Date.parse(r.created_at) > 24 * 60 * 60 * 1000) return null;
  return {
    orderNo: r.order_no,
    firstName: firstNameOf(r.customer_name),
    phoneMasked: maskPhone(r.customer_phone, "•"),
    phoneLast3: r.customer_phone.slice(-3),
    paymentMethod: r.payment_method,
    status: r.status,
  };
}

/** "House 12, Road 5, Mirpur…" — enough for the customer to recognise it, not the full address. */
export function shortenAddress(full: string, max = 25): string {
  const s = full.trim().replace(/\s+/g, " ");
  return s.length <= max ? s : `${s.slice(0, max).trimEnd()}…`;
}

const includes = <T extends string>(list: readonly T[], value: string): value is T => (list as readonly string[]).includes(value);

/** Columns the tracking page may read. Explicit on purpose (no SELECT *). */
type TrackRow = Pick<
  OrderRow,
  | "order_no" | "status" | "created_at" | "customer_name" | "customer_phone" | "customer_alt_phone"
  | "address_district" | "address_full" | "subtotal" | "discount" | "delivery_charge" | "total" | "currency"
  | "payment_method" | "payment_status" | "payment_cod_amount" | "courier_name" | "courier_tracking_id" | "cancel_request"
>;

/**
 * Customer tracking: order number AND phone (main or staff-added alt phone)
 * must both match, else null — the same null for both, so numbers can't be probed.
 * Order, items and history are read in one batch (one round trip, all by index).
 */
export async function getOrderForTracking(db: Database, orderNoInput: string, phoneInput: string): Promise<TrackedOrder | null> {
  const orderNo = normalizeOrderNo(orderNoInput);
  const phone = normalizeBdPhone(phoneInput);
  if (!orderNo || !phone) return null;

  const orderId = "(SELECT id FROM orders WHERE order_no = ?)";
  const [orderRes, itemsRes, historyRes] = await db.batch([
    db
      .prepare(
        `SELECT order_no, status, created_at, customer_name, customer_phone, customer_alt_phone,
                address_district, address_full, subtotal, discount, delivery_charge, total, currency,
                payment_method, payment_status, payment_cod_amount, courier_name, courier_tracking_id, cancel_request
         FROM orders WHERE order_no = ?`,
      )
      .bind(orderNo),
    db
      .prepare(
        `SELECT oi.name, oi.size, oi.qty, oi.unit_price, oi.image, CASE WHEN p.status = 'active' THEN p.slug END AS slug
         FROM order_items oi LEFT JOIN products p ON p.id = oi.product_id
         WHERE oi.order_id = ${orderId} ORDER BY oi.id`,
      )
      .bind(orderNo),
    db.prepare(`SELECT status, at FROM order_status_history WHERE order_id = ${orderId} ORDER BY id`).bind(orderNo),
  ]);
  const r = (orderRes?.results as TrackRow[] | undefined)?.[0];
  if (!r || (r.customer_phone !== phone && r.customer_alt_phone !== phone)) return null;

  const items = (itemsRes?.results ?? []) as { name: string; size: string; qty: number; unit_price: number; image: string | null; slug: string | null }[];
  const history = (historyRes?.results ?? []) as { status: OrderStatus; at: string }[];
  const cancel = parseJson<CancelRequest | null>(r.cancel_request, null);

  return {
    orderNo: r.order_no,
    createdAt: r.created_at,
    status: r.status,
    statusHistory: history.map((h) => ({ status: h.status, at: h.at })),
    courier: includes(COURIER_VISIBLE_STATUSES, r.status) ? courierOf(r as OrderRow) : null,
    items: items.map((i) => ({ name: i.name, size: i.size, qty: i.qty, unitPrice: i.unit_price, image: i.image, slug: i.slug })),
    subtotal: r.subtotal,
    discount: r.discount,
    deliveryCharge: r.delivery_charge,
    total: r.total,
    currency: r.currency,
    payment: { method: r.payment_method, status: r.payment_status, codAmount: r.payment_cod_amount },
    customer: { firstName: firstNameOf(r.customer_name), phoneMasked: maskPhone(r.customer_phone, "•") },
    delivery: { district: r.address_district, address: shortenAddress(r.address_full) },
    cancelRequest: cancel ? { state: cancel.state } : null,
  };
}

export type CancellationResult =
  | { ok: true }
  | { ok: false; error: "not_found" | "not_allowed" | "already_requested" };

const PENDING = "json_extract(cancel_request, '$.state') = 'pending'";

/**
 * A customer asks to cancel (tracking page). Order number + phone must match.
 * Only while the order is placed/confirmed and no request is pending. Does NOT
 * change the order status: staff call first, then cancel the normal way.
 * The request and its activity log (admin_id NULL, actor "customer") are one batch.
 */
export async function requestCancellation(
  db: Database,
  input: { orderNo: string; phone: string; reason?: CancelReason | undefined; note?: string | undefined },
): Promise<CancellationResult> {
  const orderNo = normalizeOrderNo(input.orderNo);
  const phone = normalizeBdPhone(input.phone);
  if (!orderNo || !phone) return { ok: false, error: "not_found" };

  const order = await db
    .prepare("SELECT id, status, customer_phone, customer_alt_phone, cancel_request FROM orders WHERE order_no = ?")
    .bind(orderNo)
    .first<{ id: number; status: OrderStatus; customer_phone: string; customer_alt_phone: string | null; cancel_request: string | null }>();
  if (!order || (order.customer_phone !== phone && order.customer_alt_phone !== phone)) return { ok: false, error: "not_found" };
  if (parseJson<CancelRequest | null>(order.cancel_request, null)?.state === "pending") return { ok: false, error: "already_requested" };
  if (!includes(CANCEL_REQUESTABLE_STATUSES, order.status)) return { ok: false, error: "not_allowed" };

  const at = nowIso();
  const request: CancelRequest = { requestedAt: at, state: "pending" };
  if (input.reason) request.reason = input.reason;
  if (input.note) request.note = input.note;
  const json = JSON.stringify(request);

  // Both statements re-check the conditions, so a double tap or a status change
  // in between can't write a second request or a log without a request.
  const guard = `EXISTS (SELECT 1 FROM orders WHERE id = ? AND status IN ('placed', 'confirmed') AND (cancel_request IS NULL OR NOT ${PENDING}))`;
  const results = await db.batch([
    db
      .prepare(
        `INSERT INTO activity_logs (admin_id, action, target, before, after, at)
         SELECT NULL, 'order.cancel_request', ?, ?, ?, ? WHERE ${guard}`,
      )
      .bind(`order:${orderNo}`, JSON.stringify({ status: order.status }), JSON.stringify({ actor: "customer", ...request }), at, order.id),
    db
      .prepare(
        `UPDATE orders SET cancel_request = ?, updated_at = ?
         WHERE id = ? AND status IN ('placed', 'confirmed') AND (cancel_request IS NULL OR NOT ${PENDING})`,
      )
      .bind(json, at, order.id),
  ]);
  if (results[1]?.meta.changes !== 1) return { ok: false, error: "already_requested" };
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

export interface ListOrdersOptions {
  status?: OrderStatus;
  /** Any of these statuses (the "Problem" tab). Ignored when `status` is set. */
  statuses?: readonly OrderStatus[];
  paymentMethod?: PaymentMethod;
  paymentStatus?: PaymentStatus;
  /** created_at >= from (ISO). */
  from?: string;
  /** created_at < to (ISO). */
  to?: string;
  /** Order number, phone number, or the start of the customer's name. */
  q?: string;
  /** Only orders with a pending customer cancellation request (index orders_cancel_pending). */
  cancelRequested?: boolean;
  phone?: string;
  /** Orders that used this coupon code (partial index orders_coupon_created). */
  couponCode?: string;
  /** `nextCursor` from the previous page. Omit for the first page. */
  cursor?: string;
  pageSize?: number; // default 50, max 100
}

// Keyset pagination: the cursor is "<created_at>~<id>" of the last row shown.
// Unlike OFFSET, page 50 costs the same rows read as page 1.
const CURSOR_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)~(\d{1,15})$/;

/**
 * Newest first. Every filter uses an index:
 * - status → orders_status_created, no status → orders_created
 * - cancelRequested → orders_cancel_pending (partial index, same WHERE expression)
 * - phone → orders_customer_phone UNION orders_customer_alt_phone (an OR would scan the table)
 */
export async function listOrders(
  db: Database,
  opts: ListOrdersOptions = {},
): Promise<{ orders: OrderSummary[]; nextCursor: string | null }> {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (opts.status) {
    where.push("status = ?");
    params.push(opts.status);
  } else if (opts.statuses?.length) {
    where.push(`status IN (${placeholders(opts.statuses.length)})`);
    params.push(...opts.statuses);
  }
  if (opts.paymentMethod) {
    where.push("payment_method = ?");
    params.push(opts.paymentMethod);
  }
  if (opts.paymentStatus) {
    where.push("payment_status = ?");
    params.push(opts.paymentStatus);
  }
  if (opts.from) {
    where.push("created_at >= ?");
    params.push(opts.from);
  }
  if (opts.to) {
    where.push("created_at < ?");
    params.push(opts.to);
  }
  if (opts.cancelRequested) where.push(PENDING);
  if (opts.couponCode) {
    where.push("coupon_code = ?");
    params.push(opts.couponCode.trim().toUpperCase());
  }
  let phoneInput = opts.phone;
  const q = opts.q?.trim();
  if (q) {
    const orderNo = normalizeOrderNo(q);
    if (orderNo) {
      where.push("order_no = ?");
      params.push(orderNo);
    } else if (normalizeBdPhone(q)) {
      phoneInput = q;
    } else {
      // Prefix match on the NOCASE index orders_customer_name.
      where.push("customer_name LIKE ? ESCAPE '\\'");
      params.push(`${q.slice(0, 60).replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    }
  }
  if (phoneInput) {
    const phone = normalizeBdPhone(phoneInput);
    if (!phone) return { orders: [], nextCursor: null };
    where.push("id IN (SELECT id FROM orders WHERE customer_phone = ? UNION SELECT id FROM orders WHERE customer_alt_phone = ?)");
    params.push(phone, phone);
  }
  if (opts.cursor) {
    const m = CURSOR_RE.exec(opts.cursor);
    if (!m) return { orders: [], nextCursor: null };
    where.push("(created_at, id) < (?, ?)");
    params.push(m[1]!, Number(m[2]));
  }
  const pageSize = Math.min(Math.max(opts.pageSize ?? 50, 1), 100);

  const { results } = await db
    .prepare(
      `SELECT id, order_no, status, customer_name, customer_phone, address_zone, total, currency,
              payment_method, payment_status, payment_cod_amount, source, created_at, ${PENDING} AS cancel_requested,
              courier_name IS NOT NULL AS has_courier, courier_consignment_id IS NOT NULL AS booked,
              (SELECT COALESCE(SUM(qty), 0) FROM order_items WHERE order_id = orders.id) AS item_count,
              (SELECT json_extract(combined, '$.level') FROM phone_checks pc WHERE pc.phone = orders.customer_phone ORDER BY pc.checked_at DESC LIMIT 1) AS phone_risk
       FROM orders ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .bind(...params, pageSize + 1)
    .all<Pick<OrderRow, "id" | "order_no" | "status" | "customer_name" | "customer_phone" | "address_zone" | "total" | "currency" | "payment_method" | "payment_status" | "payment_cod_amount" | "source" | "created_at"> & { cancel_requested: number | null; has_courier: number; booked: number; item_count: number; phone_risk: RiskLevel | null }>();

  const page = results.slice(0, pageSize);
  const last = page[page.length - 1];
  return {
    nextCursor: results.length > pageSize && last ? `${last.created_at}~${last.id}` : null,
    orders: page.map((r) => ({
      orderNo: r.order_no,
      status: r.status,
      customerName: r.customer_name,
      customerPhone: r.customer_phone,
      zone: r.address_zone,
      total: r.total,
      currency: r.currency,
      paymentMethod: r.payment_method,
      paymentStatus: r.payment_status,
      codAmount: r.payment_cod_amount,
      cancelRequested: r.cancel_requested === 1,
      phoneRisk: r.phone_risk,
      itemCount: r.item_count,
      source: r.source,
      hasCourier: r.has_courier === 1,
      courierBooked: r.booked === 1,
      createdAt: r.created_at,
    })),
  };
}

export async function getOrder(db: Database, orderNoInput: string): Promise<AdminOrder | null> {
  const orderNo = normalizeOrderNo(orderNoInput);
  if (!orderNo) return null;
  const r = await db.prepare("SELECT * FROM orders WHERE order_no = ?").bind(orderNo).first<OrderRow>();
  if (!r) return null;

  const [items, history, notes] = await Promise.all([
    itemsOf(db, r.id),
    historyOf(db, r.id),
    db
      .prepare("SELECT text, at, by FROM order_call_notes WHERE order_id = ? ORDER BY id")
      .bind(r.id)
      .all<{ text: string; at: string; by: number }>(),
  ]);
  return toAdminOrder(r, items, history, notes.results);
}

/**
 * Many orders at once for printing (invoices, labels): orders + their lines in
 * one batch (order_no unique index, order_items_order). No history or call notes.
 * Returned in the order asked for; unknown numbers are left out.
 */
export async function getOrdersByNo(db: Database, orderNosInput: readonly string[]): Promise<AdminOrder[]> {
  const nos = [...new Set(orderNosInput.map((n) => normalizeOrderNo(n)).filter((n): n is string => !!n))].slice(0, MAX_BULK_ORDERS);
  if (!nos.length) return [];
  const list = placeholders(nos.length);
  const [orders, lines] = await db.batch([
    db.prepare(`SELECT * FROM orders WHERE order_no IN (${list})`).bind(...nos),
    db
      .prepare(
        `SELECT i.order_id, i.product_id, i.variant_id, i.sku, i.name, i.size, i.color, i.image, i.unit_price, i.qty
         FROM order_items i WHERE i.order_id IN (SELECT id FROM orders WHERE order_no IN (${list})) ORDER BY i.id`,
      )
      .bind(...nos),
  ]);
  const byOrder = new Map<number, OrderItem[]>();
  for (const r of (lines?.results ?? []) as (ItemRow & { order_id: number })[]) byOrder.set(r.order_id, [...(byOrder.get(r.order_id) ?? []), toItem(r)]);
  const byNo = new Map(((orders?.results ?? []) as OrderRow[]).map((r) => [r.order_no, toAdminOrder(r, byOrder.get(r.id) ?? [], [], [])]));
  return nos.map((n) => byNo.get(n)).filter((o): o is AdminOrder => !!o);
}

function toAdminOrder(
  r: OrderRow,
  items: OrderItem[],
  history: AdminOrder["statusHistory"],
  notes: AdminOrder["callNotes"],
): AdminOrder {
  return {
    id: r.id,
    orderNo: r.order_no,
    status: r.status,
    customer: { name: r.customer_name, phone: r.customer_phone, altPhone: r.customer_alt_phone, email: r.customer_email },
    address: {
      zone: r.address_zone,
      district: r.address_district,
      area: r.address_area,
      full: r.address_full,
      postalCode: r.address_postal_code,
      note: r.address_note,
    },
    items,
    subtotal: r.subtotal,
    deliveryCharge: r.delivery_charge,
    discount: r.discount,
    couponCode: r.coupon_code,
    total: r.total,
    currency: r.currency,
    payment: {
      method: r.payment_method,
      status: r.payment_status,
      senderNumber: r.payment_sender_number,
      trxId: r.payment_trx_id,
      amountPaid: r.payment_amount_paid,
      verifiedBy: r.payment_verified_by,
      verifiedAt: r.payment_verified_at,
      codAmount: r.payment_cod_amount,
      codCollected: r.payment_cod_collected === 1,
      codCollectedAt: r.payment_cod_collected_at,
      codCollectedBy: r.payment_cod_collected_by,
      courierCharge: r.payment_courier_charge,
    },
    courier: courierOf(r),
    flags: parseJson<string[]>(r.flags, []),
    statusHistory: history,
    callNotes: notes,
    cancelRequest: parseJson<CancelRequest | null>(r.cancel_request, null),
    source: r.source,
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export type UpdateStatusResult =
  | { ok: true; from: OrderStatus; to: OrderStatus; stock: "reduce" | "restore" | null }
  | { ok: false; error: "not_found" | "invalid_transition" | "conflict" | "insufficient_stock" | "courier_required" };

/**
 * Move an order to a new status, with history + activity log, all in one transaction.
 *
 * Stock (see stockChangeFor):
 * - into `confirmed`: every line is reduced. The CHECK (stock >= 0) on
 *   product_variants makes any line that would go negative fail the whole
 *   batch, so either every line is reduced or none is.
 * - confirmed/packed/shipped → cancelled/returned: every line is put back.
 * products.sold_count goes up/down by the same qty in the same batch.
 * Every statement is guarded by "order still has status `from`", so two admins
 * clicking at once can't change stock twice.
 */
export async function updateOrderStatus(
  db: Database,
  orderNoInput: string,
  input: UpdateOrderStatusInput,
  actor: Actor,
): Promise<UpdateStatusResult> {
  const orderNo = normalizeOrderNo(orderNoInput);
  if (!orderNo) return { ok: false, error: "not_found" };
  const order = await db
    .prepare("SELECT id, order_no, status, coupon_code, courier_name FROM orders WHERE order_no = ?")
    .bind(orderNo)
    .first<StatusOrderRow>();
  if (!order) return { ok: false, error: "not_found" };
  const blocked = statusChangeBlocked(order, input);
  if (blocked) return { ok: false, error: blocked };
  const items = stockChangeFor(order.status, input.status) ? await itemsOf(db, order.id) : [];
  const plan = statusChangeStatements(db, order, input, actor, items, nowIso());

  let results: D1Result[];
  try {
    results = await db.batch(plan.statements);
  } catch (err) {
    if (isConstraintError(err, "CHECK")) return { ok: false, error: "insufficient_stock" };
    throw err;
  }
  const last = results[results.length - 1];
  if (!last || last.meta.changes !== 1) return { ok: false, error: "conflict" }; // someone changed it first
  return { ok: true, from: order.status, to: input.status, stock: plan.stock };
}

interface StatusOrderRow { id: number; order_no: string; status: OrderStatus; coupon_code: string | null; courier_name: string | null }

/** Why this order can't move to `input.status`, or null. Shared by the single and bulk change. */
function statusChangeBlocked(order: StatusOrderRow, input: UpdateOrderStatusInput): "invalid_transition" | "courier_required" | null {
  if (!ORDER_STATUS_TRANSITIONS[order.status].includes(input.status)) return "invalid_transition";
  // The courier (name + tracking ID) must be known before an order is shipped.
  if (input.status === "shipped" && !input.courier?.name && !order.courier_name) return "courier_required";
  return null;
}

/**
 * Every statement of one status change: history, stock (see stockChangeFor),
 * coupon use back on cancel, activity log, and last the status itself. Each is
 * guarded by "order still has status `from`", so two admins clicking at once
 * can't change stock twice. The final UPDATE's `changes` = 1 means it happened.
 */
function statusChangeStatements(
  db: Database,
  order: StatusOrderRow,
  input: UpdateOrderStatusInput,
  actor: Actor,
  items: readonly OrderItem[],
  at: string,
): { statements: D1PreparedStatement[]; stock: "reduce" | "restore" | null } {
  const from = order.status;
  const to = input.status;
  const guard = "EXISTS (SELECT 1 FROM orders WHERE id = ? AND status = ?)";
  const statements: D1PreparedStatement[] = [
    db
      .prepare(`INSERT INTO order_status_history (order_id, status, at, by) SELECT ?, ?, ?, ? WHERE ${guard}`)
      .bind(order.id, to, at, actor.id, order.id, from),
  ];

  const stock = stockChangeFor(from, to);
  const stockLines = stock ? items.map((i) => ({ sku: i.sku, qty: i.qty })) : undefined;
  if (stock) {
    const reason = stock === "reduce" ? "order_confirmed" : to === "cancelled" ? "order_cancelled" : "returned";
    statements.push(...stockStatements(db, items, stock, { reason, ref: order.order_no, by: actor.id, at }, { sql: guard, params: [order.id, from] }));
  }
  if (stock === "reduce") statements.push(costSnapshotStatement(db, "?", [order.id], { sql: guard, params: [order.id, from] }));

  // A cancelled order gives its coupon use back (used_count went up when it was placed).
  if (to === "cancelled" && order.coupon_code) {
    statements.push(
      db
        .prepare(`UPDATE coupons SET used_count = used_count - 1 WHERE code = ? AND used_count > 0 AND ${guard}`)
        .bind(order.coupon_code, order.id, from),
    );
  }

  const courier = input.courier ?? null;
  const after = { status: to, courier: courier ?? undefined, stock: stock ? { change: stock, lines: stockLines } : undefined };
  statements.push(
    db
      .prepare(
        `INSERT INTO activity_logs (admin_id, action, target, before, after, at) SELECT ?, 'order.status', ?, ?, ?, ? WHERE ${guard}`,
      )
      .bind(actor.id, `order:${order.order_no}`, JSON.stringify({ status: from }), JSON.stringify(after), at, order.id, from),
    // Must be last: the guards above read the old status.
    db
      .prepare(
        `UPDATE orders SET status = ?, updated_at = ?,
           courier_name = COALESCE(?, courier_name), courier_tracking_id = COALESCE(?, courier_tracking_id)
         WHERE id = ? AND status = ?`,
      )
      .bind(to, at, courier?.name ?? null, courier?.trackingId ?? null, order.id, from),
  );
  return { statements, stock };
}

/** Most orders one bulk action may touch (one page of the list is 25). */
export const MAX_BULK_ORDERS = 100;

export type BulkStatusResult = { orderNo: string; ok: boolean; error?: Extract<UpdateStatusResult, { ok: false }>["error"] };

/**
 * Bulk "Mark confirmed / packed / shipped / delivered". Same rules and
 * statements as updateOrderStatus (one activity log per order). Two reads
 * for all orders (orders, then their lines with IN). All the changes go in one
 * batch; if that batch fails (a line short of stock), each order is retried in
 * its own batch so the rest still go through and the result names the failing ones.
 */
export async function bulkUpdateOrderStatus(
  db: Database,
  orderNosInput: readonly string[],
  status: OrderStatus,
  actor: Actor,
): Promise<BulkStatusResult[]> {
  const nos = [...new Set(orderNosInput.map((n) => normalizeOrderNo(n)).filter((n): n is string => !!n))].slice(0, MAX_BULK_ORDERS);
  if (!nos.length) return [];
  const { results: rows } = await db
    .prepare(`SELECT id, order_no, status, coupon_code, courier_name FROM orders WHERE order_no IN (${placeholders(nos.length)})`)
    .bind(...nos)
    .all<StatusOrderRow>();
  const byNo = new Map(rows.map((r) => [r.order_no, r]));
  const input: UpdateOrderStatusInput = { status };
  const out = new Map<string, BulkStatusResult>();
  const ready: StatusOrderRow[] = [];
  for (const no of nos) {
    const o = byNo.get(no);
    const blocked = o ? statusChangeBlocked(o, input) : "not_found";
    if (blocked) out.set(no, { orderNo: no, ok: false, error: blocked });
    else ready.push(o!);
  }

  const needItems = ready.filter((o) => stockChangeFor(o.status, status));
  const items = new Map<number, OrderItem[]>();
  if (needItems.length) {
    const { results } = await db
      .prepare(
        `SELECT order_id, product_id, variant_id, sku, name, size, color, image, unit_price, qty FROM order_items
         WHERE order_id IN (${placeholders(needItems.length)}) ORDER BY id`,
      )
      .bind(...needItems.map((o) => o.id))
      .all<ItemRow & { order_id: number }>();
    for (const r of results) items.set(r.order_id, [...(items.get(r.order_id) ?? []), toItem(r)]);
  }

  const at = nowIso();
  const plans = ready.map((o) => ({ o, plan: statusChangeStatements(db, o, input, actor, items.get(o.id) ?? [], at) }));
  const done = (o: StatusOrderRow, res: D1Result[] | null) => {
    const last = res?.[res.length - 1];
    out.set(o.order_no, last?.meta.changes === 1 ? { orderNo: o.order_no, ok: true } : { orderNo: o.order_no, ok: false, error: "conflict" });
  };
  if (plans.length) {
    try {
      const all = await db.batch(plans.flatMap((p) => p.plan.statements));
      let i = 0;
      for (const p of plans) {
        done(p.o, all.slice(i, i + p.plan.statements.length));
        i += p.plan.statements.length;
      }
    } catch (err) {
      if (!isConstraintError(err, "CHECK")) throw err;
      // Find which ones: each order on its own (the failed batch changed nothing).
      for (const p of plans) {
        try {
          done(p.o, await db.batch(p.plan.statements));
        } catch (e) {
          if (!isConstraintError(e, "CHECK")) throw e;
          out.set(p.o.order_no, { orderNo: p.o.order_no, ok: false, error: "insufficient_stock" });
        }
      }
    }
  }
  return nos.map((n) => out.get(n)!);
}

export async function addCallNote(
  db: Database,
  orderNoInput: string,
  text: string,
  actor: Actor,
): Promise<{ ok: true } | { ok: false; error: "not_found" }> {
  const orderNo = normalizeOrderNo(orderNoInput);
  const order = orderNo
    ? await db.prepare("SELECT id FROM orders WHERE order_no = ?").bind(orderNo).first<{ id: number }>()
    : null;
  if (!order) return { ok: false, error: "not_found" };
  const at = nowIso();
  await db.batch([
    db.prepare("INSERT INTO order_call_notes (order_id, text, at, by) VALUES (?, ?, ?, ?)").bind(order.id, text, at, actor.id),
    db.prepare("UPDATE orders SET updated_at = ? WHERE id = ?").bind(at, order.id),
    logStatement(db, actor, { action: "order.call_note", target: `order:${orderNo}`, after: { text } }, at),
  ]);
  return { ok: true };
}

export type VerifyPaymentResult =
  | { ok: true; status: "verified" | "rejected"; amountPaid: number; codAmount: number }
  | { ok: false; error: "not_found" | "not_pending" | "amount_exceeds_total" | "conflict" | "duplicate_trx" };

/**
 * Verify or reject a manual bKash/Nagad payment.
 * Verified: amountPaid becomes the confirmed amount (admin can correct it).
 * Rejected: amountPaid goes back to 0, so the full total is collected as COD.
 */
export async function verifyPayment(
  db: Database,
  orderNoInput: string,
  input: VerifyPaymentInput,
  actor: Actor,
): Promise<VerifyPaymentResult> {
  const orderNo = normalizeOrderNo(orderNoInput);
  const order = orderNo
    ? await db
        .prepare("SELECT id, total, payment_status, payment_amount_paid FROM orders WHERE order_no = ?")
        .bind(orderNo)
        .first<{ id: number; total: number; payment_status: PaymentStatus; payment_amount_paid: number }>()
    : null;
  if (!order) return { ok: false, error: "not_found" };
  if (order.payment_status !== "pending_verification") return { ok: false, error: "not_pending" };

  const amountPaid = input.decision === "verified" ? (input.amountPaid ?? order.payment_amount_paid) : 0;
  if (amountPaid > order.total) return { ok: false, error: "amount_exceeds_total" };

  const verified = input.decision === "verified";
  const trxId = verified ? (input.trxId ?? null) : null;
  const sender = verified ? (input.senderNumber ?? null) : null;
  const at = nowIso();
  let results: D1Result[];
  try {
  results = await db.batch([
    db
      .prepare(
        `INSERT INTO activity_logs (admin_id, action, target, before, after, at)
         SELECT ?, 'order.payment_verify', ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM orders WHERE id = ? AND payment_status = 'pending_verification')`,
      )
      .bind(
        actor.id, `order:${orderNo}`,
        JSON.stringify({ status: order.payment_status, amountPaid: order.payment_amount_paid }),
        JSON.stringify({ status: input.decision, amountPaid, trxId: trxId ?? undefined, senderNumber: sender ?? undefined }), at, order.id,
      ),
    db
      .prepare(
        `UPDATE orders SET payment_status = ?, payment_amount_paid = ?, payment_verified_by = ?, payment_verified_at = ?, updated_at = ?,
           payment_trx_id = COALESCE(?, payment_trx_id), payment_sender_number = COALESCE(?, payment_sender_number)
         WHERE id = ? AND payment_status = 'pending_verification'`,
      )
      .bind(input.decision, amountPaid, actor.id, at, at, trxId, sender, order.id),
  ]);
  } catch (err) {
    if (isConstraintError(err, "UNIQUE", "payment_trx_id")) return { ok: false, error: "duplicate_trx" };
    throw err;
  }
  if (results[1]?.meta.changes !== 1) return { ok: false, error: "conflict" };
  return { ok: true, status: input.decision, amountPaid, codAmount: order.total - amountPaid };
}

export type ResolveCancelResult = { ok: true } | { ok: false; error: "not_found" | "not_pending" | "conflict" };

/**
 * Staff mark a customer's cancellation request as handled (they called the
 * customer). The order status does not change here: to cancel, use
 * updateOrderStatus (which puts stock and sold_count back).
 * The change and its activity log are one batch, both guarded by "still pending".
 */
export async function resolveCancelRequest(db: Database, orderNoInput: string, actor: Actor): Promise<ResolveCancelResult> {
  const orderNo = normalizeOrderNo(orderNoInput);
  const order = orderNo
    ? await db.prepare("SELECT id, status, cancel_request FROM orders WHERE order_no = ?").bind(orderNo).first<{ id: number; status: OrderStatus; cancel_request: string | null }>()
    : null;
  if (!order) return { ok: false, error: "not_found" };
  const before = parseJson<CancelRequest | null>(order.cancel_request, null);
  if (before?.state !== "pending") return { ok: false, error: "not_pending" };

  const at = nowIso();
  const after: CancelRequest = { ...before, state: "resolved", resolvedBy: actor.id ?? undefined, resolvedAt: at };
  const results = await db.batch([
    db
      .prepare(
        `INSERT INTO activity_logs (admin_id, action, target, before, after, at)
         SELECT ?, 'order.cancel_request_resolve', ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM orders WHERE id = ? AND ${PENDING})`,
      )
      .bind(actor.id, `order:${orderNo}`, JSON.stringify({ ...before, orderStatus: order.status }), JSON.stringify(after), at, order.id),
    db
      .prepare(
        `UPDATE orders SET cancel_request = json_set(cancel_request, '$.state', 'resolved', '$.resolvedBy', ?, '$.resolvedAt', ?), updated_at = ?
         WHERE id = ? AND ${PENDING}`,
      )
      .bind(actor.id, at, at, order.id),
  ]);
  if (results[1]?.meta.changes !== 1) return { ok: false, error: "conflict" };
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Admin: dashboard, courier, COD, item edits
// ---------------------------------------------------------------------------

/** Start of "today" in Dhaka (UTC+6, no DST) as an ISO UTC string. */
export function dhakaDayStart(now = new Date()): string {
  const offset = 6 * 3_600_000;
  const local = new Date(now.getTime() + offset);
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() - offset).toISOString();
}

export interface OrderDashboard {
  placed: number;
  paymentsToVerify: number;
  cancelRequests: number;
  packed: number;
  today: { count: number; total: number };
  todayFrom: string;
}

/**
 * Dashboard counts, one batch. Each COUNT reads only matching index entries
 * (orders_status_created, orders_payment_status_created, orders_cancel_pending, orders_created).
 */
export async function getOrderDashboard(db: Database, now = new Date()): Promise<OrderDashboard> {
  const todayFrom = dhakaDayStart(now);
  const [counts, today] = await db.batch([
    db.prepare(
      `SELECT (SELECT COUNT(*) FROM orders WHERE status = 'placed') AS placed,
              (SELECT COUNT(*) FROM orders WHERE payment_status = 'pending_verification') AS pay,
              (SELECT COUNT(*) FROM orders WHERE ${PENDING}) AS cancels,
              (SELECT COUNT(*) FROM orders WHERE status = 'packed') AS packed`,
    ),
    db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN status != 'cancelled' THEN total END), 0) AS total FROM orders WHERE created_at >= ?").bind(todayFrom),
  ]);
  const c = (counts?.results[0] ?? {}) as { placed?: number; pay?: number; cancels?: number; packed?: number };
  const t = (today?.results[0] ?? {}) as { n?: number; total?: number };
  return {
    placed: c.placed ?? 0,
    paymentsToVerify: c.pay ?? 0,
    cancelRequests: c.cancels ?? 0,
    packed: c.packed ?? 0,
    today: { count: t.n ?? 0, total: t.total ?? 0 },
    todayFrom,
  };
}

/** Sidebar badge: orders that are new (placed) or wait for payment verification, each counted once. */
export async function countOrdersNeedingAction(db: Database): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM (SELECT id FROM orders WHERE status = 'placed'
         UNION SELECT id FROM orders WHERE payment_status = 'pending_verification' AND status NOT IN ('cancelled', 'returned'))`,
    )
    .first<{ n: number }>();
  return row?.n ?? 0;
}

const LOCKED_FOR_COURIER: readonly OrderStatus[] = ["delivered", "cancelled", "returned"];

export async function setCourier(
  db: Database,
  orderNoInput: string,
  input: SetCourierInput,
  actor: Actor,
): Promise<{ ok: true } | { ok: false; error: "not_found" | "locked" | "conflict" | "booked" }> {
  const orderNo = normalizeOrderNo(orderNoInput);
  const order = orderNo
    ? await db
        .prepare("SELECT id, status, courier_name, courier_tracking_id, courier_consignment_id FROM orders WHERE order_no = ?")
        .bind(orderNo)
        .first<{ id: number; status: OrderStatus; courier_name: string | null; courier_tracking_id: string | null; courier_consignment_id: string | null }>()
    : null;
  if (!order) return { ok: false, error: "not_found" };
  if (LOCKED_FOR_COURIER.includes(order.status)) return { ok: false, error: "locked" };
  // Booked through a courier API: cancel that booking first (the webhook would overwrite a hand-typed courier).
  if (order.courier_consignment_id) return { ok: false, error: "booked" };
  const at = nowIso();
  const results = await db.batch([
    db
      .prepare(
        `UPDATE orders SET courier_name = ?, courier_tracking_id = ?, updated_at = ?
         WHERE id = ? AND status NOT IN ('delivered', 'cancelled', 'returned') AND courier_consignment_id IS NULL`,
      )
      .bind(input.name, input.trackingId, at, order.id),
    logStatement(db, actor, {
      action: "order.courier",
      target: `order:${orderNo}`,
      before: { name: order.courier_name, trackingId: order.courier_tracking_id },
      after: input,
    }, at),
  ]);
  if (results[0]?.meta.changes !== 1) return { ok: false, error: "conflict" };
  return { ok: true };
}

export type CodCollectedResult = { ok: true } | { ok: false; error: "not_found" | "not_allowed" | "conflict" };

/** The courier paid us the COD amount. Allowed once the order is shipped or delivered, if there is anything to collect. */
export async function markCodCollected(db: Database, orderNoInput: string, actor: Actor): Promise<CodCollectedResult> {
  const orderNo = normalizeOrderNo(orderNoInput);
  const order = orderNo
    ? await db
        .prepare("SELECT id, status, payment_cod_amount, payment_cod_collected FROM orders WHERE order_no = ?")
        .bind(orderNo)
        .first<{ id: number; status: OrderStatus; payment_cod_amount: number; payment_cod_collected: number }>()
    : null;
  if (!order) return { ok: false, error: "not_found" };
  if (order.payment_cod_collected || order.payment_cod_amount <= 0 || !["shipped", "delivered"].includes(order.status)) {
    return { ok: false, error: "not_allowed" };
  }
  const at = nowIso();
  const guard = "EXISTS (SELECT 1 FROM orders WHERE id = ? AND payment_cod_collected = 0)";
  const results = await db.batch([
    db
      .prepare(`INSERT INTO activity_logs (admin_id, action, target, before, after, at) SELECT ?, 'order.cod_collected', ?, NULL, ?, ? WHERE ${guard}`)
      .bind(actor.id, `order:${orderNo}`, JSON.stringify({ amount: order.payment_cod_amount }), at, order.id),
    db
      .prepare(
        `UPDATE orders SET payment_cod_collected = 1, payment_cod_collected_at = ?, payment_cod_collected_by = ?, updated_at = ?
         WHERE id = ? AND payment_cod_collected = 0`,
      )
      .bind(at, actor.id, at, order.id),
  ]);
  if (results[1]?.meta.changes !== 1) return { ok: false, error: "conflict" };
  return { ok: true };
}

/** Lines can be edited only before stock is taken (on `confirmed`). */
export const EDITABLE_ORDER_STATUSES: readonly OrderStatus[] = ["placed", "unreachable"];

export type EditOrderItemsResult =
  | { ok: true; subtotal: number; discount: number; total: number }
  | { ok: false; error: "not_found" | "locked" | "unknown_variant" | "duplicate_line" | "amount_paid_exceeds_total" | "conflict" };

/**
 * Replace every line of an order (orders.edit) and recalculate subtotal,
 * coupon discount and total on the server. Delivery charge stays.
 * New lines are snapshotted from the variant + product. One batch, guarded by updated_at.
 */
export async function editOrderItems(
  db: Database,
  orderNoInput: string,
  input: EditOrderItemsInput,
  actor: Actor,
): Promise<EditOrderItemsResult> {
  const orderNo = normalizeOrderNo(orderNoInput);
  const order = orderNo
    ? await db
        .prepare(
          `SELECT id, status, coupon_code, subtotal, discount, delivery_charge, total, payment_amount_paid, updated_at
           FROM orders WHERE order_no = ?`,
        )
        .bind(orderNo)
        .first<{ id: number; status: OrderStatus; coupon_code: string | null; subtotal: number; discount: number; delivery_charge: number; total: number; payment_amount_paid: number; updated_at: string }>()
    : null;
  if (!order) return { ok: false, error: "not_found" };
  if (!EDITABLE_ORDER_STATUSES.includes(order.status)) return { ok: false, error: "locked" };

  const ids = input.lines.map((l) => l.variantId);
  if (new Set(ids).size !== ids.length) return { ok: false, error: "duplicate_line" };

  const [old, variants, coupon] = await db.batch([
    db.prepare("SELECT product_id, variant_id, sku, name, size, color, image, unit_price, qty FROM order_items WHERE order_id = ? ORDER BY id").bind(order.id),
    db
      .prepare(
        `SELECT v.id, v.product_id, v.sku, v.size, v.color, p.name, p.images FROM product_variants v
         JOIN products p ON p.id = v.product_id WHERE v.id IN (${placeholders(ids.length)})`,
      )
      .bind(...ids),
    db.prepare("SELECT type, value, max_discount FROM coupons WHERE code = ?").bind(order.coupon_code ?? ""),
  ]);
  const oldItems = ((old?.results ?? []) as ItemRow[]).map(toItem);
  const byVariant = new Map(
    ((variants?.results ?? []) as { id: number; product_id: number; sku: string; size: string; color: string; name: string; images: string }[]).map((v) => [v.id, v]),
  );
  const oldByVariant = new Map(oldItems.map((i) => [i.variantId, i]));

  const lines: OrderItem[] = [];
  for (const l of input.lines) {
    const prev = oldByVariant.get(l.variantId);
    const v = byVariant.get(l.variantId);
    if (!prev && !v) return { ok: false, error: "unknown_variant" };
    lines.push(
      prev
        ? { ...prev, qty: l.qty, unitPrice: l.unitPrice }
        : {
            productId: v!.product_id,
            variantId: v!.id,
            sku: v!.sku,
            name: v!.name,
            size: v!.size,
            color: v!.color,
            image: parseJson<{ key: string }[]>(v!.images, [])[0]?.key ?? null,
            unitPrice: l.unitPrice,
            qty: l.qty,
          },
    );
  }

  const subtotal = calcSubtotal(lines.map((l) => ({ unitPrice: l.unitPrice, qty: l.qty })));
  const c = coupon?.results[0] as { type: "percent" | "fixed"; value: number; max_discount: number | null } | undefined;
  const discount = order.coupon_code
    ? c
      ? calcCouponDiscount({ type: c.type, value: c.value, maxDiscount: c.max_discount }, subtotal)
      : Math.min(order.discount, subtotal)
    : 0;
  const total = calcTotal({ subtotal, deliveryCharge: order.delivery_charge, discount });
  if (order.payment_amount_paid > total) return { ok: false, error: "amount_paid_exceeds_total" };

  const at = nowIso();
  const guard = "EXISTS (SELECT 1 FROM orders WHERE id = ? AND updated_at = ? AND status IN ('placed', 'unreachable'))";
  const g = [order.id, order.updated_at] as const;
  const statements: D1PreparedStatement[] = [
    db.prepare(`DELETE FROM order_items WHERE order_id = ? AND ${guard}`).bind(order.id, ...g),
    ...lines.map((l) =>
      db
        .prepare(
          `INSERT INTO order_items (order_id, product_id, variant_id, sku, name, size, color, image, unit_price, qty)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${guard}`,
        )
        .bind(order.id, l.productId, l.variantId, l.sku, l.name, l.size, l.color, l.image, l.unitPrice, l.qty, ...g),
    ),
    db
      .prepare(`INSERT INTO activity_logs (admin_id, action, target, before, after, at) SELECT ?, 'order.items', ?, ?, ?, ? WHERE ${guard}`)
      .bind(
        actor.id,
        `order:${orderNo}`,
        JSON.stringify({ subtotal: order.subtotal, discount: order.discount, total: order.total, lines: oldItems.map((i) => ({ sku: i.sku, qty: i.qty, unitPrice: i.unitPrice })) }),
        JSON.stringify({ subtotal, discount, total, lines: lines.map((i) => ({ sku: i.sku, qty: i.qty, unitPrice: i.unitPrice })) }),
        at,
        ...g,
      ),
    // Last: the guards above read the old updated_at.
    db
      .prepare("UPDATE orders SET subtotal = ?, discount = ?, total = ?, updated_at = ? WHERE id = ? AND updated_at = ? AND status IN ('placed', 'unreachable')")
      .bind(subtotal, discount, total, at, ...g),
  ];
  const results = await db.batch(statements);
  if (results[results.length - 1]?.meta.changes !== 1) return { ok: false, error: "conflict" };
  return { ok: true, subtotal, discount, total };
}

export interface VariantPick {
  variantId: number;
  sku: string;
  name: string;
  size: string;
  color: string;
  price: number;
  stock: number;
}

/** "Add item" on an order: find a variant by exact SKU (unique index). */
export async function findVariantBySku(db: Database, sku: string): Promise<VariantPick | null> {
  const r = await db
    .prepare(
      `SELECT v.id, v.sku, v.size, v.color, v.stock, p.name, p.price FROM product_variants v
       JOIN products p ON p.id = v.product_id WHERE v.sku IN (?, ?) LIMIT 1`,
    )
    .bind(sku.trim(), sku.trim().toUpperCase())
    .first<{ id: number; sku: string; size: string; color: string; stock: number; name: string; price: number }>();
  return r ? { variantId: r.id, sku: r.sku, name: r.name, size: r.size, color: r.color, price: r.price, stock: r.stock } : null;
}
