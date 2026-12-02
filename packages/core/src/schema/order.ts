import { z } from "zod";
import { DELIVERY_ZONES, MAX_LINE_QTY, MAX_ORDER_LINES, ORDER_STATUSES } from "../constants.ts";
import { amount, bdPhone, optionalText } from "./common.ts";
import { variantInput } from "./product.ts";

const checkoutItem = z.object({
  sku: variantInput.shape.sku,
  qty: z.number().int().min(1).max(MAX_LINE_QTY),
});

const trxId = z
  .string()
  .trim()
  .toUpperCase()
  .min(6)
  .max(30)
  .regex(/^[A-Z0-9]+$/, "TrxID: letters and numbers only");

const payment = z.discriminatedUnion("method", [
  z.object({ method: z.literal("cod") }),
  z.object({
    method: z.enum(["bkash", "nagad"]),
    senderNumber: bdPhone,
    trxId,
    /** What the customer says they sent (full or partial advance). Checked against the total on the server. */
    amountPaid: amount.min(1),
  }),
]);

/**
 * Checkout form. Contains NO prices: the server looks up prices,
 * delivery charge and totals from the database.
 */
export const checkoutInput = z.object({
  customer: z.object({
    name: z.string().trim().min(2).max(80),
    phone: bdPhone,
    altPhone: bdPhone.optional(),
    email: z.email().max(120).optional(),
  }),
  address: z.object({
    zone: z.enum(DELIVERY_ZONES),
    district: z.string().trim().min(2).max(40),
    area: z.string().trim().min(2).max(60),
    full: z.string().trim().min(5).max(300),
    note: optionalText(300),
  }),
  items: z.array(checkoutItem).min(1).max(MAX_ORDER_LINES),
  payment,
});
export type CheckoutInput = z.infer<typeof checkoutInput>;

export const trackOrderInput = z.object({
  orderNo: z.string().trim().min(4).max(20),
  phone: bdPhone,
});
export type TrackOrderInput = z.infer<typeof trackOrderInput>;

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
});
export type VerifyPaymentInput = z.infer<typeof verifyPaymentInput>;
