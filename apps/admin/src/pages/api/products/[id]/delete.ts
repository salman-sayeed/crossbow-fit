import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { deleteProduct, logActivity } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { deleteProductInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../../lib/auth.ts";
import { failWith, intParam, parseBody } from "../../../../lib/route.ts";

/**
 * POST /api/products/:id/delete  { confirmName }  (data.delete, sysadmin only)
 * Permanently deletes a product nobody has ordered (variants, search terms; one
 * batch, logged product.delete), then removes its images from R2 (products/<id>/).
 * (DELETE /api/products/:id is the everyday archive.)
 */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "data.delete");
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  const body = await parseBody(ctx.request, deleteProductInput, 1_024);
  if (!body.ok) return body.response;
  const r = id ? await deleteProduct(env.DB, id, body.data, admin) : ({ ok: false, error: "not_found" } as const);
  if (!r.ok) {
    return failWith(
      {
        not_found: [404, "Product not found."],
        name_mismatch: [400, "Type the product name exactly to confirm."],
        has_orders: [409, "This product is in orders, so it can't be deleted. Archive it instead."],
      },
      r.error,
    );
  }

  // Every image ever uploaded for it (detached ones too). R2 list pages are ≤ 1000 keys.
  const prefix = `products/${id}/`;
  let removed = 0;
  let cursor: string | undefined;
  do {
    const page = await env.MEDIA.list({ prefix, cursor });
    if (page.objects.length) await env.MEDIA.delete(page.objects.map((o) => o.key));
    removed += page.objects.length;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  if (removed) await logActivity(env.DB, admin, { action: "media.delete", target: `media:${prefix}`, after: { files: removed } });

  return json({ ok: true });
};
