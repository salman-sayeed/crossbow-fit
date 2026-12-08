import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { ORDER_EXPORT_COLUMNS, type ExportCursor, exportOrdersByNo, exportOrdersChunk, logExport, resolveReportRange } from "@crossbow/core/db/admin";
import { requirePermission } from "../../lib/auth.ts";
import { csvResponse, todayStamp } from "../../lib/csv-stream.ts";

/**
 * POST /export/orders.csv (same-origin forms only): orders created in a Dhaka-day range (≤ 1 year, /export),
 * or `nos` = comma-separated order numbers ("Export selected" on the orders list, ≤ 100).
 */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "data.export");
  if (admin instanceof Response) return admin;
  const f = await ctx.request.formData();
  const nos = String(f.get("nos") ?? "").split(",").map((n) => n.trim()).filter(Boolean).slice(0, 100);
  if (nos.length) {
    await logExport(env.DB, admin, "orders_selected", { orders: nos });
    return csvResponse<0>(`orders-selected-${todayStamp()}.csv`, ORDER_EXPORT_COLUMNS, 0, async () => ({ rows: await exportOrdersByNo(env.DB, nos), next: null }));
  }
  const range = resolveReportRange({ range: "custom", from: String(f.get("from") ?? ""), to: String(f.get("to") ?? "") });
  if (range.invalid) return new Response("Pick a valid range: From on or before To, at most one year.", { status: 400 });
  await logExport(env.DB, admin, "orders", { from: range.fromDay, to: range.toDay });
  return csvResponse<ExportCursor>(`orders-${range.fromDay}-to-${range.toDay}.csv`, ORDER_EXPORT_COLUMNS, null, (c) => exportOrdersChunk(env.DB, range, c));
};
