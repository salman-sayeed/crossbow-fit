import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { setDefaultCourier } from "@crossbow/core/db/admin";
import { error, json } from "@crossbow/core/http";
import { defaultCourierInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";
import { configuredProviders, courierContext } from "../../../lib/couriers.ts";
import { parseBody } from "../../../lib/route.ts";

/** POST /api/integrations/default  { provider | null }  (integrations.manage). Logged integration.default. */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "integrations.manage");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, defaultCourierInput, 128);
  if (!body.ok) return body.response;
  if (body.data.provider && !configuredProviders(courierContext()).includes(body.data.provider)) return error(400, "not_configured", "That courier has no API keys set.");
  await setDefaultCourier(env.DB, admin, body.data.provider);
  return json({ ok: true });
};
