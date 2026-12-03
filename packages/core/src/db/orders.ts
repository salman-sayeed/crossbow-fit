import {
  type DeliveryZone,
  ORDER_STATUS_TRANSITIONS,
  stockChangeFor,
  type OrderStatus,
  type PaymentMethod,
  type PaymentStatus,
} from "../constants.ts";
import type { CheckoutInput, UpdateOrderStatusInput, VerifyPaymentInput } from "../schema/order.ts";
import { calcDeliveryCharge, calcSubtotal, calcTotal } from "../utils/money.ts";
import { generateOrderNo, normalizeOrderNo } from "../utils/orderNo.ts";
import { normalizeBdPhone } from "../utils/phone.ts";
import { logStatement } from "./activityLogs.ts";
import { type Actor, type Database, isConstraintError, nowIso, parseJson, placeholders } from "./client.ts";
import { getSettings } from "./settings.ts";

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

/** What a customer sees on the tracking page. No address, no staff notes, no staff ids. */
export interface TrackedOrder {
  orderNo: string;
  status: OrderStatus;
  createdAt: string;
  customerName: string;
  items: Omit<OrderItem, "productId" | "variantId">[];
  subtotal: number;
  deliveryCharge: number;
  discount: number;
  total: number;
  currency: string;
  payment: { method: PaymentMethod; status: PaymentStatus; amountPaid: number; codAmount: number };
  courier: { name: string; trackingId: string } | null;
  statusHistory: { status: OrderStatus; at: string }[];
}

/** Full order for the admin app. */
export interface AdminOrder {
  id: number;
  orderNo: string;
  status: OrderStatus;
  customer: { name: string; phone: string; altPhone: string | null; email: string | null };
  address: { zone: DeliveryZone; district: string; area: string; full: string; note: string | null };
  items: OrderItem[];
  subtotal: number;
  deliveryCharge: number;
  discount: number;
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
  address_area: string;
  address_full: string;
  address_note: string | null;
  subtotal: number;
  delivery_charge: number;
  discount: number;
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
  | "unavailable" // product/variant missing or not active
  | "insufficient_stock"
  | "payment_method_unavailable"
  | "amount_exceeds_total"
  | "duplicate_trx";

export type CreateOrderResult =
  | { ok: true; orderNo: string; total: number; codAmount: number; currency: string }
  | { ok: false; error: CreateOrderError; skus?: string[] };

interface VariantForOrder {
  variant_id: number;
  sku: string;
  size: string;
  color: string;
  stock: number;
  product_id: number;
  name: string;
  price: number;
  currency: string;
  images: string;
}

/**
 * Place an order from a validated checkout. Prices, delivery charge and totals
 * come from the database, never from the client. Stock is checked here but
 * only reduced when an admin confirms the order.
 */
export async function createOrder(db: Database, input: CheckoutInput): Promise<CreateOrderResult> {
  const settings = await getSettings(db);
  if (!settings.storeOpen) return { ok: false, error: "store_closed" };

  const phones = [input.customer.phone, input.customer.altPhone].filter(Boolean);
  if (phones.some((p) => settings.blockedPhones.includes(p!))) return { ok: false, error: "blocked" };

  if (input.payment.method !== "cod" && !settings.paymentNumbers[input.payment.method]) {
    return { ok: false, error: "payment_method_unavailable" };
  }

  // Merge duplicate SKUs.
  const qtyBySku = new Map<string, number>();
  for (const item of input.items) qtyBySku.set(item.sku, (qtyBySku.get(item.sku) ?? 0) + item.qty);
  const skus = [...qtyBySku.keys()];

  const { results: variants } = await db
    .prepare(
      `SELECT v.id AS variant_id, v.sku, v.size, v.color, v.stock,
              p.id AS product_id, p.name, p.price, p.currency, p.images
       FROM product_variants v
       JOIN products p ON p.id = v.product_id
       JOIN categories c ON c.id = p.category_id
       WHERE v.sku IN (${placeholders(skus.length)}) AND p.status = 'active' AND c.active = 1`,
    )
    .bind(...skus)
    .all<VariantForOrder>();

  const bySku = new Map(variants.map((v) => [v.sku, v]));
  const missing = skus.filter((s) => !bySku.has(s) || bySku.get(s)!.currency !== settings.currency);
  if (missing.length) return { ok: false, error: "unavailable", skus: missing };

  const short = skus.filter((s) => bySku.get(s)!.stock < qtyBySku.get(s)!);
  if (short.length) return { ok: false, error: "insufficient_stock", skus: short };

  const items: OrderItem[] = skus.map((sku) => {
    const v = bySku.get(sku)!;
    return {
      productId: v.product_id,
      variantId: v.variant_id,
      sku,
      name: v.name,
      size: v.size,
      color: v.color,
      image: parseJson<{ key: string }[]>(v.images, [])[0]?.key ?? null,
      unitPrice: v.price,
      qty: qtyBySku.get(sku)!,
    };
  });

  const subtotal = calcSubtotal(items);
  const deliveryCharge = calcDeliveryCharge(input.address.zone, settings.deliveryCharge);
  const discount = 0; // discounts/coupons are not in v1
  const total = calcTotal({ subtotal, deliveryCharge, discount });

  const p = input.payment;
  const isManual = p.method !== "cod";
  const amountPaid = isManual ? p.amountPaid : 0;
  if (amountPaid > total) return { ok: false, error: "amount_exceeds_total" };
  const paymentStatus: PaymentStatus = isManual ? "pending_verification" : "unpaid";

  // Order numbers are random; retry the rare clash.
  for (let attempt = 0; attempt < 5; attempt++) {
    const orderNo = generateOrderNo();
    const at = nowIso();
    const orderId = "(SELECT id FROM orders WHERE order_no = ?)";
    try {
      await db.batch([
        db
          .prepare(
            `INSERT INTO orders (order_no, customer_name, customer_phone, customer_alt_phone, customer_email,
               address_zone, address_district, address_area, address_full, address_note,
               subtotal, delivery_charge, discount, total, currency,
               payment_method, payment_status, payment_sender_number, payment_trx_id, payment_amount_paid,
               status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'placed', ?, ?)`,
          )
          .bind(
            orderNo, input.customer.name, input.customer.phone, input.customer.altPhone ?? null, input.customer.email ?? null,
            input.address.zone, input.address.district, input.address.area, input.address.full, input.address.note ?? null,
            subtotal, deliveryCharge, discount, total, settings.currency,
            p.method, paymentStatus, isManual ? p.senderNumber : null, isManual ? p.trxId : null, amountPaid,
            at, at,
          ),
        ...items.map((i) =>
          db
            .prepare(
              `INSERT INTO order_items (order_id, product_id, variant_id, sku, name, size, color, image, unit_price, qty)
               VALUES (${orderId}, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(orderNo, i.productId, i.variantId, i.sku, i.name, i.size, i.color, i.image, i.unitPrice, i.qty),
        ),
        db
          .prepare(`INSERT INTO order_status_history (order_id, status, at, by) VALUES (${orderId}, 'placed', ?, NULL)`)
          .bind(orderNo, at),
      ]);
      return { ok: true, orderNo, total, codAmount: total - amountPaid, currency: settings.currency };
    } catch (err) {
      if (isConstraintError(err, "UNIQUE", "orders.order_no")) continue;
      if (isConstraintError(err, "UNIQUE", "orders.payment_trx_id")) return { ok: false, error: "duplicate_trx" };
      throw err;
    }
  }
  throw new Error("createOrder: could not generate a unique order number");
}

/** Customer tracking: order number AND phone must both match, else null. */
export async function getOrderForTracking(db: Database, orderNoInput: string, phoneInput: string): Promise<TrackedOrder | null> {
  const orderNo = normalizeOrderNo(orderNoInput);
  const phone = normalizeBdPhone(phoneInput);
  if (!orderNo || !phone) return null;

  const r = await db
    .prepare("SELECT * FROM orders WHERE order_no = ? AND (customer_phone = ? OR customer_alt_phone = ?)")
    .bind(orderNo, phone, phone)
    .first<OrderRow>();
  if (!r) return null;

  const [items, history] = await Promise.all([itemsOf(db, r.id), historyOf(db, r.id)]);
  return {
    orderNo: r.order_no,
    status: r.status,
    createdAt: r.created_at,
    customerName: r.customer_name,
    items: items.map(({ productId: _p, variantId: _v, ...rest }) => rest),
    subtotal: r.subtotal,
    deliveryCharge: r.delivery_charge,
    discount: r.discount,
    total: r.total,
    currency: r.currency,
    payment: {
      method: r.payment_method,
      status: r.payment_status,
      amountPaid: r.payment_amount_paid,
      codAmount: r.payment_cod_amount,
    },
    courier: courierOf(r),
    statusHistory: history.map(({ status, at }) => ({ status, at })),
  };
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

export interface ListOrdersOptions {
  status?: OrderStatus;
  phone?: string;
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
  }
  if (opts.phone) {
    const phone = normalizeBdPhone(opts.phone);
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
              payment_method, payment_status, payment_cod_amount, created_at
       FROM orders ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .bind(...params, pageSize + 1)
    .all<Pick<OrderRow, "id" | "order_no" | "status" | "customer_name" | "customer_phone" | "address_zone" | "total" | "currency" | "payment_method" | "payment_status" | "payment_cod_amount" | "created_at">>();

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

  return {
    id: r.id,
    orderNo: r.order_no,
    status: r.status,
    customer: { name: r.customer_name, phone: r.customer_phone, altPhone: r.customer_alt_phone, email: r.customer_email },
    address: { zone: r.address_zone, district: r.address_district, area: r.address_area, full: r.address_full, note: r.address_note },
    items,
    subtotal: r.subtotal,
    deliveryCharge: r.delivery_charge,
    discount: r.discount,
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
    callNotes: notes.results,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export type UpdateStatusResult =
  | { ok: true; from: OrderStatus; to: OrderStatus; stock: "reduce" | "restore" | null }
  | { ok: false; error: "not_found" | "invalid_transition" | "conflict" | "insufficient_stock" };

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
    .prepare("SELECT id, status, courier_name, courier_tracking_id FROM orders WHERE order_no = ?")
    .bind(orderNo)
    .first<{ id: number; status: OrderStatus; courier_name: string | null; courier_tracking_id: string | null }>();
  if (!order) return { ok: false, error: "not_found" };

  const from = order.status;
  const to = input.status;
  if (!ORDER_STATUS_TRANSITIONS[from].includes(to)) return { ok: false, error: "invalid_transition" };

  const at = nowIso();
  const guard = "EXISTS (SELECT 1 FROM orders WHERE id = ? AND status = ?)";
  const statements: D1PreparedStatement[] = [
    db
      .prepare(`INSERT INTO order_status_history (order_id, status, at, by) SELECT ?, ?, ?, ? WHERE ${guard}`)
      .bind(order.id, to, at, actor.id, order.id, from),
  ];

  const stock = stockChangeFor(from, to);
  let stockLines: { sku: string; qty: number }[] | undefined;
  if (stock) {
    // One query for all items, then one UPDATE per line inside the same batch.
    const items = await itemsOf(db, order.id);
    const sign = stock === "reduce" ? "-" : "+";
    stockLines = items.map((i) => ({ sku: i.sku, qty: i.qty }));
    for (const item of items) {
      statements.push(
        db
          .prepare(`UPDATE product_variants SET stock = stock ${sign} ? WHERE id = ? AND ${guard}`)
          .bind(item.qty, item.variantId, order.id, from),
      );
    }
    // sold_count ("Popular" sort) moves with the stock: one UPDATE per product, not per line.
    const soldByProduct = new Map<number, number>();
    for (const item of items) soldByProduct.set(item.productId, (soldByProduct.get(item.productId) ?? 0) + item.qty);
    for (const [productId, qty] of soldByProduct) {
      statements.push(
        db
          .prepare(
            stock === "reduce"
              ? `UPDATE products SET sold_count = sold_count + ? WHERE id = ? AND ${guard}`
              : `UPDATE products SET sold_count = MAX(sold_count - ?, 0) WHERE id = ? AND ${guard}`,
          )
          .bind(qty, productId, order.id, from),
      );
    }
  }

  const courier = input.courier ?? null;
  const after = { status: to, courier: courier ?? undefined, stock: stock ? { change: stock, lines: stockLines } : undefined };
  statements.push(
    db
      .prepare(
        `INSERT INTO activity_logs (admin_id, action, target, before, after, at) SELECT ?, 'order.status', ?, ?, ?, ? WHERE ${guard}`,
      )
      .bind(actor.id, `order:${orderNo}`, JSON.stringify({ status: from }), JSON.stringify(after), at, order.id, from),
    // Must be last: the guards above read the old status.
    db
      .prepare(
        `UPDATE orders SET status = ?, updated_at = ?,
           courier_name = COALESCE(?, courier_name), courier_tracking_id = COALESCE(?, courier_tracking_id)
         WHERE id = ? AND status = ?`,
      )
      .bind(to, at, courier?.name ?? null, courier?.trackingId ?? null, order.id, from),
  );

  let results: D1Result[];
  try {
    results = await db.batch(statements);
  } catch (err) {
    if (isConstraintError(err, "CHECK")) return { ok: false, error: "insufficient_stock" };
    throw err;
  }
  const last = results[results.length - 1];
  if (!last || last.meta.changes !== 1) return { ok: false, error: "conflict" }; // someone changed it first
  return { ok: true, from, to, stock };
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
  | { ok: false; error: "not_found" | "not_pending" | "amount_exceeds_total" | "conflict" };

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

  const at = nowIso();
  const results = await db.batch([
    db
      .prepare(
        `INSERT INTO activity_logs (admin_id, action, target, before, after, at)
         SELECT ?, 'order.payment_verify', ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM orders WHERE id = ? AND payment_status = 'pending_verification')`,
      )
      .bind(
        actor.id, `order:${orderNo}`,
        JSON.stringify({ status: order.payment_status, amountPaid: order.payment_amount_paid }),
        JSON.stringify({ status: input.decision, amountPaid }), at, order.id,
      ),
    db
      .prepare(
        `UPDATE orders SET payment_status = ?, payment_amount_paid = ?, payment_verified_by = ?, payment_verified_at = ?, updated_at = ?
         WHERE id = ? AND payment_status = 'pending_verification'`,
      )
      .bind(input.decision, amountPaid, actor.id, at, at, order.id),
  ]);
  if (results[1]?.meta.changes !== 1) return { ok: false, error: "conflict" };
  return { ok: true, status: input.decision, amountPaid, codAmount: order.total - amountPaid };
}
