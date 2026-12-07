// Order tracking for POST /api/track, POST /api/track/cancel-request and the
// no-JS form on /track. All share TRACK_LIMITER (per IP), so the cancel
// endpoint can't be used to probe order numbers either.
// Order of checks: rate limit → input → Turnstile → database.

import { env } from "cloudflare:workers";
import { type CancelRequestInput, cancelRequestInput, trackOrderInput } from "@crossbow/core/schema";
import { type TrackedOrder, getOrderForTracking, requestCancellation } from "@crossbow/core/db/store";
import { clientIp, underLimit } from "./http.ts";
import { verifyTurnstile } from "./turnstile.ts";
import { notifyAdmin } from "./notify-admin.ts";

type CommonError = "rate_limited" | "invalid_input" | "turnstile_failed" | "not_found";

export type TrackResult = { ok: true; order: TrackedOrder } | { ok: false; error: CommonError };
export type CancelResult = { ok: true } | { ok: false; error: CommonError | "not_allowed" | "already_requested" };

/** Customer-facing text for every error. "not_found" is the same for a wrong order number and a wrong phone. */
export const TRACK_MESSAGES: Record<CommonError | "not_allowed" | "already_requested", string> = {
  rate_limited: "Too many tries. Please wait a minute and try again.",
  invalid_input: "Enter your order number and the phone number you ordered with.",
  turnstile_failed: "The security check didn't pass. Please try again.",
  not_found: "No order found with this order number and phone",
  not_allowed: "This order can't be cancelled online any more. Please message us.",
  already_requested: "Cancellation requested. Our team will contact you soon.",
};

export const TRACK_STATUS: Record<CommonError | "not_allowed" | "already_requested", number> = {
  rate_limited: 429,
  invalid_input: 400,
  turnstile_failed: 403,
  not_found: 404,
  not_allowed: 409,
  already_requested: 409,
};

async function guard<T extends { turnstileToken?: string | undefined }>(
  request: Request,
  input: unknown,
  schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } },
): Promise<{ ok: true; data: T } | { ok: false; error: CommonError }> {
  const ip = clientIp(request);
  if (!(await underLimit(env.TRACK_LIMITER, `track:${ip}`))) return { ok: false, error: "rate_limited" };
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  if (!(await verifyTurnstile(parsed.data.turnstileToken ?? "", ip))) return { ok: false, error: "turnstile_failed" };
  return { ok: true, data: parsed.data };
}

export async function trackOrder(request: Request, input: unknown): Promise<TrackResult> {
  const g = await guard(request, input, trackOrderInput);
  if (!g.ok) return g;
  const order = await getOrderForTracking(env.DB, g.data.orderNo, g.data.phone);
  return order ? { ok: true, order } : { ok: false, error: "not_found" };
}

export async function requestOrderCancellation(request: Request, input: unknown): Promise<CancelResult> {
  const g = await guard<CancelRequestInput>(request, input, cancelRequestInput);
  if (!g.ok) return g;
  const r = await requestCancellation(env.DB, g.data);
  if (r.ok) notifyAdmin({ kind: "cancel_requested", orderNo: g.data.orderNo });
  return r;
}
