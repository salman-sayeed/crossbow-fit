import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { quoteManualOrder } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { manualOrderInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../lib/auth.ts";
import { manualOrderError, overrideRefused } from "../../../lib/manual-orders.ts";
import { parseBody } from "../../../lib/route.ts";

// Only what changes the totals; the rest of the form may still be empty.
const quoteInput = z.object({
  items: manualOrderInput.shape.items,
  address: manualOrderInput.shape.address.pick({ district: true, zone: true }),
  deliveryCharge: manualOrderInput.shape.deliveryCharge,
  couponCode: manualOrderInput.shape.couponCode,
  payment: z.object({ status: z.enum(["unpaid", "verified"]).optional(), amountPaid: z.number().int().min(0).max(10_000_000).optional() }).optional(),
});

/** POST /api/manual-orders/quote  (orders.create): live totals for the New order page. Nothing is written. */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "orders.create");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, quoteInput, 8_192);
  if (!body.ok) return body.response;
  const refused = overrideRefused(admin, body.data);
  if (refused) return refused;
  const r = await quoteManualOrder(env.DB, body.data);
  return r.ok ? json(r) : manualOrderError(r);
};
