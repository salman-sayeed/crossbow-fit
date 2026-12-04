import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { deleteSizeChart, updateSizeChart } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { sizeChartInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";
import { failWith, intParam, parseBody } from "../../../lib/route.ts";

const ERRORS = { not_found: [404, "Size chart not found."] } as const;

/** PUT /api/size-charts/3  SizeChartInput  (products.edit) */
export const PUT: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "products.edit");
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  const body = await parseBody(ctx.request, sizeChartInput, 16_384);
  if (!body.ok) return body.response;
  const r = id ? await updateSizeChart(env.DB, id, body.data, admin) : ({ ok: false, error: "not_found" } as const);
  return r.ok ? json({ ok: true, id }) : failWith(ERRORS, r.error);
};

/** DELETE /api/size-charts/3  Products using it are detached.  (products.edit) */
export const DELETE: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "products.edit");
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  const r = id ? await deleteSizeChart(env.DB, id, admin) : ({ ok: false, error: "not_found" } as const);
  return r.ok ? json({ ok: true }) : failWith(ERRORS, r.error);
};
