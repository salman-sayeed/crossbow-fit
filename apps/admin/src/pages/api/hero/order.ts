import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { reorderHeroSlides } from "@crossbow/core/db/admin";
import { error, fieldErrors, json, readJson } from "@crossbow/core/http";
import { heroOrderInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";

/** POST /api/hero/order  { ids: [every slide id, in the new order] }  (settings.edit). Logged. */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "settings.edit");
  if (admin instanceof Response) return admin;
  const body = await readJson(ctx.request);
  if (!body.ok) return body.response;
  const parsed = heroOrderInput.safeParse(body.data);
  if (!parsed.success) return error(400, "invalid_input", "Check the order", { fields: fieldErrors(parsed.error) });
  const result = await reorderHeroSlides(env.DB, parsed.data.ids, admin);
  if (!result.ok) return error(409, result.error, "The slides changed. Reload the page.");
  return json({ ok: true });
};
