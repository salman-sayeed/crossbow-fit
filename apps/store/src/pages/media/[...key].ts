import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { MEDIA_FILE_RE } from "@crossbow/core/media";

// Uploaded images from R2. Keys are immutable (a new upload gets a new uuid), so cache forever.
export const GET: APIRoute = async ({ params, request }) => {
  const key = params.key ?? "";
  if (!MEDIA_FILE_RE.test(key)) return new Response("Not found", { status: 404 });
  const object = await env.MEDIA.get(key, { onlyIf: request.headers });
  if (!object) return new Response("Not found", { status: 404, headers: { "cache-control": "public, max-age=300" } });
  const headers = new Headers({
    "content-type": "image/webp",
    "cache-control": "public, max-age=31536000, immutable",
    etag: object.httpEtag,
    "x-content-type-options": "nosniff",
  });
  // onlyIf matched (If-None-Match): body is absent.
  if (!("body" in object) || !object.body) return new Response(null, { status: 304, headers });
  return new Response(object.body, { headers });
};
