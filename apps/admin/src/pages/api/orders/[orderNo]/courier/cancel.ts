import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { cancelBooking } from "@crossbow/core/couriers";
import { error, json } from "@crossbow/core/http";
import { courierCancelInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../../../lib/auth.ts";
import { courierContext } from "../../../../../lib/couriers.ts";
import { parseBody } from "../../../../../lib/route.ts";

/** POST /api/orders/:no/courier/cancel  { reason }  (orders.update). Cancels at the courier, then forgets the booking. */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "orders.update");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, courierCancelInput, 512);
  if (!body.ok) return body.response;
  const r = await cancelBooking(env.DB, courierContext(), admin, ctx.params.orderNo ?? "", body.data.reason);
  return r.ok ? json({ ok: true }) : error(502, "courier_failed", r.reason);
};
