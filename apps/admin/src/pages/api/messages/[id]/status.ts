import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { setContactMessageStatus } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { contactMessageStatusInput } from "@crossbow/core/schema";
import { requirePermission } from "../../../../lib/auth.ts";
import { failWith, intParam, parseBody } from "../../../../lib/route.ts";

const ERRORS = {
  not_found: [404, "That message is gone (deleted by the cleanup?)."],
  unchanged: [409, "Someone already changed this message. Reload the page."],
} as const;

/** POST /api/messages/:id/status  { status: "done" | "new" }  (messages.view). Logged message.done / message.reopen. */
export const POST: APIRoute = async (ctx) => {
  const admin = requirePermission(ctx, "messages.view");
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  if (!id) return failWith(ERRORS, "not_found");
  const body = await parseBody(ctx.request, contactMessageStatusInput, 256);
  if (!body.ok) return body.response;
  const r = await setContactMessageStatus(env.DB, admin, id, body.data.status);
  return r.ok ? json({ ok: true }) : failWith(ERRORS, r.error);
};
