import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { createHomeSection } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { homeSectionInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";
import { HOME_SECTION_ERRORS } from "../../../lib/home-sections.ts";
import { failWith, parseBody } from "../../../lib/route.ts";

/** POST /api/home-sections  a custom section (type, title, subtitle, visible, dates, config)  (settings.edit). Logged home.create. */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "settings.edit");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, homeSectionInput);
  if (!body.ok) return body.response;
  const r = await createHomeSection(env.DB, body.data, admin);
  return r.ok ? json({ ok: true, id: r.section.id }) : failWith(HOME_SECTION_ERRORS, r.error);
};
