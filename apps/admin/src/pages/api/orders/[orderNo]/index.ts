import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { getOrder } from "@crossbow/core/db/admin";
import { error, json } from "@crossbow/core/http";
import { orderForViewer } from "../../../../lib/contact.ts";
import { requirePermission } from "../../../../lib/auth.ts";

/** GET /api/orders/CBF-7K2Q  (orders.view) */
export const GET: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "orders.view");
  if (admin instanceof Response) return admin;
  const order = await getOrder(env.DB, ctx.params.orderNo ?? "");
  if (!order) return error(404, "not_found", "Order not found.");
  return json({ ok: true, order: orderForViewer(order, admin) });
};
