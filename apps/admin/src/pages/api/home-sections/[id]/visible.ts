import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { setHomeSectionVisible } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { homeSectionVisibleInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../../lib/auth.ts";
import { HOME_SECTION_ERRORS } from "../../../../lib/home-sections.ts";
import { failWith, intParam, parseBody } from "../../../../lib/route.ts";

/** POST /api/home-sections/:id/visible  { visible }  (settings.edit). Logged home.visible. */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "settings.edit");
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  if (!id) return failWith(HOME_SECTION_ERRORS, "not_found");
  const body = await parseBody(ctx.request, homeSectionVisibleInput, 256);
  if (!body.ok) return body.response;
  const r = await setHomeSectionVisible(env.DB, id, body.data.visible, admin);
  return r.ok ? json({ ok: true }) : failWith(HOME_SECTION_ERRORS, "not_found");
};
