import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { reorderHomeSections } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { homeSectionOrderInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";
import { HOME_SECTION_ERRORS } from "../../../lib/home-sections.ts";
import { failWith, parseBody } from "../../../lib/route.ts";

/** POST /api/home-sections/order  { ids }  every section but the hero, in the new order  (settings.edit). Logged home.reorder. */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "settings.edit");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, homeSectionOrderInput, 2_048);
  if (!body.ok) return body.response;
  const r = await reorderHomeSections(env.DB, body.data.ids, admin);
  return r.ok ? json({ ok: true }) : failWith(HOME_SECTION_ERRORS, r.error);
};
