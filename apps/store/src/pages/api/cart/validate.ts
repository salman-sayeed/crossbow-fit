import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { cartValidateInput } from "@crossbow/core/schema";
import { getSettings, validateCart } from "@crossbow/core/db/store";
import { clientIp, error, fieldErrors, json, readJson, tooManyRequests, underLimit } from "../../../lib/http.ts";

/**
 * POST /api/cart/validate  { items: [{ sku, qty, price? }] }
 * Current name, image, price and stock per line, with flags:
 * unavailable (sold out / gone), priceChanged (vs `price` sent), qtyReduced (capped at stock).
 */
export const POST: APIRoute = async ({ request }) => {
  if (!(await underLimit(env.CART_LIMITER, `cart:${clientIp(request)}`))) return tooManyRequests();
  const body = await readJson(request);
  if (!body.ok) return body.response;
  const parsed = cartValidateInput.safeParse(body.data);
  if (!parsed.success) return error(400, "invalid_input", "Invalid cart", { fields: fieldErrors(parsed.error) });

  const { currency } = await getSettings(env.DB);
  const lines = await validateCart(env.DB, parsed.data.items, currency);
  return json({ ok: true, currency, lines });
};
