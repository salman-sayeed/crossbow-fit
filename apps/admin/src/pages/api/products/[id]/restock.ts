import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { restockProduct } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { restockInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../../lib/auth.ts";
import { PRODUCT_ERRORS } from "../../../../lib/products.ts";
import { failWith, intParam, parseBody } from "../../../../lib/route.ts";

/** POST /api/products/12/restock  { lines: [{ variantId, qty }], note }  (stock.edit) → "restock" movements */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "stock.edit");
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  const body = await parseBody(ctx.request, restockInput, 8_192);
  if (!body.ok) return body.response;
  const r = id ? await restockProduct(env.DB, id, body.data, admin) : ({ ok: false, error: "not_found" } as const);
  return r.ok ? json({ ok: true }) : failWith(PRODUCT_ERRORS, r.error);
};
