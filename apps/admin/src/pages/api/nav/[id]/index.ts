import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { deleteNavItem, updateNavItem } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { navItemInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../../lib/auth.ts";
import { NAV_ERRORS } from "../../../../lib/collections-errors.ts";
import { failWith, intParam, parseBody } from "../../../../lib/route.ts";

/** PUT /api/nav/:id  NavItemInput  (navigation.manage) */
export const PUT: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "navigation.manage");
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  const body = await parseBody(ctx.request, navItemInput, 4_096);
  if (!body.ok) return body.response;
  const r = id ? await updateNavItem(env.DB, id, body.data, admin) : ({ ok: false, error: "not_found" } as const);
  return r.ok ? json({ ok: true, id }) : failWith(NAV_ERRORS, r.error);
};

/** DELETE /api/nav/:id  (navigation.manage) */
export const DELETE: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "navigation.manage");
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  const r = id ? await deleteNavItem(env.DB, id, admin) : ({ ok: false, error: "not_found" } as const);
  return r.ok ? json({ ok: true }) : failWith(NAV_ERRORS, r.error);
};
