import { defineMiddleware } from "astro:middleware";
import { env } from "cloudflare:workers";
import { getSession } from "@crossbow/core/db/admin";
import { error } from "@crossbow/core/http";
import { SESSION_COOKIE, clearSessionCookie, isPublicPath, sessionSecret } from "./lib/auth.ts";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const PASSWORD_CHANGE_PATHS = new Set(["/account", "/api/account/password", "/logout"]);
// Courier webhooks: no session, no Origin (a server calls them). The route checks the courier's secret header itself.
export const WEBHOOK_PATHS = new Set(["/api/courier/carrybee/webhook", "/api/courier/steadfast/webhook"]);

export const onRequest = defineMiddleware(async (ctx, next) => {
  const { request, url, cookies, locals } = ctx;
  const isApi = url.pathname.startsWith("/api/");
  if (WEBHOOK_PATHS.has(url.pathname)) return next();

  // CSRF: writes must come from our own pages. (Plus sameSite=lax cookies and JSON-only APIs.)
  if (!SAFE_METHODS.has(request.method)) {
    // In production only ADMIN_ORIGIN may write (not a workers.dev copy). Local dev: same origin is enough.
    const origin = request.headers.get("origin");
    const local = ["localhost", "127.0.0.1"].includes(url.hostname);
    const allowed = origin === url.origin && (local || !env.ADMIN_ORIGIN || origin === env.ADMIN_ORIGIN);
    if (!allowed) {
      return isApi ? error(403, "bad_origin", "Cross-site request blocked.") : new Response("Cross-site request blocked.", { status: 403 });
    }
  }

  locals.admin = null;
  const token = cookies.get(SESSION_COOKIE)?.value;
  if (token) {
    const session = await getSession(env.DB, token, sessionSecret());
    if (session) locals.admin = session.admin;
    else clearSessionCookie(ctx); // expired, logged out elsewhere or disabled
  }

  if (!locals.admin && !isPublicPath(url.pathname)) {
    if (isApi) return error(401, "unauthorized", "Please log in.");
    const nextPath = url.pathname + url.search;
    return ctx.redirect(`/login${nextPath !== "/" ? `?next=${encodeURIComponent(nextPath)}` : ""}`, 302);
  }

  // A password someone else set (new member, reset): choose your own before anything else.
  if (locals.admin?.mustChangePassword && !PASSWORD_CHANGE_PATHS.has(url.pathname.replace(/\/+$/, ""))) {
    if (isApi) return error(403, "password_change_required", "Choose a new password first (My account).");
    return ctx.redirect("/account", 302);
  }

  const response = await next();
  // Admin pages are private: never cache, never index, never frame.
  response.headers.set("cache-control", "no-store");
  response.headers.set("x-robots-tag", "noindex, nofollow");
  response.headers.set("x-frame-options", "DENY");
  response.headers.set("referrer-policy", "same-origin");
  return response;
});
