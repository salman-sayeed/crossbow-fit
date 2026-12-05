import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { handleCourierWebhook } from "@crossbow/core/couriers";
import { courierContext } from "../../../../lib/couriers.ts";

/**
 * POST /api/courier/steadfast/webhook: Steadfast status updates. Public (middleware WEBHOOK_PATHS; exclude from
 * Cloudflare Access). Authenticated by "Authorization: Bearer <STEADFAST_WEBHOOK_TOKEN>". Each event is stored once.
 */
export const POST: APIRoute = async ({ request }) => {
  let body: unknown = null;
  try {
    const text = await request.text();
    if (text.length > 32_768) return new Response(null, { status: 413 });
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  const r = await handleCourierWebhook(env.DB, courierContext(), "steadfast", request.headers, body);
  const ok = r.status < 300;
  // Steadfast expects 200 + { status: "success" }.
  return new Response(JSON.stringify(ok ? { status: "success", message: "Webhook received successfully." } : { status: "error" }), {
    status: ok ? 200 : r.status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
};
