import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { createManualOrder } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { notifyManualOrder } from "@crossbow/core/push";
import { manualOrderInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";
import { manualOrderError, overrideRefused } from "../../../lib/manual-orders.ts";
import { pushInBackground } from "../../../lib/push.ts";
import { parseBody } from "../../../lib/route.ts";

/**
 * POST /api/manual-orders  (orders.create; price/delivery overrides need orders.edit)
 * Admin → New order. Priced by the same server code as checkout. The same
 * idempotencyKey + phone returns the same order (200) instead of a duplicate.
 * "New order" push goes to everyone else, not to the creator.
 */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "orders.create");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, manualOrderInput, 16_384);
  if (!body.ok) return body.response;
  const refused = overrideRefused(admin, body.data);
  if (refused) return refused;

  const r = await createManualOrder(env.DB, body.data, admin);
  if (!r.ok) return manualOrderError(r);
  if (!r.existing) pushInBackground((cfg) => notifyManualOrder(env.DB, cfg, r.orderNo, admin.id));
  return json(r, r.existing ? 200 : 201);
};
