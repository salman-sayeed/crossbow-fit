import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { updateOwnName } from "@crossbow/core/db/admin";
import { error, json } from "@crossbow/core/http";
import { accountNameInput } from "@crossbow/core/schema";
import { parseBody } from "../../../lib/route.ts";

/** POST /api/account/name  { name }  Any logged-in admin, own account only. */
export const POST: APIRoute = async (ctx) => {
  const me = ctx.locals.admin;
  if (!me) return error(401, "unauthorized", "Please log in.");
  const body = await parseBody(ctx.request, accountNameInput, 512);
  if (!body.ok) return body.response;
  await updateOwnName(env.DB, me, body.data.name);
  return json({ ok: true });
};
