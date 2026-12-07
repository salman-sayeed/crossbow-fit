import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { logActivity } from "@crossbow/core/db/admin";
import { error, json, readJson } from "@crossbow/core/http";
import { MAX_RESIZED_BYTES, MEDIA_SCOPES, MEDIA_WIDTHS, type MediaScope, isMediaKey, mediaFileKey } from "@crossbow/core/media";
import type { Permission } from "@crossbow/core/permissions";
import { requirePermission } from "../../../lib/auth.ts";

const SCOPE_PERMISSION: Record<MediaScope, Permission> = {
  products: "products.edit",
  categories: "products.edit",
  "size-charts": "products.edit",
  hero: "settings.edit",
  collections: "collections.manage",
};

/** WebP files start with "RIFF....WEBP". The browser does the resizing; we only check what arrives. */
async function isWebp(file: File): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const ascii = (from: number, to: number) => String.fromCharCode(...head.slice(from, to));
  return head.length === 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP";
}

/**
 * POST /api/media  multipart: scope, owner (id, or "home" for hero), w400, w800, w1200 (WebP, resized in the browser).
 * Stores <scope>/<owner>/<uuid>-<w>.webp and returns the base key <scope>/<owner>/<uuid>.webp.
 * Multipart is the one non-JSON API; the Origin check in middleware still applies.
 */
export const POST: APIRoute = async (ctx) => {
  if (!ctx.request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data")) {
    return error(415, "bad_content_type", "Send multipart/form-data");
  }
  if (Number(ctx.request.headers.get("content-length") ?? 0) > MAX_RESIZED_BYTES * 3 + 10_000) {
    return error(413, "too_large", "Image is too large.");
  }
  let form: FormData;
  try {
    form = await ctx.request.formData();
  } catch {
    return error(400, "bad_form", "Invalid upload.");
  }
  const scope = String(form.get("scope") ?? "") as MediaScope;
  if (!MEDIA_SCOPES.includes(scope)) return error(400, "bad_scope", "Unknown image type.");
  const admin = requirePermission(ctx, SCOPE_PERMISSION[scope]);
  if (admin instanceof Response) return admin;

  const owner = scope === "hero" ? "home" : String(form.get("owner") ?? "");
  if (!/^[1-9]\d{0,9}$|^home$/.test(owner)) return error(400, "bad_owner", "Save first, then add images.");

  const files: [number, File][] = [];
  for (const w of MEDIA_WIDTHS) {
    const f = form.get(`w${w}`);
    if (!(f instanceof File) || f.size === 0 || f.size > MAX_RESIZED_BYTES || !(await isWebp(f))) {
      return error(400, "bad_image", "Upload failed: the resized image is missing or not WebP. Try Chrome, Edge or Firefox.");
    }
    files.push([w, f]);
  }

  const key = `${scope}/${owner}/${crypto.randomUUID()}.webp`;
  await Promise.all(
    files.map(([w, f]) =>
      env.MEDIA.put(mediaFileKey(key, w as (typeof MEDIA_WIDTHS)[number]), f.stream(), {
        httpMetadata: { contentType: "image/webp", cacheControl: "public, max-age=31536000, immutable" },
        customMetadata: { by: String(admin.id) },
      }),
    ),
  );
  await logActivity(env.DB, admin, { action: "media.upload", target: `media:${key}` });
  return json({ ok: true, key }, 201);
};

/** DELETE /api/media  { key }  Removes the files from R2. Sysadmin only (data.delete); everyone else just detaches. */
export const DELETE: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "data.delete");
  if (admin instanceof Response) return admin;
  const body = await readJson(ctx.request, 1_024);
  if (!body.ok) return body.response;
  const key = String((body.data as { key?: unknown })?.key ?? "");
  if (!isMediaKey(key)) return error(400, "bad_key", "Not an uploaded image.");
  await env.MEDIA.delete(MEDIA_WIDTHS.map((w) => mediaFileKey(key, w)));
  await logActivity(env.DB, admin, { action: "media.delete", target: `media:${key}` });
  return json({ ok: true });
};
