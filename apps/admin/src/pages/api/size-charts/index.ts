import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { createSizeChart } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { sizeChartInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";
import { parseBody } from "../../../lib/route.ts";

/** POST /api/size-charts  SizeChartInput  (products.edit) */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "products.edit");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, sizeChartInput, 16_384);
  if (!body.ok) return body.response;
  const r = await createSizeChart(env.DB, body.data, admin);
  return json({ ok: true, id: r.ok ? r.id : null }, 201);
};
