import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { clientIp, error, json, underLimit } from "@crossbow/core/http";
import { sendTestPush } from "@crossbow/core/push";
import { pushConfig } from "../../../lib/push.ts";

/** POST /api/push/test  Sends a test notification to your own devices (waits for the result). */
export const POST: APIRoute = async (ctx) => {
  const me = ctx.locals.admin;
  if (!me) return error(401, "unauthorized", "Please log in.");
  const cfg = pushConfig();
  if (!cfg) return error(503, "push_not_configured", "Push isn't set up yet (VAPID keys missing).");
  if (!(await underLimit(env.LOGIN_LIMITER, `push-test:${me.id}:${clientIp(ctx.request)}`))) return error(429, "rate_limited", "Too many tests. Wait a minute.");
  const r = await sendTestPush(env.DB, cfg, me.id);
  return json({ ok: true, ...r });
};
