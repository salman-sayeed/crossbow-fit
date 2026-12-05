import type { APIRoute } from "astro";
import { carrybeeClient } from "@crossbow/core/couriers";
import { error, json } from "@crossbow/core/http";
import { requirePermission } from "../../../../lib/auth.ts";
import { courierContext } from "../../../../lib/couriers.ts";

/** GET /api/courier/carrybee/stores (integrations.manage): pickup stores for the Integrations page. */
export const GET: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "integrations.manage");
  if (admin instanceof Response) return admin;
  const cctx = courierContext();
  if (!cctx.carrybee) return error(404, "not_configured", "Carrybee has no API keys set.");
  const r = await carrybeeClient(cctx.carrybee).stores();
  return r.ok ? json({ ok: true, stores: r.data }) : error(502, "courier_failed", `Carrybee: ${r.reason}`);
};
