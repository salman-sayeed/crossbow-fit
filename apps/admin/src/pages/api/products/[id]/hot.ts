import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { setProductHot } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { z } from "zod";
import { requirePermission } from "../../../../lib/auth.ts";
import { PRODUCT_ERRORS } from "../../../../lib/products.ts";
import { failWith, intParam, parseBody } from "../../../../lib/route.ts";

/** POST /api/products/12/hot  { hot }  (products.edit) */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "products.edit");
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  const body = await parseBody(ctx.request, z.object({ hot: z.boolean() }), 256);
  if (!body.ok) return body.response;
  const r = id ? await setProductHot(env.DB, id, body.data.hot, admin) : { ok: false };
  return r.ok ? json({ ok: true }) : failWith(PRODUCT_ERRORS, "not_found");
};
