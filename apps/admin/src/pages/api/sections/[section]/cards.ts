import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { setSectionCards } from "@crossbow/core/db/admin";
import { error, fieldErrors, json, readJson } from "@crossbow/core/http";
import { sectionCardsInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../../lib/auth.ts";

/**
 * POST /api/sections/men/cards  { cards: [{ categoryId, imageKey? }, …] }  (products.edit)
 * Replaces the landing page's card list (order = array order). Logged.
 */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "products.edit");
  if (admin instanceof Response) return admin;

  const body = await readJson(ctx.request, 16_384);
  if (!body.ok) return body.response;
  const cards = (body.data as { cards?: unknown } | null)?.cards;
  const parsed = sectionCardsInput.safeParse({ section: ctx.params.section, cards });
  if (!parsed.success) return error(400, "invalid_input", "Check the cards", { fields: fieldErrors(parsed.error) });

  const result = await setSectionCards(env.DB, parsed.data, admin);
  if (!result.ok) return error(404, result.error, "One of the categories doesn't exist any more. Reload the page.");
  return json({ ok: true, count: result.count });
};
