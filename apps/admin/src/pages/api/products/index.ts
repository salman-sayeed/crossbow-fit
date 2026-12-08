import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { createProduct, listAdminProducts } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { adminProductQuery, productInput, withoutCost } from "@crossbow/core/schema";
import { can } from "@crossbow/core/permissions";
import { requireAnyPermission, requirePermission } from "../../../lib/auth.ts";
import { PRODUCT_ERRORS } from "../../../lib/products.ts";
import { failWith, parseBody } from "../../../lib/route.ts";

/** GET /api/products?q=&status=…  (products.edit or stock.edit) — used by the size chart "Attach" search. */
export const GET: APIRoute = async (ctx) => {
  const admin = requireAnyPermission(ctx, "products.edit", "stock.edit");
  if (admin instanceof Response) return admin;
  const q = adminProductQuery.parse(Object.fromEntries(ctx.url.searchParams));
  return json({ ok: true, ...(await listAdminProducts(env.DB, q)) });
};

/** POST /api/products  ProductInput  (products.edit) */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "products.edit");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, productInput, 64_000);
  if (!body.ok) return body.response;
  const r = await createProduct(env.DB, can(admin, "finance.view") ? body.data : withoutCost(body.data), admin);
  return r.ok ? json({ ok: true, id: r.id }, 201) : failWith(PRODUCT_ERRORS, r.error);
};
