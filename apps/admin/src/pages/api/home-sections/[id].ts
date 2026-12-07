import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { deleteHomeSection, updateHomeSection } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { homeSectionInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";
import { HOME_SECTION_ERRORS } from "../../../lib/home-sections.ts";
import { failWith, intParam, parseBody } from "../../../lib/route.ts";

/** PUT /api/home-sections/:id  same body as POST (the type can't change)  (settings.edit). Logged home.update. */
export const PUT: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "settings.edit");
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  if (!id) return failWith(HOME_SECTION_ERRORS, "not_found");
  const body = await parseBody(ctx.request, homeSectionInput);
  if (!body.ok) return body.response;
  const r = await updateHomeSection(env.DB, id, body.data, admin);
  return r.ok ? json({ ok: true }) : failWith(HOME_SECTION_ERRORS, r.error);
};

/** DELETE /api/home-sections/:id  custom sections only  (settings.edit). Logged home.delete. */
export const DELETE: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "settings.edit");
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  if (!id) return failWith(HOME_SECTION_ERRORS, "not_found");
  const r = await deleteHomeSection(env.DB, id, admin);
  return r.ok ? json({ ok: true }) : failWith(HOME_SECTION_ERRORS, r.error);
};
