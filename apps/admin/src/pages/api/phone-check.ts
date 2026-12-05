import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { checkPhone } from "@crossbow/core/couriers";
import { getOrder } from "@crossbow/core/db/admin";
import { error, json } from "@crossbow/core/http";
import { can } from "@crossbow/core/permissions";
import { phoneCheckInput } from "@crossbow/core/schema";
import { requirePermission } from "../../lib/auth.ts";
import { courierContext } from "../../lib/couriers.ts";
import { parseBody } from "../../lib/route.ts";

/**
 * POST /api/phone-check  { phone | orderNo, force? }  (customers.check; orderNo also needs orders.view).
 * Cached 72 h; force = Re-check. Courier failures come back as level "unavailable", never as an error.
 */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "customers.check");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, phoneCheckInput, 256);
  if (!body.ok) return body.response;
  let phone = body.data.phone;
  if (body.data.orderNo) {
    if (!can(admin, "orders.view")) return error(403, "forbidden", "You don't have permission to do that.");
    const order = await getOrder(env.DB, body.data.orderNo);
    if (!order) return error(404, "not_found", "Order not found.");
    phone = order.customer.phone;
  }
  const r = await checkPhone(env.DB, courierContext(), phone!, { force: body.data.force ?? false });
  if (!r) return error(400, "invalid_phone", "Enter a valid Bangladesh mobile number.");
  return json({ ok: true, level: r.risk.level, checkedAt: r.checkedAt, cached: r.cached });
};
