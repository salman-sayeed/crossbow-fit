import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { ORDER_EXPORT_COLUMNS, type ExportCursor, exportOrdersChunk, logExport, resolveReportRange } from "@crossbow/core/db/admin";
import { requirePermission } from "../../lib/auth.ts";
import { csvResponse } from "../../lib/csv-stream.ts";

/** POST /export/orders.csv (form from /export, same-origin only): orders created in a Dhaka-day range, ≤ 1 year. */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "data.export");
  if (admin instanceof Response) return admin;
  const f = await ctx.request.formData();
  const range = resolveReportRange({ range: "custom", from: String(f.get("from") ?? ""), to: String(f.get("to") ?? "") });
  if (range.invalid) return new Response("Pick a valid range: From on or before To, at most one year.", { status: 400 });
  await logExport(env.DB, admin, "orders", { from: range.fromDay, to: range.toDay });
  return csvResponse<ExportCursor>(`orders-${range.fromDay}-to-${range.toDay}.csv`, ORDER_EXPORT_COLUMNS, null, (c) => exportOrdersChunk(env.DB, range, c));
};
