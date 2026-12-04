import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { reorderCategories } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { categoryOrderInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";
import { parseBody } from "../../../lib/route.ts";

/** POST /api/categories/order  { ids }  sort_order = position  (products.edit) */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "products.edit");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, categoryOrderInput, 8_192);
  if (!body.ok) return body.response;
  return json(await reorderCategories(env.DB, body.data, admin));
};
