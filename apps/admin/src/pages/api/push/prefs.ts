import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { setNotificationPrefs } from "@crossbow/core/db/admin";
import { error, json } from "@crossbow/core/http";
import { notificationPrefsInput } from "@crossbow/core/schema";
import { parseBody } from "../../../lib/route.ts";

/** POST /api/push/prefs  { order_new: bool, … }  Your own choices. Types you lack the permission for are never sent anyway. Logged push.prefs. */
export const POST: APIRoute = async (ctx) => {
  const me = ctx.locals.admin;
  if (!me) return error(401, "unauthorized", "Please log in.");
  const body = await parseBody(ctx.request, notificationPrefsInput, 1024);
  if (!body.ok) return body.response;
  await setNotificationPrefs(env.DB, me, body.data);
  return json({ ok: true });
};
