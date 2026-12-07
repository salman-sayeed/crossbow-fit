import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { setCollectionProducts } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { collectionProductsInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../../lib/auth.ts";
import { COLLECTION_ERRORS } from "../../../../lib/collections-errors.ts";
import { failWith, intParam, parseBody } from "../../../../lib/route.ts";

/** POST /api/collections/:id/products  { productIds }  The whole manual list in order.  (collections.manage) */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "collections.manage");
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  const body = await parseBody(ctx.request, collectionProductsInput, 8_192);
  if (!body.ok) return body.response;
  const r = id ? await setCollectionProducts(env.DB, id, body.data, admin) : ({ ok: false, error: "not_found" } as const);
  return r.ok ? json({ ok: true, count: r.count }) : failWith(COLLECTION_ERRORS, r.error);
};
