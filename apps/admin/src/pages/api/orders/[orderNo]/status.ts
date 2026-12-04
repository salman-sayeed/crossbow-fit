import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { updateOrderStatus } from "@crossbow/core/db/admin";
import { error, fieldErrors, json, readJson } from "@crossbow/core/http";
import { updateOrderStatusInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../../lib/auth.ts";

const ERRORS = {
  not_found: [404, "Order not found."],
  invalid_transition: [409, "The order can't move to that status from its current one."],
  conflict: [409, "Someone else changed this order just now. Reload and try again."],
  insufficient_stock: [409, "Not enough stock to confirm this order."],
  courier_required: [400, "Add the courier name and tracking ID before shipping."],
} as const;

/** POST /api/orders/CBF-7K2Q/status  { status, courier? }  (orders.update). Stock is reduced on "confirmed". */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "orders.update");
  if (admin instanceof Response) return admin;

  const body = await readJson(ctx.request, 2_048);
  if (!body.ok) return body.response;
  const parsed = updateOrderStatusInput.safeParse(body.data);
  if (!parsed.success) return error(400, "invalid_input", "Invalid status", { fields: fieldErrors(parsed.error) });

  const result = await updateOrderStatus(env.DB, ctx.params.orderNo ?? "", parsed.data, admin);
  if (!result.ok) {
    const [status, message] = ERRORS[result.error];
    return error(status, result.error, message);
  }
  return json({ ok: true, from: result.from, to: result.to, stock: result.stock });
};
