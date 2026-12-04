import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { markCodCollected } from "@crossbow/core/db/admin";
import { error, json } from "@crossbow/core/http";
import { requirePermission } from "../../../../lib/auth.ts";

const ERRORS = {
  not_found: [404, "Order not found."],
  not_allowed: [409, "Nothing to collect on this order (not shipped yet, nothing due, or already collected)."],
  conflict: [409, "Someone else changed this order just now. Reload and try again."],
} as const;

/** POST /api/orders/CBF-7K2Q/cod-collected  (payments.cod_collect) */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "payments.cod_collect");
  if (admin instanceof Response) return admin;
  const result = await markCodCollected(env.DB, ctx.params.orderNo ?? "", admin);
  if (!result.ok) {
    const [status, message] = ERRORS[result.error];
    return error(status, result.error, message);
  }
  return json({ ok: true });
};
