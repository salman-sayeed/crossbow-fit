import type { APIRoute } from "astro";
import { carrybeeClient } from "@crossbow/core/couriers";
import { error, json } from "@crossbow/core/http";
import { requirePermission } from "../../../../lib/auth.ts";
import { courierContext } from "../../../../lib/couriers.ts";
import { intParam } from "../../../../lib/route.ts";

/** GET /api/courier/carrybee/locations[?city=14[&zone=286]]: cities, a city's zones, or a zone's areas (orders.update). */
export const GET: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "orders.update");
  if (admin instanceof Response) return admin;
  const cctx = courierContext();
  if (!cctx.carrybee) return error(404, "not_configured", "Carrybee has no API keys set.");
  const api = carrybeeClient(cctx.carrybee);
  const city = intParam(ctx.url.searchParams.get("city") ?? undefined);
  const zone = intParam(ctx.url.searchParams.get("zone") ?? undefined);
  const r = city && zone ? await api.areas(city, zone) : city ? await api.zones(city) : await api.cities();
  if (!r.ok) return error(502, "courier_failed", `Carrybee: ${r.reason}`);
  const res = json({ ok: true, items: r.data });
  res.headers.set("cache-control", "private, max-age=3600");
  return res;
};
