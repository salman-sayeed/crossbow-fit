import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { MEDIA_FILE_RE } from "@crossbow/core/media";

// Previews in the admin (same R2 bucket as the store). Behind the admin login like every page.
// Dev seed images ("dev/…") are static files of the store app.
export const GET: APIRoute = async ({ params, redirect }) => {
  const key = params.key ?? "";
  if (key.startsWith("dev/") && /^dev\/[a-z0-9-]+\.webp$/.test(key)) {
    return redirect(`${env.STORE_URL ?? "https://crossbowfit.studio"}/images/${key}`, 302);
  }
  if (!MEDIA_FILE_RE.test(key)) return new Response("Not found", { status: 404 });
  const object = await env.MEDIA.get(key);
  if (!object) return new Response("Not found", { status: 404 });
  return new Response(object.body, { headers: { "content-type": "image/webp", "cache-control": "private, max-age=86400" } });
};
