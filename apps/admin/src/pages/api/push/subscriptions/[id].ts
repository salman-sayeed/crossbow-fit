import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { deletePushSubscription } from "@crossbow/core/db/admin";
import { error, json } from "@crossbow/core/http";
import { intParam } from "../../../../lib/route.ts";

/** DELETE /api/push/subscriptions/:id  One of your own devices. Logged push.unsubscribe. */
export const DELETE: APIRoute = async (ctx) => {
  const me = ctx.locals.admin;
  if (!me) return error(401, "unauthorized", "Please log in.");
  const id = intParam(ctx.params.id);
  const r = id ? await deletePushSubscription(env.DB, me, { id }) : { ok: false as const };
  return r.ok ? json({ ok: true }) : error(404, "not_found", "That device isn't in your list.");
};
