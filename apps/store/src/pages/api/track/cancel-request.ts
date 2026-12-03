import type { APIRoute } from "astro";
import { error, json, readJson } from "../../../lib/http.ts";
import { TRACK_MESSAGES, TRACK_STATUS, requestOrderCancellation } from "../../../lib/track.ts";

/**
 * POST /api/track/cancel-request  { orderNo, phone, reason?, note?, turnstileToken }
 * reason: mistake | wrong_item | found_cheaper | too_slow | other.
 * Records a request for the team; the order status does not change.
 * Errors: not_found (same message as /api/track), not_allowed (shipped or later,
 * cancelled…), already_requested.
 */
export const POST: APIRoute = async ({ request }) => {
  const body = await readJson(request, 4_096);
  if (!body.ok) return body.response;
  const result = await requestOrderCancellation(request, body.data);
  if (result.ok) return json({ ok: true });
  return error(TRACK_STATUS[result.error], result.error, TRACK_MESSAGES[result.error]);
};
