import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { deletePushSubscription, deleteSession } from "@crossbow/core/db/admin";
import { SESSION_COOKIE, clearSessionCookie, sessionSecret } from "../lib/auth.ts";

/**
 * POST /logout (a form button in the layout). GET is not allowed, so links/images can't log you out.
 * The form also sends this device's push endpoint (if any): notifications stop on a device you logged out of.
 */
export const POST: APIRoute = async (ctx) => {
  const me = ctx.locals.admin;
  const form = await ctx.request.formData().catch(() => null);
  const endpoint = String(form?.get("push_endpoint") ?? "").slice(0, 1000);
  if (me && endpoint) await deletePushSubscription(env.DB, me, { endpoint });
  const token = ctx.cookies.get(SESSION_COOKIE)?.value;
  if (token) await deleteSession(env.DB, token, sessionSecret());
  clearSessionCookie(ctx);
  return ctx.redirect("/login", 303);
};
