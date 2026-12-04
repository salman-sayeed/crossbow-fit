import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { updateStock } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { stockUpdateInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../../lib/auth.ts";
import { PRODUCT_ERRORS } from "../../../../lib/products.ts";
import { failWith, intParam, parseBody } from "../../../../lib/route.ts";

/** POST /api/products/12/stock  { lines: [{ variantId, from, to }] }  (stock.edit) */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "stock.edit");
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  const body = await parseBody(ctx.request, stockUpdateInput, 8_192);
  if (!body.ok) return body.response;
  const r = id ? await updateStock(env.DB, id, body.data, admin) : ({ ok: false, error: "not_found" } as const);
  return r.ok ? json({ ok: true }) : failWith(PRODUCT_ERRORS, r.error);
};
