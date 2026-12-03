import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { couponCheckInput } from "@crossbow/core/schema";
import { getSettings, validateCouponForCart } from "@crossbow/core/db/store";
import { couponMessage } from "../../lib/checkout.ts";
import { clientIp, json, readJson, tooManyRequests, underLimit } from "../../lib/http.ts";

/**
 * POST /api/coupon  { code, items: [{ sku, qty }] }
 * → { ok: true, code, discount, subtotal } or { ok: false, reason, message }.
 * The subtotal is recalculated from the database. Placing the order checks the coupon again.
 */
export const POST: APIRoute = async ({ request }) => {
  if (!(await underLimit(env.CART_LIMITER, `cart:${clientIp(request)}`))) return tooManyRequests();
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = couponCheckInput.safeParse(body.data);
  if (!parsed.success) {
    return json({ ok: false, reason: "not_found", message: "This coupon code isn't valid." }, 200);
  }

  const { currency } = await getSettings(env.DB);
  const result = await validateCouponForCart(env.DB, parsed.data.code, parsed.data.items, currency);
  if (!result.ok) return json({ ok: false, reason: result.reason, message: couponMessage(result, currency) }, 200);
  return json({ ok: true, code: result.code, discount: result.discount, subtotal: result.subtotal, currency });
};
