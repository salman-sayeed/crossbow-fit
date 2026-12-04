import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { changeOwnPassword, createSession } from "@crossbow/core/db/admin";
import { clientIp, error, json, underLimit } from "@crossbow/core/http";
import { passwordChangeInput } from "@crossbow/core/schema";
import { sessionSecret, setSessionCookie } from "../../../lib/auth.ts";
import { parseBody } from "../../../lib/route.ts";

/**
 * POST /api/account/password  { current, next }  Any logged-in admin, own account only.
 * Ends every session of this admin (other devices) and starts a new one here.
 * Shares LOGIN_LIMITER so the current password can't be guessed here instead of at /login.
 */
export const POST: APIRoute = async (ctx) => {
  const me = ctx.locals.admin;
  if (!me) return error(401, "unauthorized", "Please log in.");
  if (!(await underLimit(env.LOGIN_LIMITER, `login:ip:${clientIp(ctx.request)}`))) return error(429, "rate_limited", "Too many tries. Wait a minute.");
  const body = await parseBody(ctx.request, passwordChangeInput, 1024);
  if (!body.ok) return body.response;
  const r = await changeOwnPassword(env.DB, me, body.data.current, body.data.next);
  if (!r.ok) return error(400, "wrong_password", "The current password is wrong.");
  const session = await createSession(env.DB, me.id, sessionSecret());
  setSessionCookie(ctx, session.token, session.expiresAt);
  return json({ ok: true });
};
