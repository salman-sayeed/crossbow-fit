import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { updateCoupon } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { couponPatch } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";
import { failWith, parseBody } from "../../../lib/route.ts";

const ERRORS = {
  not_found: [404, "Coupon not found."],
  invalid: [400, "Check the values (a percent coupon is at most 100, the limit can't go below times used)."],
} as const;

/** PUT /api/coupons/WELCOME10  CouponPatch (the code can't change)  (coupons.manage) */
export const PUT: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "coupons.manage");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, couponPatch, 4096);
  if (!body.ok) return body.response;
  const r = await updateCoupon(env.DB, String(ctx.params.code ?? "").slice(0, 40), body.data, admin);
  return r.ok ? json({ ok: true, code: r.coupon.code }) : failWith(ERRORS, r.error);
};
