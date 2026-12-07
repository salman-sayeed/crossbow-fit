import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { savePushSubscription } from "@crossbow/core/db/admin";
import { error, json } from "@crossbow/core/http";
import { pushSubscriptionInput } from "@crossbow/core/schema";
import { parseBody } from "../../../../lib/route.ts";

/** POST /api/push/subscriptions  { endpoint, keys: { p256dh, auth }, label }  Any admin, for themselves. Logged push.subscribe. */
export const POST: APIRoute = async (ctx) => {
  const me = ctx.locals.admin;
  if (!me) return error(401, "unauthorized", "Please log in.");
  const body = await parseBody(ctx.request, pushSubscriptionInput, 4096);
  if (!body.ok) return body.response;
  const { endpoint, keys, label } = body.data;
  const r = await savePushSubscription(env.DB, me, { endpoint, p256dh: keys.p256dh, auth: keys.auth, label });
  return json({ ok: true, id: r.id });
};
