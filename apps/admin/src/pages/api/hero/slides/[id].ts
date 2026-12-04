import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { deleteHeroSlide, updateHeroSlide } from "@crossbow/core/db/admin";
import { error, fieldErrors, json, readJson } from "@crossbow/core/http";
import { heroSlideInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../../lib/auth.ts";
import { TOO_MANY_ACTIVE as TOO_MANY } from "../../../../lib/hero.ts";

const slideId = (raw: string | undefined) => (/^[1-9][0-9]{0,9}$/.test(raw ?? "") ? Number(raw) : null);

/** PUT /api/hero/slides/:id  (same body as POST)  (settings.edit). Logged. */
export const PUT: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "settings.edit");
  if (admin instanceof Response) return admin;
  const id = slideId(ctx.params.id);
  if (!id) return error(404, "not_found", "Slide not found");
  const body = await readJson(ctx.request);
  if (!body.ok) return body.response;
  const parsed = heroSlideInput.safeParse(body.data);
  if (!parsed.success) return error(400, "invalid_input", "Check the slide", { fields: fieldErrors(parsed.error) });
  const result = await updateHeroSlide(env.DB, id, parsed.data, admin);
  if (!result.ok) return result.error === "not_found" ? error(404, "not_found", "Slide not found. Reload the page.") : error(409, result.error, TOO_MANY);
  return json({ ok: true, slide: result.slide });
};

/** DELETE /api/hero/slides/:id  (settings.edit). Logged. */
export const DELETE: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "settings.edit");
  if (admin instanceof Response) return admin;
  const id = slideId(ctx.params.id);
  if (!id || !(await deleteHeroSlide(env.DB, id, admin)).ok) return error(404, "not_found", "Slide not found. Reload the page.");
  return json({ ok: true });
};
