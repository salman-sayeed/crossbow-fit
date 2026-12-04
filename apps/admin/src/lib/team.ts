// Shared by the team API routes.
import type { Permission } from "@crossbow/core/permissions";
import { can } from "@crossbow/core/permissions";
import type { Admin } from "@crossbow/core/db/admin";
import { error } from "@crossbow/core/http";

export const TEAM_ERRORS = {
  forbidden: [403, "You can't make this change."],
  not_found: [404, "Team member not found."],
  email_taken: [409, "Another team member already uses that email."],
} as const;

/** The team routes need one of these; the db function checks the exact rule. */
export function requireTeamAccess(admin: Admin | null | undefined): Admin | Response {
  if (!admin) return error(401, "unauthorized", "Please log in.");
  const perms: Permission[] = ["mods.manage", "admins.manage"];
  return perms.some((p) => can(admin, p)) ? admin : error(403, "forbidden", "You don't have permission to do this.");
}
