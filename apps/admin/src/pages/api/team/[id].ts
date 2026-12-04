import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { resetTeamMemberPassword, setTeamMemberActive, updateTeamMember } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { teamMemberInput } from "@crossbow/core/schema";
import { z } from "zod";
import { TEAM_ERRORS, requireTeamAccess } from "../../../lib/team.ts";
import { failWith, intParam, parseBody } from "../../../lib/route.ts";

/** PUT /api/team/5  { name, email, role, permissions } */
export const PUT: APIRoute = async (ctx) => {
  const admin = requireTeamAccess(ctx.locals.admin);
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  if (!id) return failWith(TEAM_ERRORS, "not_found");
  const body = await parseBody(ctx.request, teamMemberInput, 4096);
  if (!body.ok) return body.response;
  const r = await updateTeamMember(env.DB, admin, id, body.data);
  return r.ok ? json({ ok: true }) : failWith(TEAM_ERRORS, r.error);
};

const action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("set_active"), active: z.boolean() }),
  z.object({ action: z.literal("reset_password") }),
]);

/** POST /api/team/5  { action: "set_active", active } | { action: "reset_password" } → { tempPassword } */
export const POST: APIRoute = async (ctx) => {
  const admin = requireTeamAccess(ctx.locals.admin);
  if (admin instanceof Response) return admin;
  const id = intParam(ctx.params.id);
  if (!id) return failWith(TEAM_ERRORS, "not_found");
  const body = await parseBody(ctx.request, action, 512);
  if (!body.ok) return body.response;
  if (body.data.action === "set_active") {
    const r = await setTeamMemberActive(env.DB, admin, id, body.data.active);
    return r.ok ? json({ ok: true }) : failWith(TEAM_ERRORS, r.error);
  }
  const r = await resetTeamMemberPassword(env.DB, admin, id);
  return r.ok ? json({ ok: true, tempPassword: r.tempPassword }) : failWith(TEAM_ERRORS, r.error);
};
