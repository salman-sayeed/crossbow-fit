import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { bookOrder } from "@crossbow/core/couriers";
import { error, json } from "@crossbow/core/http";
import { courierBookInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../../../lib/auth.ts";
import { courierContext } from "../../../../../lib/couriers.ts";
import { parseBody } from "../../../../../lib/route.ts";

/** POST /api/orders/:no/courier/book  (orders.update): only from the Confirm click. Logged order.courier_book(_failed). */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "orders.update");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, courierBookInput, 1024);
  if (!body.ok) return body.response;
  const r = await bookOrder(env.DB, courierContext(), admin, ctx.params.orderNo ?? "", { ...body.data, note: body.data.note ?? null });
  return r.ok ? json({ ok: true, consignmentId: r.consignmentId, deliveryFee: r.deliveryFee, codFee: r.codFee }) : error(502, "courier_failed", r.reason, { retryable: r.retryable });
};
