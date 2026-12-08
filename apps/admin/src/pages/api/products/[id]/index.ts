import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { archiveProduct, updateProduct } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { productInput, withoutCost } from "@crossbow/core/schema";
import { can } from "@crossbow/core/permissions";
import { requirePermission } from "../../../../lib/auth.ts";
import { PRODUCT_ERRORS } from "../../../../lib/products.ts";
import { failWith, intParam, parseBody } from "../../../../lib/route.ts";

/** PUT /api/products/12  ProductInput  (products.edit). Stock of existing variants is not changed here (see /stock). */
export const PUT: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "products.edit");
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  if (!id) return failWith(PRODUCT_ERRORS, "not_found");
  const body = await parseBody(ctx.request, productInput, 64_000);
  if (!body.ok) return body.response;
  // Cost fields only from finance.view; for anyone else they keep their saved values.
  const r = await updateProduct(env.DB, id, can(admin, "finance.view") ? body.data : withoutCost(body.data), admin);
  return r.ok ? json({ ok: true, id }) : failWith(PRODUCT_ERRORS, r.error);
};

/** DELETE /api/products/12 → archive (never a hard delete).  (products.edit) */
export const DELETE: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "products.edit");
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  const r = id ? await archiveProduct(env.DB, id, admin) : ({ ok: false, error: "not_found" } as const);
  return r.ok ? json({ ok: true }) : failWith(PRODUCT_ERRORS, r.error);
};
