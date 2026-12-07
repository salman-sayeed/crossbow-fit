import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { createCollection } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { collectionInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";
import { COLLECTION_ERRORS } from "../../../lib/collections-errors.ts";
import { failWith, parseBody } from "../../../lib/route.ts";

/** POST /api/collections  CollectionInput  (collections.manage) */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "collections.manage");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, collectionInput, 32_768);
  if (!body.ok) return body.response;
  const r = await createCollection(env.DB, body.data, admin);
  return r.ok ? json({ ok: true, id: r.id }, 201) : failWith(COLLECTION_ERRORS, r.error);
};
