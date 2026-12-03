import type { APIRoute } from "astro";
import { error, json, readJson } from "../../../lib/http.ts";
import { TRACK_MESSAGES, TRACK_STATUS, trackOrder } from "../../../lib/track.ts";

/**
 * POST /api/track  { orderNo, phone, turnstileToken }
 * Order number and phone must both match. A wrong order number and a wrong
 * phone get the same 404 message, so order numbers can't be probed.
 * Only customer-safe fields come back (see TrackedOrder in core).
 */
export const POST: APIRoute = async ({ request }) => {
  const body = await readJson(request, 4_096);
  if (!body.ok) return body.response;
  const result = await trackOrder(request, body.data);
  if (result.ok) return json({ ok: true, order: result.order });
  return error(TRACK_STATUS[result.error], result.error, TRACK_MESSAGES[result.error]);
};
