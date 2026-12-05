import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { previewBooking } from "@crossbow/core/couriers";
import { error, json } from "@crossbow/core/http";
import { can } from "@crossbow/core/permissions";
import { maskPhone } from "@crossbow/core/utils/phone";
import { courierPreviewInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../../../lib/auth.ts";
import { courierContext } from "../../../../../lib/couriers.ts";
import { parseBody } from "../../../../../lib/route.ts";

/** POST /api/orders/:no/courier/preview  { provider }  (orders.update). Reads only: nothing is booked here. */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "orders.update");
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, courierPreviewInput, 128);
  if (!body.ok) return body.response;
  const r = await previewBooking(env.DB, courierContext(), ctx.params.orderNo ?? "", body.data.provider);
  if ("ok" in r) return error(404, "not_found", r.reason);
  return json({ ok: true, preview: can(admin, "orders.view_contact") ? r : { ...r, phone: maskPhone(r.phone) } });
};
