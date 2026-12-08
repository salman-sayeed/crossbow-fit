import { z } from "zod";
import { CANCEL_REASONS, COUPON_TYPES, DELIVERY_ZONES, MANUAL_ORDER_SOURCES, MAX_LINE_QTY, MAX_ORDER_LINES, ORDER_STATUSES, PAYMENT_METHODS } from "../constants.ts";
import { DISTRICTS, deliveryZoneFor } from "../data/districts.ts";
import { amount, bdPhone, optionalText } from "./common.ts";
import { variantInput } from "./product.ts";

export const cartItem = z.object({
  sku: variantInput.shape.sku,
  qty: z.number().int().min(1).max(MAX_LINE_QTY),
});

const cartItems = z.array(cartItem).min(1).max(MAX_ORDER_LINES);

/** POST /api/cart/validate. `price` is what the browser last showed, only used to flag a price change. */
export const cartValidateInput = z.object({
  items: z.array(cartItem.extend({ price: amount.optional() })).min(1).max(MAX_ORDER_LINES),
});
export type CartValidateInput = z.infer<typeof cartValidateInput>;

export const couponCode = z
  .string()
  .trim()
  .toUpperCase()
  .min(3)
  .max(30)
  .regex(/^[A-Z0-9_-]+$/, "Coupon codes use letters and numbers only");

/** POST /api/coupon */
export const couponCheckInput = z.object({ code: couponCode, items: cartItems });
export type CouponCheckInput = z.infer<typeof couponCheckInput>;

const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

/**
 * Checkout form. Contains NO prices and no trusted zone: the server looks up
 * prices, picks the zone from the district, and calculates delivery, discount
 * and totals from the database. No TrxID here: the team calls about bKash/Nagad.
 */
const idempotencyKey = z.string().regex(/^[A-Za-z0-9-]{16,64}$/, "Reload the page and try again");

const customerFields = z.object({
  name: z.string().trim().min(2, "Enter your full name").max(80),
  phone: bdPhone,
  email: z.preprocess(emptyToUndefined, z.email("Enter a valid email or leave it empty").max(120).optional()),
});

const addressFields = z.object({
  district: z.enum(DISTRICTS, "Choose your district"),
  /** Only used for Dhaka district: inside_dhaka (city) or dhaka_suburb (outside the city). Ignored otherwise. */
  zone: z.preprocess(emptyToUndefined, z.enum(DELIVERY_ZONES).optional()),
  full: z.string().trim().min(10, "Add house, road and area (at least 10 characters)").max(300),
  postalCode: z.preprocess(emptyToUndefined, z.string().trim().regex(/^\d{4}$/, "Postal codes have 4 digits").optional()),
  note: optionalText(300),
});

const checkDhakaZone = (input: { address: { district: string; zone?: string } }, ctx: z.RefinementCtx) => {
  if (input.address.district === "Dhaka" && !deliveryZoneFor("Dhaka", input.address.zone)) {
    ctx.addIssue({ code: "custom", path: ["address", "zone"], message: "Choose Dhaka city or outside the city" });
  }
};

export const checkoutInput = z
  .object({
    /** Random per checkout page load. The same key returns the same order instead of a duplicate. */
    idempotencyKey,
    customer: customerFields,
    address: addressFields,
    items: cartItems,
    payment: z.object({ method: z.enum(PAYMENT_METHODS) }),
    couponCode: z.preprocess(emptyToUndefined, couponCode.optional()),
  })
  .superRefine(checkDhakaZone);
export type CheckoutInput = z.infer<typeof checkoutInput>;

// ---- coupons (admin) ----

const couponFields = {
  code: couponCode,
  type: z.enum(COUPON_TYPES),
  value: z.number().int().min(1).max(10_000_000),
  minSubtotal: amount.default(0),
  /** Percent coupons only: the most taka one order can save. */
  maxDiscount: amount.min(1).nullable().default(null),
  startsAt: z.iso.datetime().nullable().default(null),
  endsAt: z.iso.datetime().nullable().default(null),
  usageLimit: z.number().int().min(1).nullable().default(null),
  active: z.boolean().default(true),
};

const checkCoupon = (c: { type?: string; value?: number; maxDiscount?: number | null; startsAt?: string | null; endsAt?: string | null }, ctx: z.RefinementCtx) => {
  if (c.type === "percent" && c.value !== undefined && c.value > 100) {
    ctx.addIssue({ code: "custom", path: ["value"], message: "A percent coupon is at most 100" });
  }
  if (c.type === "fixed" && c.maxDiscount != null) {
    ctx.addIssue({ code: "custom", path: ["maxDiscount"], message: "Only percent coupons have a maximum discount" });
  }
  if (c.startsAt && c.endsAt && c.startsAt >= c.endsAt) {
    ctx.addIssue({ code: "custom", path: ["endsAt"], message: "End must be after start" });
  }
};

export const couponInput = z.object(couponFields).superRefine(checkCoupon);
export type CouponInput = z.infer<typeof couponInput>;

/** Update: any subset of fields. The full result is checked again in the db function. */
export const couponPatch = z
  .object({
    type: couponFields.type,
    value: couponFields.value,
    minSubtotal: amount,
    maxDiscount: amount.min(1).nullable(),
    startsAt: z.iso.datetime().nullable(),
    endsAt: z.iso.datetime().nullable(),
    usageLimit: z.number().int().min(1).nullable(),
    active: z.boolean(),
  })
  .partial();
export type CouponPatch = z.infer<typeof couponPatch>;

/**
 * POST /api/track. orderNo is only length-checked here: the db function
 * normalises it ("7k2q" → "CBF-7K2Q"), and a bad one is just "not found".
 */
export const trackOrderInput = z.object({
  orderNo: z.string().trim().min(4).max(20),
  phone: bdPhone,
  turnstileToken: z.string().max(2048).optional(),
});
export type TrackOrderInput = z.infer<typeof trackOrderInput>;

/** POST /api/track/cancel-request */
export const cancelRequestInput = trackOrderInput.extend({
  reason: z.preprocess(emptyToUndefined, z.enum(CANCEL_REASONS).optional()),
  note: optionalText(300),
});
export type CancelRequestInput = z.infer<typeof cancelRequestInput>;

// ---- admin ----

export const updateOrderStatusInput = z.object({
  status: z.enum(ORDER_STATUSES),
  courier: z
    .object({
      name: z.string().trim().min(1).max(40),
      trackingId: z.string().trim().max(60).default(""),
    })
    .optional(),
});
export type UpdateOrderStatusInput = z.infer<typeof updateOrderStatusInput>;

export const callNoteInput = z.object({
  text: z.string().trim().min(1).max(1_000),
});

export const verifyPaymentInput = z.object({
  decision: z.enum(["verified", "rejected"]),
  /** Actual amount received, if different from what the customer entered. */
  amountPaid: amount.min(1).optional(),
  /** Typed by the admin from the bKash/Nagad statement when verifying. */
  trxId: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6,20}$/, "TrxID is 6-20 letters/digits").optional(),
  senderNumber: bdPhone.optional(),
});
export type VerifyPaymentInput = z.infer<typeof verifyPaymentInput>;

export const setCourierInput = z.object({
  name: z.string().trim().min(1).max(40),
  trackingId: z.string().trim().max(60).default(""),
});
export type SetCourierInput = z.infer<typeof setCourierInput>;

/** Replace an order's lines (orders.edit). Prices are whole taka typed by the admin. */
export const editOrderItemsInput = z.object({
  lines: z
    .array(z.object({ variantId: z.number().int().positive(), qty: z.number().int().min(1).max(MAX_LINE_QTY), unitPrice: amount }))
    .min(1)
    .max(MAX_ORDER_LINES),
});
export type EditOrderItemsInput = z.infer<typeof editOrderItemsInput>;

// ---- manual orders (Admin → New order) ----

const trxId = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6,20}$/, "TrxID is 6-20 letters/digits");

/**
 * Admin → New order. Same pricing as checkout (createManualOrder); the extra
 * fields are staff-only: source, per-line `unitPrice` and `deliveryCharge`
 * overrides (orders.edit, checked by the route), a payment already received,
 * and `confirmed` (customer already confirmed → stock is taken now).
 */
export const manualOrderInput = z
  .object({
    idempotencyKey,
    source: z.enum(MANUAL_ORDER_SOURCES, "Choose where the order came from"),
    customer: customerFields,
    address: addressFields,
    items: z
      .array(cartItem.extend({ unitPrice: amount.optional() }))
      .min(1, "Add at least one item")
      .max(MAX_ORDER_LINES),
    deliveryCharge: amount.optional(),
    couponCode: z.preprocess(emptyToUndefined, couponCode.optional()),
    payment: z.object({
      method: z.enum(PAYMENT_METHODS),
      /** unpaid = COD, or bKash/Nagad still to verify. verified = money already received (bKash/Nagad only). */
      status: z.enum(["unpaid", "verified"]).default("unpaid"),
      amountPaid: amount.optional(),
      trxId: z.preprocess(emptyToUndefined, trxId.optional()),
      senderNumber: z.preprocess(emptyToUndefined, bdPhone.optional()),
    }),
    confirmed: z.boolean().default(false),
  })
  .superRefine((input, ctx) => {
    checkDhakaZone(input, ctx);
    const p = input.payment;
    if (p.status === "verified") {
      if (p.method === "cod") ctx.addIssue({ code: "custom", path: ["payment", "status"], message: "COD is paid on delivery" });
      if (!p.amountPaid) ctx.addIssue({ code: "custom", path: ["payment", "amountPaid"], message: "Enter the amount received" });
      if (!p.trxId) ctx.addIssue({ code: "custom", path: ["payment", "trxId"], message: "Enter the TrxID" });
    }
  });
export type ManualOrderInput = z.infer<typeof manualOrderInput>;
