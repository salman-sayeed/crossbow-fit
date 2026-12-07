import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { deleteCollection, getCollectionDeleteImpact, logActivity, updateCollection } from "@crossbow/core/db/admin";
import { error, json } from "@crossbow/core/http";
import { collectionInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../../lib/auth.ts";
import { COLLECTION_ERRORS } from "../../../../lib/collections-errors.ts";
import { failWith, intParam, parseBody } from "../../../../lib/route.ts";

/** GET /api/collections/:id  What a delete would touch (menu items, hero slides, banners).  (collections.manage) */
export const GET: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "collections.manage");
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  const impact = id ? await getCollectionDeleteImpact(env.DB, id) : null;
  return impact ? json({ ok: true, impact }) : error(404, "not_found", "Collection not found.");
};

/** PUT /api/collections/:id  CollectionInput  (collections.manage) */
export const PUT: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "collections.manage");
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  const body = await parseBody(ctx.request, collectionInput, 32_768);
  if (!body.ok) return body.response;
  const r = id ? await updateCollection(env.DB, id, body.data, admin) : ({ ok: false, error: "not_found" } as const);
  return r.ok ? json({ ok: true, id }) : failWith(COLLECTION_ERRORS, r.error);
};

/**
 * DELETE /api/collections/:id  (collections.manage)
 * One batch: menu items to it deleted, hero slides to it off, banner links → /shop, logged.
 * Then its cover files (collections/<id>/…) are removed from R2.
 */
export const DELETE: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "collections.manage");
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  const r = id ? await deleteCollection(env.DB, id, admin) : ({ ok: false, error: "not_found" } as const);
  if (!r.ok) return failWith(COLLECTION_ERRORS, r.error);

  const prefix = `collections/${id}/`;
  let removed = 0;
  let cursor: string | undefined;
  do {
    const page = await env.MEDIA.list({ prefix, cursor });
    if (page.objects.length) await env.MEDIA.delete(page.objects.map((o) => o.key));
    removed += page.objects.length;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  if (removed) await logActivity(env.DB, admin, { action: "media.delete", target: `media:${prefix}`, after: { files: removed } });
  return json({ ok: true, impact: r.impact });
};
