import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { createTeamMember } from "@crossbow/core/db/admin";
import { json } from "@crossbow/core/http";
import { teamMemberInput } from "@crossbow/core/schema";
import { TEAM_ERRORS, requireTeamAccess } from "../../../lib/team.ts";
import { failWith, parseBody } from "../../../lib/route.ts";

/** POST /api/team  { name, email, role, permissions }  → { id, tempPassword } (shown once). admins.manage for admins, mods.manage for mods. */
export const POST: APIRoute = async (ctx) => {
  const admin = requireTeamAccess(ctx.locals.admin);
  if (admin instanceof Response) return admin;
  const body = await parseBody(ctx.request, teamMemberInput, 4096);
  if (!body.ok) return body.response;
  const r = await createTeamMember(env.DB, admin, body.data);
  return r.ok ? json({ ok: true, id: r.id, tempPassword: r.tempPassword }, 201) : failWith(TEAM_ERRORS, r.error);
};
