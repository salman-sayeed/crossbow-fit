import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { testCourierConnection } from "@crossbow/core/couriers";
import { error, json } from "@crossbow/core/http";
import { courierProviderSchema } from "@crossbow/core/schema";
import { requirePermission } from "../../../../lib/auth.ts";
import { configuredProviders, courierContext } from "../../../../lib/couriers.ts";

/** POST /api/integrations/:provider/test  (integrations.manage). Calls the provider once, bypassing the breaker; success closes it. */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "integrations.manage");
  if (admin instanceof Response) return admin;
  const p = courierProviderSchema.safeParse(ctx.params.provider);
  const cctx = courierContext();
  if (!p.success || !configuredProviders(cctx).includes(p.data)) return error(404, "not_configured", "That courier has no API keys set.");
  const r = await testCourierConnection(env.DB, cctx, p.data);
  return r.ok ? json({ ok: true, detail: r.detail }) : error(502, "courier_failed", `Connection failed: ${r.reason}`);
};
