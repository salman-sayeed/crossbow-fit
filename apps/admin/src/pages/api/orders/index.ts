import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { ORDER_STATUSES } from "@crossbow/core/constants";
import { listOrders } from "@crossbow/core/db/admin";
import { error, fieldErrors, json } from "@crossbow/core/http";
import { can } from "@crossbow/core/permissions";
import { summaryForViewer } from "../../../lib/contact.ts";
import { requirePermission } from "../../../lib/auth.ts";

const query = z.object({
  status: z.enum(ORDER_STATUSES).optional(),
  /** "1" = only orders with a pending customer cancellation request */
  cancelRequested: z.enum(["1", "0"]).optional().transform((v) => v === "1"),
  phone: z.string().trim().max(20).optional(),
  cursor: z.string().max(60).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

/** GET /api/orders?status=placed&cancelRequested=1&phone=017...&cursor=<nextCursor>  (orders.view; phone search needs orders.view_contact) */
export const GET: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "orders.view");
  if (admin instanceof Response) return admin;

  const parsed = query.safeParse(Object.fromEntries(ctx.url.searchParams));
  if (!parsed.success) return error(400, "invalid_query", "Invalid filters", { fields: fieldErrors(parsed.error) });
  if (parsed.data.phone && !can(admin, "orders.view_contact")) {
    return error(403, "forbidden", "Searching by phone needs the orders.view_contact permission.");
  }

  const result = await listOrders(env.DB, parsed.data);
  return json({ ok: true, ...result, orders: result.orders.map((o) => summaryForViewer(o, admin)) });
};
