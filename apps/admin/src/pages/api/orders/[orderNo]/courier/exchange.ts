import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { createExchange } from "@crossbow/core/couriers";
import { error, json } from "@crossbow/core/http";
import { courierExchangeInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../../../lib/auth.ts";
import { courierContext } from "../../../../../lib/couriers.ts";
import { parseBody } from "../../../../../lib/route.ts";

/** POST /api/orders/:no/courier/exchange  { collectableAmount, weightGrams?, note? }  (orders.update). 0 = our mistake. */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "orders.update");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, courierExchangeInput, 512);
  if (!body.ok) return body.response;
  const r = await createExchange(env.DB, courierContext(), admin, ctx.params.orderNo ?? "", body.data);
  return r.ok ? json({ ok: true, consignmentId: r.consignmentId }) : error(502, "courier_failed", r.reason);
};
