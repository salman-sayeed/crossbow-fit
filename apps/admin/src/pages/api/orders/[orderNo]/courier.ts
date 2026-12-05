import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { setCourier } from "@crossbow/core/db/admin";
import { error, fieldErrors, json, readJson } from "@crossbow/core/http";
import { setCourierInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../../lib/auth.ts";

const ERRORS = {
  not_found: [404, "Order not found."],
  locked: [409, "The courier can't be changed on a finished order."],
  booked: [409, "This order is booked with a courier through the API. Cancel that booking first."],
  conflict: [409, "Someone else changed this order just now. Reload and try again."],
} as const;

/** POST /api/orders/CBF-7K2Q/courier  { name, trackingId }  (orders.update) */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "orders.update");
  if (admin instanceof Response) return admin;
  const body = await readJson(ctx.request, 1_024);
  if (!body.ok) return body.response;
  const parsed = setCourierInput.safeParse(body.data);
  if (!parsed.success) return error(400, "invalid_input", "Enter the courier name.", { fields: fieldErrors(parsed.error) });
  const result = await setCourier(env.DB, ctx.params.orderNo ?? "", parsed.data, admin);
  if (!result.ok) {
    const [status, message] = ERRORS[result.error];
    return error(status, result.error, message);
  }
  return json({ ok: true });
};
