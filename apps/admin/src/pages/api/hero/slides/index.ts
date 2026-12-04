import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { createHeroSlide } from "@crossbow/core/db/admin";
import { error, fieldErrors, json, readJson } from "@crossbow/core/http";
import { heroSlideInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../../lib/auth.ts";
import { TOO_MANY_ACTIVE as TOO_MANY } from "../../../../lib/hero.ts";

/** POST /api/hero/slides  { desktopImageKey, mobileImageKey, link, alt, active, startsAt?, endsAt? }  (settings.edit). Logged. */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "settings.edit");
  if (admin instanceof Response) return admin;
  const body = await readJson(ctx.request);
  if (!body.ok) return body.response;
  const parsed = heroSlideInput.safeParse(body.data);
  if (!parsed.success) return error(400, "invalid_input", "Check the slide", { fields: fieldErrors(parsed.error) });
  const result = await createHeroSlide(env.DB, parsed.data, admin);
  if (!result.ok) return error(409, result.error, TOO_MANY);
  return json({ ok: true, slide: result.slide });
};
