import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { attachSizeChart } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { attachSizeChartInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";
import { failWith, parseBody } from "../../../lib/route.ts";

/** POST /api/size-charts/attach  { chartId (null = detach), productIds }  (products.edit) */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "products.edit");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, attachSizeChartInput, 8_192);
  if (!body.ok) return body.response;
  const r = await attachSizeChart(env.DB, body.data, admin);
  return r.ok ? json({ ok: true, updated: r.updated }) : failWith({ not_found: [404, "Size chart not found."] }, r.error);
};
