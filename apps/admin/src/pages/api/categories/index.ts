import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { upsertCategory } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { categoryInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";
import { failWith, parseBody } from "../../../lib/route.ts";

/** POST /api/categories  { id?, name, slug, sortOrder, active, homeImageKey? }  create or update  (products.edit) */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "products.edit");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, categoryInput, 2_048);
  if (!body.ok) return body.response;
  const r = await upsertCategory(env.DB, body.data, admin);
  return r.ok
    ? json({ ok: true, category: r.category })
    : failWith({ not_found: [404, "Category not found."], slug_taken: [409, "Another category uses this slug."] }, r.error);
};
