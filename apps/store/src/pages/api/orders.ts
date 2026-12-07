import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { checkoutInput } from "@crossbow/core/schema";
import { type CreateOrderError, createOrder, findOrderByIdempotencyKey } from "@crossbow/core/db/store";
import { DEFAULT_CURRENCY } from "@crossbow/core/constants";
import { couponMessage, stockMessage } from "../../lib/checkout.ts";
import { clientIp, error, fieldErrors, json, readJson, tooManyRequests, underLimit } from "../../lib/http.ts";
import { notifyAdmin } from "../../lib/notify-admin.ts";
import { verifyTurnstile } from "../../lib/turnstile.ts";

const MESSAGES: Record<Exclude<CreateOrderError, "unavailable" | "insufficient_stock" | "coupon_invalid">, [status: number, message: string]> = {
  store_closed: [503, "We are not taking orders right now."],
  blocked: [403, "Please contact us to place this order."],
  payment_method_unavailable: [400, "This payment method isn't available right now. Please choose another."],
  zone_required: [400, "Choose Dhaka city or outside the city."],
};

/**
 * POST /api/orders
 * Body: checkout form (no prices) + turnstileToken + `website` (honeypot, must be empty).
 * Prices, zone, delivery, coupon discount and totals all come from the database.
 * The same idempotencyKey returns the same order (200) instead of a duplicate.
 */
export const POST: APIRoute = async ({ request }) => {
  const ip = clientIp(request);
  if (!(await underLimit(env.ORDER_LIMITER, `order:${ip}`))) return tooManyRequests();

  const body = await readJson(request);
  if (!body.ok) return body.response;
  const raw = (body.data ?? {}) as { website?: unknown; turnstileToken?: unknown };

  // Honeypot: a hidden field people never fill. Bots get a plain failure.
  if (typeof raw.website === "string" && raw.website.trim() !== "") {
    return error(400, "invalid_input", "We couldn't place this order. Please try again.");
  }

  const parsed = checkoutInput.safeParse(body.data);
  if (!parsed.success) {
    return error(400, "invalid_input", "Please check the highlighted fields.", { fields: fieldErrors(parsed.error) });
  }
  const input = parsed.data;

  // A retried submit (network dropped after the order was saved) gets its order
  // back. Checked before Turnstile, because the first submit already used the token.
  const existing = await findOrderByIdempotencyKey(env.DB, input.idempotencyKey, input.customer.phone);
  if (existing) return json(existing, 200);

  const token = typeof raw.turnstileToken === "string" ? raw.turnstileToken : "";
  if (!(await verifyTurnstile(token, ip, input.idempotencyKey))) {
    return error(403, "turnstile_failed", "The security check didn't pass. Please try again.");
  }

  const result = await createOrder(env.DB, input);
  if (result.ok) {
    if (!result.existing) notifyAdmin({ kind: "order_placed", orderNo: result.orderNo });
    return json(result, result.existing ? 200 : 201);
  }

  switch (result.error) {
    case "unavailable":
    case "insufficient_stock":
      return error(409, result.error, stockMessage(result.lines ?? []), { lines: result.lines ?? [] });
    case "coupon_invalid": {
      const message = result.coupon && !result.coupon.ok ? couponMessage(result.coupon, DEFAULT_CURRENCY) : "This coupon can't be used.";
      return error(409, "coupon_invalid", message, { fields: { couponCode: message } });
    }
    case "zone_required": {
      const [status, message] = MESSAGES.zone_required;
      return error(status, "zone_required", message, { fields: { "address.zone": message } });
    }
    case "payment_method_unavailable": {
      const [status, message] = MESSAGES.payment_method_unavailable;
      return error(status, result.error, message, { fields: { "payment.method": message } });
    }
    default: {
      const [status, message] = MESSAGES[result.error];
      return error(status, result.error, message);
    }
  }
};
