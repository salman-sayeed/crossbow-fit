import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { pingDb } from "@crossbow/core/db/store";

const headers = { "content-type": "application/json", "cache-control": "no-store" };

export const GET: APIRoute = async () => {
  try {
    await pingDb(env.DB);
    return new Response(JSON.stringify({ ok: true, db: "up" }), { headers });
  } catch (err) {
    // Details go to the Worker logs only, never to the client.
    console.error("health: database ping failed", err);
    return new Response(JSON.stringify({ ok: false, db: "down" }), { status: 503, headers });
  }
};
