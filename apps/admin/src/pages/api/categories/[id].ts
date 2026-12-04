import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { deleteCategory, getCategoryDeleteImpact, logActivity } from "@crossbow/core/db/admin";
import { error, json } from "@crossbow/core/http";
import { deleteCategoryInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";
import { failWith, intParam, parseBody } from "../../../lib/route.ts";

/** GET /api/categories/:id  What a delete would touch: products, landing cards, home row  (data.delete) */
export const GET: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "data.delete");
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  const impact = id ? await getCategoryDeleteImpact(env.DB, id) : null;
  if (!impact) return error(404, "not_found", "Category not found.");
  return json({ ok: true, impact });
};

/**
 * DELETE /api/categories/:id  { moveTo?, confirmName }  (data.delete, sysadmin only)
 * Moves its products, removes its cards and home row entry, deletes it (one batch, logged
 * category.delete), then removes every cover image it ever had from R2 (categories/<id>/…).
 */
export const DELETE: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "data.delete");
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  if (!id) return error(404, "not_found", "Category not found.");
  const body = await parseBody(ctx.request, deleteCategoryInput, 1_024);
  if (!body.ok) return body.response;
  const r = await deleteCategory(env.DB, id, body.data, admin);
  if (!r.ok) {
    return failWith(
      {
        not_found: [404, "Category not found."],
        name_mismatch: [400, "Type the category name exactly to confirm."],
        needs_target: [409, "This category has products. Choose a category to move them to."],
        bad_target: [400, "Choose another, existing category for its products."],
      },
      r.error,
    );
  }

  // Card images live under categories/<id>/ (uploads that were later detached too). R2 list pages are ≤ 1000 keys.
  const prefix = `categories/${id}/`;
  let removed = 0;
  let cursor: string | undefined;
  do {
    const page = await env.MEDIA.list({ prefix, cursor });
    if (page.objects.length) await env.MEDIA.delete(page.objects.map((o) => o.key));
    removed += page.objects.length;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  if (removed) await logActivity(env.DB, admin, { action: "media.delete", target: `media:${prefix}`, after: { files: removed } });

  return json({ ok: true, moved: r.moved });
};
