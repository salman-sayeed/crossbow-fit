import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { updateSettings } from "@crossbow/core/db/admin";
import { error, fieldErrors, json, readJson } from "@crossbow/core/http";
import { heroSettingsInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";

/** POST /api/hero/settings  any of { heroInterval, heroSide, homeLayout, homeProducts, featuredDrop, brandStory }  (settings.edit). Logged as settings.homepage. */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "settings.edit");
  if (admin instanceof Response) return admin;
  const body = await readJson(ctx.request);
  if (!body.ok) return body.response;
  const parsed = heroSettingsInput.safeParse(body.data);
  if (!parsed.success) return error(400, "invalid_input", "Check the fields", { fields: fieldErrors(parsed.error) });
  await updateSettings(env.DB, parsed.data, admin, "settings.homepage");
  return json({ ok: true });
};
