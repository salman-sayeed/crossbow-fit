import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { editOrderItems } from "@crossbow/core/db/admin";
import { error, fieldErrors, json, readJson } from "@crossbow/core/http";
import { editOrderItemsInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../../lib/auth.ts";

const ERRORS = {
  not_found: [404, "Order not found."],
  locked: [409, "Items can only be changed before the order is confirmed."],
  unknown_variant: [400, "One of the items no longer exists."],
  duplicate_line: [400, "The same item is listed twice. Change its quantity instead."],
  amount_paid_exceeds_total: [409, "The new total is less than what the customer already paid."],
  conflict: [409, "Someone else changed this order just now. Reload and try again."],
} as const;

/** PUT /api/orders/CBF-7K2Q/items  { lines: [{ variantId, qty, unitPrice }] }  (orders.edit). Totals are recalculated on the server. */
export const PUT: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "orders.edit");
  if (admin instanceof Response) return admin;
  const body = await readJson(ctx.request, 8_192);
  if (!body.ok) return body.response;
  const parsed = editOrderItemsInput.safeParse(body.data);
  if (!parsed.success) return error(400, "invalid_input", "Check the quantities and prices.", { fields: fieldErrors(parsed.error) });
  const result = await editOrderItems(env.DB, ctx.params.orderNo ?? "", parsed.data, admin);
  if (!result.ok) {
    const [status, message] = ERRORS[result.error];
    return error(status, result.error, message);
  }
  return json(result);
};
