import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { pathaoClient, tokenStore } from "@crossbow/core/couriers";
import { error, json } from "@crossbow/core/http";
import { requirePermission } from "../../../../lib/auth.ts";
import { courierContext } from "../../../../lib/couriers.ts";

/** GET /api/courier/pathao/stores (integrations.manage): pickup stores for the Integrations page. */
export const GET: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "integrations.manage");
  if (admin instanceof Response) return admin;
  const cctx = courierContext();
  if (!cctx.pathao) return error(404, "not_configured", "Pathao has no API keys set.");
  const r = await pathaoClient(cctx.pathao, tokenStore(env.DB, "pathao")).stores();
  return r.ok ? json({ ok: true, stores: r.data.map((s) => ({ ...s, approved: true })) }) : error(502, "courier_failed", `Pathao: ${r.reason}`);
};
