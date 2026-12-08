import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { setOrderFees } from "@crossbow/core/db/admin";
import { error, json } from "@crossbow/core/http";
import { orderFeesInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../../lib/auth.ts";
import { parseBody } from "../../../../lib/route.ts";

/** POST /api/orders/CBF-7K2Q/fees  { courierFee, codFee }  (finance.view) */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "finance.view");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, orderFeesInput, 1_024);
  if (!body.ok) return body.response;
  const r = await setOrderFees(env.DB, ctx.params.orderNo ?? "", body.data, admin);
  return r.ok ? json({ ok: true }) : error(404, "not_found", "Order not found.");
};
