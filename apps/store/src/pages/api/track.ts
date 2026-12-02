import type { APIRoute } from "astro";
import { error, json, readJson, tooManyRequests } from "../../lib/http.ts";
import { trackOrder } from "../../lib/track.ts";

/** POST /api/track  { orderNo, phone } — both must match. */
export const POST: APIRoute = async ({ request }) => {
  const body = await readJson(request, 1_024);
  if (!body.ok) return body.response;
  const result = await trackOrder(request, body.data);
  if (result.ok) return json({ ok: true, order: result.order });
  if (result.error === "rate_limited") return tooManyRequests();
  if (result.error === "invalid_input") return error(400, "invalid_input", "Enter your order number and phone number.");
  return error(404, "not_found", "No order found with that order number and phone number.");
};
