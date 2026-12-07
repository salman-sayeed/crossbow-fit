import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { countCollectionFilter } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { collectionFilterQuery } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";

/** GET /api/collections/count?section=&categoryId=  Active products a filter collection would show now. (collections.manage) */
export const GET: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "collections.manage");
  if (admin instanceof Response) return admin;
  const q = collectionFilterQuery.parse(Object.fromEntries(ctx.url.searchParams));
  return json({ ok: true, count: q.section || q.categoryId ? await countCollectionFilter(env.DB, q) : 0 });
};
