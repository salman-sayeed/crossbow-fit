import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { handleCourierWebhook } from "@crossbow/core/couriers";
import { courierContext } from "../../../../lib/couriers.ts";

const HEADER = "X-CB-Webhook-Integration-Header";

/**
 * POST /api/courier/carrybee/webhook: Carrybee status updates. Public (no session, no Origin: see middleware
 * WEBHOOK_PATHS; exclude it from Cloudflare Access). Authenticated by the secret header. Always 202 once accepted;
 * each event is stored once (courier_events), so Carrybee's retries are harmless.
 */
export const POST: APIRoute = async ({ request }) => {
  const ctx = courierContext();
  const len = Number(request.headers.get("content-length") ?? 0);
  if (len > 32_768) return new Response(null, { status: 413 });
  let body: unknown = null;
  try {
    const text = await request.text();
    if (text.length > 32_768) return new Response(null, { status: 413 });
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  const r = await handleCourierWebhook(env.DB, ctx, "carrybee", request.headers, body);
  const headers = new Headers({ "content-type": "application/json", "cache-control": "no-store" });
  // Carrybee checks this header on the reply: the integration id from its Webhook page (else the secret back).
  const echo = ctx.carrybee?.webhookIntegrationId ?? ctx.carrybee?.webhookSecret;
  if (r.echo && echo) headers.set(HEADER, echo);
  return new Response(JSON.stringify(r.body), { status: r.status, headers });
};
