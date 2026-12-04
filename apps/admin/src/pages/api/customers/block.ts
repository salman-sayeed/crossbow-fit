import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { blockPhone, unblockPhone } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { blockPhoneInput, unblockPhoneInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";
import { failWith, parseBody } from "../../../lib/route.ts";

const ERRORS = {
  invalid_phone: [400, "Enter a valid Bangladesh mobile number."],
  already_blocked: [409, "That number is already blocked."],
  not_found: [404, "That number isn't blocked."],
} as const;

/** POST /api/customers/block  { phone, reason }  (customers.block). Logged customer.block. */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "customers.block");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, blockPhoneInput, 1024);
  if (!body.ok) return body.response;
  const r = await blockPhone(env.DB, admin, body.data.phone, body.data.reason);
  return r.ok ? json({ ok: true }, 201) : failWith(ERRORS, r.error);
};

/** DELETE /api/customers/block  { phone }  (customers.block). Logged customer.unblock. */
export const DELETE: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "customers.block");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, unblockPhoneInput, 512);
  if (!body.ok) return body.response;
  const r = await unblockPhone(env.DB, admin, body.data.phone);
  return r.ok ? json({ ok: true }) : failWith(ERRORS, r.error);
};
