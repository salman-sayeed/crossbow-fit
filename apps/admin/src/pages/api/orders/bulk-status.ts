import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { MAX_BULK_ORDERS, bulkUpdateOrderStatus } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { requirePermission } from "../../../lib/auth.ts";
import { parseBody } from "../../../lib/route.ts";

const input = z.object({
  orderNos: z.array(z.string().trim().min(4).max(20)).min(1).max(MAX_BULK_ORDERS),
  status: z.enum(["confirmed", "packed", "shipped", "delivered"]),
});

/**
 * POST /api/orders/bulk-status  { orderNos, status }  (orders.update)
 * Same rules as the single status change, one activity log per order. Always 200 with a result per order.
 */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "orders.update");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, input, 4_096);
  if (!body.ok) return body.response;
  const results = await bulkUpdateOrderStatus(env.DB, body.data.orderNos, body.data.status, admin);
  return json({ ok: true, results });
};
