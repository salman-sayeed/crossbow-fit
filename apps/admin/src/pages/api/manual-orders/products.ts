import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { searchProductsForOrder } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { requirePermission } from "../../../lib/auth.ts";

/** GET /api/manual-orders/products?q=polo  (orders.create): active products by name word or exact SKU, with sizes and stock. */
export const GET: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "orders.create");
  if (admin instanceof Response) return admin;
  const q = (ctx.url.searchParams.get("q") ?? "").trim().slice(0, 60);
  return json({ ok: true, products: q.length < 2 ? [] : await searchProductsForOrder(env.DB, q) });
};
