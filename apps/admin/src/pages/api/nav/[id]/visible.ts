import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { setNavItemVisible } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { navVisibleInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../../lib/auth.ts";
import { NAV_ERRORS } from "../../../../lib/collections-errors.ts";
import { failWith, intParam, parseBody } from "../../../../lib/route.ts";

/** POST /api/nav/:id/visible  { visible }  Saves at once from the list toggle.  (navigation.manage) */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "navigation.manage");
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  const body = await parseBody(ctx.request, navVisibleInput, 256);
  if (!body.ok) return body.response;
  const r = id ? await setNavItemVisible(env.DB, id, body.data.visible, admin) : ({ ok: false, error: "not_found" } as const);
  return r.ok ? json({ ok: true }) : failWith(NAV_ERRORS, r.error);
};
