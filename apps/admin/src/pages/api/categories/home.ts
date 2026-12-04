import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { setHomeCategories } from "@crossbow/core/db/admin";
import { error, fieldErrors, json, readJson } from "@crossbow/core/http";
import { homeCategoriesInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";

/**
 * POST /api/categories/home  { categories: [{ categoryId, showOnHome, homeSortOrder }, …] }  (settings.edit)
 * Home page "Shop by category" row. Logged as category.home.
 */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "settings.edit");
  if (admin instanceof Response) return admin;
  const body = await readJson(ctx.request, 32_768);
  if (!body.ok) return body.response;
  const parsed = homeCategoriesInput.safeParse(body.data);
  if (!parsed.success) return error(400, "invalid_input", "Check the categories", { fields: fieldErrors(parsed.error) });
  const result = await setHomeCategories(env.DB, parsed.data, admin);
  if (!result.ok) return error(404, result.error, "One of the categories doesn't exist any more. Reload the page.");
  return json({ ok: true });
};
