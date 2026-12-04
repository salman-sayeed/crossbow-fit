import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { findVariantBySku } from "@crossbow/core/db/admin";
import { error, json } from "@crossbow/core/http";
import { requirePermission } from "../../../lib/auth.ts";

/** GET /api/variants/by-sku?sku=TEE-BLK-M  (orders.edit: "Add item" on an order) */
export const GET: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "orders.edit");
  if (admin instanceof Response) return admin;
  const sku = (ctx.url.searchParams.get("sku") ?? "").trim().slice(0, 64);
  const variant = sku ? await findVariantBySku(env.DB, sku) : null;
  if (!variant) return error(404, "not_found", "No item with that SKU.");
  return json({ ok: true, variant });
};
