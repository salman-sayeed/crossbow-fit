import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { createCoupon } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { couponInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";
import { failWith, parseBody } from "../../../lib/route.ts";

const ERRORS = { code_taken: [409, "That code is already used by another coupon."] } as const;

/** POST /api/coupons  CouponInput  (coupons.manage) */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "coupons.manage");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, couponInput, 4096);
  if (!body.ok) return body.response;
  const r = await createCoupon(env.DB, body.data, admin);
  return r.ok ? json({ ok: true, code: r.coupon.code }, 201) : failWith(ERRORS, r.error);
};
