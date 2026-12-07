import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { reorderNavItems } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { navOrderInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";
import { NAV_ERRORS } from "../../../lib/collections-errors.ts";
import { failWith, parseBody } from "../../../lib/route.ts";

/** POST /api/nav/order  { ids }  Every item id in the new order.  (navigation.manage) */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "navigation.manage");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, navOrderInput, 4_096);
  if (!body.ok) return body.response;
  const r = await reorderNavItems(env.DB, body.data.ids, admin);
  return r.ok ? json({ ok: true }) : failWith(NAV_ERRORS, r.error);
};
