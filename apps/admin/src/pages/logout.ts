import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { deleteSession } from "@crossbow/core/db/admin";
import { SESSION_COOKIE, clearSessionCookie, sessionSecret } from "../lib/auth.ts";

/** POST /logout (a form button in the layout). GET is not allowed, so links/images can't log you out. */
export const POST: APIRoute = async (ctx) => {
  const token = ctx.cookies.get(SESSION_COOKIE)?.value;
  if (token) await deleteSession(env.DB, token, sessionSecret());
  clearSessionCookie(ctx);
  return ctx.redirect("/login", 303);
};
