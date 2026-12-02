import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { addCallNote } from "@crossbow/core/db/admin";
import { error, fieldErrors, json, readJson } from "@crossbow/core/http";
import { callNoteInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../../lib/auth.ts";

/** POST /api/orders/CBF-7K2Q/notes  { text }  (orders.update) */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "orders.update");
  if (admin instanceof Response) return admin;

  const body = await readJson(ctx.request, 4_096);
  if (!body.ok) return body.response;
  const parsed = callNoteInput.safeParse(body.data);
  if (!parsed.success) return error(400, "invalid_input", "Invalid note", { fields: fieldErrors(parsed.error) });

  const result = await addCallNote(env.DB, ctx.params.orderNo ?? "", parsed.data.text, admin);
  if (!result.ok) return error(404, "not_found", "Order not found.");
  return json({ ok: true }, 201);
};
