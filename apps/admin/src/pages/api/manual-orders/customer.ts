import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { getCustomerHistory, getLastOrderContact } from "@crossbow/core/db/admin";
import { error, json } from "@crossbow/core/http";
import { can } from "@crossbow/core/permissions";
import { normalizeBdPhone } from "@crossbow/core/utils/phone";
import { requirePermission } from "../../../lib/auth.ts";

/**
 * GET /api/manual-orders/customer?phone=017…  (orders.create)
 * Last order's name/email/address for the prefill; order history only with customers.check.
 */
export const GET: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "orders.create");
  if (admin instanceof Response) return admin;
  const phone = normalizeBdPhone(ctx.url.searchParams.get("phone") ?? "");
  if (!phone) return error(400, "invalid_phone", "Enter a valid Bangladesh mobile number.");
  const [last, history] = await Promise.all([
    getLastOrderContact(env.DB, phone),
    can(admin, "customers.check") ? getCustomerHistory(env.DB, phone) : null,
  ]);
  return json({ ok: true, phone, last, history });
};
