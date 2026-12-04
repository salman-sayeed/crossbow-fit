import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { verifyPayment } from "@crossbow/core/db/admin";
import { error, fieldErrors, json, readJson } from "@crossbow/core/http";
import { verifyPaymentInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../../lib/auth.ts";

const ERRORS = {
  not_found: [404, "Order not found."],
  not_pending: [409, "This payment isn't waiting for verification."],
  amount_exceeds_total: [400, "Amount is more than the order total."],
  conflict: [409, "Someone else changed this payment just now. Reload and try again."],
  duplicate_trx: [409, "This TrxID is already used on another order."],
} as const;

/** POST /api/orders/CBF-7K2Q/verify-payment  { decision: "verified"|"rejected", amountPaid? }  (payments.verify) */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "payments.verify");
  if (admin instanceof Response) return admin;

  const body = await readJson(ctx.request, 1_024);
  if (!body.ok) return body.response;
  const parsed = verifyPaymentInput.safeParse(body.data);
  if (!parsed.success) return error(400, "invalid_input", "Invalid input", { fields: fieldErrors(parsed.error) });

  const result = await verifyPayment(env.DB, ctx.params.orderNo ?? "", parsed.data, admin);
  if (!result.ok) {
    const [status, message] = ERRORS[result.error];
    return error(status, result.error, message);
  }
  return json({ ok: true, status: result.status, amountPaid: result.amountPaid, codAmount: result.codAmount });
};
