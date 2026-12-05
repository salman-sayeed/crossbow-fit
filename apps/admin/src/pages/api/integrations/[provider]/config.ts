import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { setIntegrationConfig } from "@crossbow/core/db/admin";
import { error, json } from "@crossbow/core/http";
import { courierProviderSchema, integrationConfigInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../../lib/auth.ts";
import { parseBody } from "../../../../lib/route.ts";

/** POST /api/integrations/{carrybee,pathao}/config  { storeId }  (integrations.manage). Logged integration.config. */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "integrations.manage");
  if (admin instanceof Response) return admin;
  const p = courierProviderSchema.safeParse(ctx.params.provider);
  if (!p.success || (p.data !== "carrybee" && p.data !== "pathao")) return error(404, "not_found", "Nothing to configure for that courier.");
  const body = await parseBody(ctx.request, integrationConfigInput, 256);
  if (!body.ok) return body.response;
  await setIntegrationConfig(env.DB, admin, p.data, { storeId: body.data.storeId, ...(body.data.storeName ? { storeName: body.data.storeName } : {}) });
  return json({ ok: true });
};
