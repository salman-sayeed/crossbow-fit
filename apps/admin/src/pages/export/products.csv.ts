import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { PRODUCT_EXPORT_COLUMNS, exportProductsChunk, logExport } from "@crossbow/core/db/admin";
import { requirePermission } from "../../lib/auth.ts";
import { csvResponse, todayStamp } from "../../lib/csv-stream.ts";

/** POST /export/products.csv (form from /export): every product, one row per variant. */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "data.export");
  if (admin instanceof Response) return admin;
  await logExport(env.DB, admin, "products");
  return csvResponse<number>(`products-${todayStamp()}.csv`, PRODUCT_EXPORT_COLUMNS, 0, (after) => exportProductsChunk(env.DB, after));
};
