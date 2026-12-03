import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { resolveCancelRequest } from "@crossbow/core/db/admin";
import { error, json, readJson } from "@crossbow/core/http";
import { requirePermission } from "../../../../lib/auth.ts";

const ERRORS = {
  not_found: [404, "Order not found."],
  not_pending: [409, "This order has no pending cancellation request."],
  conflict: [409, "Someone else handled this request just now. Reload and try again."],
} as const;

/**
 * POST /api/orders/CBF-7K2Q/resolve-cancel  {}  (orders.update)
 * Marks the customer's cancellation request as handled (state → resolved, by, at).
 * Does not cancel the order: do that with POST …/status { status: "cancelled" },
 * which puts stock and sold_count back.
 */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "orders.update");
  if (admin instanceof Response) return admin;
  // An empty JSON body, but still JSON: plain HTML forms from other sites can't send it.
  const body = await readJson(ctx.request, 256);
  if (!body.ok) return body.response;

  const result = await resolveCancelRequest(env.DB, ctx.params.orderNo ?? "", admin);
  if (!result.ok) {
    const [status, message] = ERRORS[result.error];
    return error(status, result.error, message);
  }
  return json({ ok: true });
};
