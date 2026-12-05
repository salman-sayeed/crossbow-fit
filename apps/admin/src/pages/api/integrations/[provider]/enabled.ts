import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { setIntegrationEnabled } from "@crossbow/core/db/admin";
import { error, json } from "@crossbow/core/http";
import { courierProviderSchema, integrationEnabledInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../../lib/auth.ts";
import { parseBody } from "../../../../lib/route.ts";

/** POST /api/integrations/:provider/enabled  { enabled }  (integrations.manage). Logged integration.enable / integration.disable. */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "integrations.manage");
  if (admin instanceof Response) return admin;
  const p = courierProviderSchema.safeParse(ctx.params.provider);
  if (!p.success) return error(404, "not_found", "Unknown courier.");
  const body = await parseBody(ctx.request, integrationEnabledInput, 128);
  if (!body.ok) return body.response;
  await setIntegrationEnabled(env.DB, admin, p.data, body.data.enabled);
  return json({ ok: true });
};
