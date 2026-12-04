import type { APIContext, AstroGlobal } from "astro";
import { env } from "cloudflare:workers";
import type { Admin } from "@crossbow/core/db/admin";
import { error } from "@crossbow/core/http";
import { type Permission, can } from "@crossbow/core/permissions";

export const SESSION_COOKIE = "cbf_admin_session";

/** Pages and routes that work without a session. Everything else needs one. */
const PUBLIC_PATHS = new Set(["/login", "/api/health"]);
export const isPublicPath = (path: string) => PUBLIC_PATHS.has(path.replace(/\/+$/, "") || "/");

export function sessionSecret(): string {
  const secret = env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("SESSION_SECRET is missing or shorter than 32 characters (see apps/admin/.env.example)");
  }
  return secret;
}

type CookieContext = Pick<APIContext, "cookies" | "url">;

export function setSessionCookie(ctx: CookieContext, token: string, expiresAt: string): void {
  ctx.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    // Safari refuses Secure cookies on http://localhost, so only relax it there.
    secure: !(ctx.url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(ctx.url.hostname)),
    sameSite: "lax",
    path: "/",
    expires: new Date(expiresAt),
  });
}

export function clearSessionCookie(ctx: CookieContext): void {
  ctx.cookies.delete(SESSION_COOKIE, { path: "/" });
}

/**
 * For every admin API route:
 *   const admin = requirePermission(ctx, "orders.view");
 *   if (admin instanceof Response) return admin;
 * The real check is here on the server; hidden buttons are only cosmetic.
 */
export function requirePermission(ctx: Pick<APIContext, "locals">, perm: Permission): Admin | Response {
  const admin = ctx.locals.admin;
  if (!admin) return error(401, "unauthorized", "Please log in.");
  if (!can(admin, perm)) return error(403, "forbidden", "You don't have permission to do this.");
  return admin;
}

/**
 * Same check for pages: `const admin = await requirePagePermission(Astro, "orders.view");`
 * No session → login. Missing permission → the 403 page (status 403).
 */
export async function requirePagePermission(
  astro: Pick<AstroGlobal, "locals" | "rewrite">,
  ...anyOf: Permission[]
): Promise<Admin | Response> {
  const admin = astro.locals.admin;
  if (!admin) return new Response(null, { status: 302, headers: { location: "/login" } });
  if (anyOf.length && !anyOf.some((p) => can(admin, p))) return astro.rewrite("/403");
  return admin;
}

/** API check for "any of these permissions". */
export function requireAnyPermission(ctx: Pick<APIContext, "locals">, ...anyOf: Permission[]): Admin | Response {
  const admin = ctx.locals.admin;
  if (!admin) return error(401, "unauthorized", "Please log in.");
  if (!anyOf.some((p) => can(admin, p))) return error(403, "forbidden", "You don't have permission to do this.");
  return admin;
}
