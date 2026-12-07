import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { createNavItem } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { navItemInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";
import { NAV_ERRORS } from "../../../lib/collections-errors.ts";
import { failWith, parseBody } from "../../../lib/route.ts";

/** POST /api/nav  NavItemInput  New menu item, added last.  (navigation.manage) */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "navigation.manage");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, navItemInput, 4_096);
  if (!body.ok) return body.response;
  const r = await createNavItem(env.DB, body.data, admin);
  return r.ok ? json({ ok: true, id: r.id }, 201) : failWith(NAV_ERRORS, r.error);
};
