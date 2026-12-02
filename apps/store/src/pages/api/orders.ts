import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { checkoutInput } from "@crossbow/core/schema";
import { type CreateOrderError, createOrder } from "@crossbow/core/db/store";
import { clientIp, error, fieldErrors, json, readJson, tooManyRequests, underLimit } from "../../lib/http.ts";

const MESSAGES: Record<CreateOrderError, [status: number, message: string]> = {
  store_closed: [503, "We are not taking orders right now."],
  blocked: [403, "We couldn't place this order online. Please call us."],
  unavailable: [409, "Some items are no longer available."],
  insufficient_stock: [409, "Some items don't have enough stock."],
  payment_method_unavailable: [400, "This payment method isn't available right now."],
  amount_exceeds_total: [400, "The amount sent is more than the order total."],
  duplicate_trx: [409, "This transaction ID has already been used."],
};

/**
 * POST /api/orders
 * Body: checkout form (no prices). Prices, delivery and totals come from the database.
 */
export const POST: APIRoute = async ({ request }) => {
  if (!(await underLimit(env.ORDER_LIMITER, `order:${clientIp(request)}`))) return tooManyRequests();

  const body = await readJson(request);
  if (!body.ok) return body.response;

  const parsed = checkoutInput.safeParse(body.data);
  if (!parsed.success) {
    return error(400, "invalid_input", "Please check the highlighted fields.", { fields: fieldErrors(parsed.error) });
  }

  const result = await createOrder(env.DB, parsed.data);
  if (!result.ok) {
    const [status, message] = MESSAGES[result.error];
    return error(status, result.error, message, result.skus ? { skus: result.skus } : {});
  }
  return json({ ok: true, orderNo: result.orderNo, total: result.total, codAmount: result.codAmount, currency: result.currency }, 201);
};
