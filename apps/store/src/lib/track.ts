import { env } from "cloudflare:workers";
import { trackOrderInput } from "@crossbow/core/schema";
import { type TrackedOrder, getOrderForTracking } from "@crossbow/core/db/store";
import { clientIp, underLimit } from "./http.ts";

export type TrackResult =
  | { ok: true; order: TrackedOrder }
  | { ok: false; error: "rate_limited" | "invalid_input" | "not_found" };

/** Shared by POST /api/track and the no-JS form on /track. Same rate limit for both. */
export async function trackOrder(request: Request, input: unknown): Promise<TrackResult> {
  if (!(await underLimit(env.TRACK_LIMITER, `track:${clientIp(request)}`))) return { ok: false, error: "rate_limited" };
  const parsed = trackOrderInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  const order = await getOrderForTracking(env.DB, parsed.data.orderNo, parsed.data.phone);
  // Same answer for "no such order" and "wrong phone", so numbers can't be probed.
  return order ? { ok: true, order } : { ok: false, error: "not_found" };
}
