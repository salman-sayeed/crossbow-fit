import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { duplicateProduct } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { requirePermission } from "../../../../lib/auth.ts";
import { PRODUCT_ERRORS } from "../../../../lib/products.ts";
import { failWith, intParam } from "../../../../lib/route.ts";

/** POST /api/products/12/duplicate → new draft in the same colour group  (products.edit) */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "products.edit");
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  const r = id ? await duplicateProduct(env.DB, id, admin) : ({ ok: false, error: "not_found" } as const);
  return r.ok ? json({ ok: true, id: r.id }, 201) : failWith(PRODUCT_ERRORS, r.error);
};
