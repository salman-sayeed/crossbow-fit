// Team page (admins + mods) and My account. Every rule is checked here, not only in routes:
// - sysadmin: never created, edited, disabled or deleted here (the database refuses too).
// - admins: only the sysadmin adds/edits/disables them (admins.manage).
// - mods: sysadmin and admins (mods.manage); only permissions the actor may grant (canGrant).
// - nobody manages their own account here (My account has its own functions).
import type { Role } from "../constants.ts";
import { type Permission, can, canGrant, canManageAdmin } from "../permissions.ts";
import type { TeamMemberInput } from "../schema/admin.ts";
import { hashPassword, verifyPassword } from "../utils/password.ts";
import { logStatement } from "./activityLogs.ts";
import { ADMIN_COLUMNS, type Admin, type AdminRow, toAdmin } from "./admins.ts";
import { type Database, isConstraintError, nowIso } from "./client.ts";

export type TeamError = "forbidden" | "not_found" | "email_taken";
export type TeamResult<T = object> = ({ ok: true } & T) | { ok: false; error: TeamError };

/** Who `actor` sees on the Team page: sysadmin sees everyone, admins see mods. Small table. */
export async function listTeam(db: Database, actor: Admin): Promise<Admin[]> {
  const { results } = await db.prepare(`SELECT ${ADMIN_COLUMNS} FROM admins a ORDER BY a.active DESC, a.name COLLATE NOCASE`).all<AdminRow>();
  const all = results.map(toAdmin);
  if (can(actor, "admins.manage")) return all;
  if (can(actor, "mods.manage")) return all.filter((a) => a.role === "mod");
  return [];
}

export async function getTeamMember(db: Database, id: number): Promise<Admin | null> {
  const row = await db.prepare(`SELECT ${ADMIN_COLUMNS} FROM admins a WHERE a.id = ?`).bind(id).first<AdminRow>();
  return row ? toAdmin(row) : null;
}

/** Can actor give this role + permissions? (Role admin = admins.manage; mods = canGrant for each.) */
function mayAssign(actor: Admin, role: Role, permissions: readonly Permission[]): boolean {
  if (role === "admin") return can(actor, "admins.manage");
  if (role === "mod") return can(actor, "mods.manage") && permissions.every((p) => canGrant(actor, p));
  return false;
}

/** 12 characters without look-alikes (0/O, 1/l/I). Shown once to whoever created it. */
export function temporaryPassword(): string {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => abc[b % abc.length]).join("");
}

const publicView = (m: { name: string; email: string; role: Role; permissions: readonly string[]; active?: boolean }) => ({
  name: m.name, email: m.email, role: m.role, permissions: [...m.permissions], ...(m.active === undefined ? {} : { active: m.active }),
});

/** Add a member with a temporary password (must change it at first login). */
export async function createTeamMember(
  db: Database,
  actor: Admin,
  input: TeamMemberInput,
): Promise<TeamResult<{ id: number; tempPassword: string }>> {
  if (!mayAssign(actor, input.role, input.permissions)) return { ok: false, error: "forbidden" };
  const tempPassword = temporaryPassword();
  const at = nowIso();
  try {
    const [ins] = await db.batch([
      db
        .prepare(
          `INSERT INTO admins (name, email, password_hash, role, permissions, active, must_change_password, created_at)
           VALUES (?, ?, ?, ?, ?, 1, 1, ?) RETURNING id`,
        )
        .bind(input.name, input.email, await hashPassword(tempPassword), input.role, JSON.stringify(input.permissions), at),
      logStatement(db, actor, { action: "admin.create", target: `admin:${input.email}`, after: publicView(input) }, at),
    ]);
    const id = (ins?.results[0] as { id: number } | undefined)?.id;
    return { ok: true, id: id!, tempPassword };
  } catch (err) {
    if (isConstraintError(err, "UNIQUE")) return { ok: false, error: "email_taken" };
    throw err;
  }
}

/** Edit name, email, role, permissions. */
export async function updateTeamMember(db: Database, actor: Admin, id: number, input: TeamMemberInput): Promise<TeamResult> {
  const before = await getTeamMember(db, id);
  if (!before) return { ok: false, error: "not_found" };
  if (!canManageAdmin(actor, before) || !mayAssign(actor, input.role, input.permissions)) return { ok: false, error: "forbidden" };
  const at = nowIso();
  try {
    await db.batch([
      db
        .prepare("UPDATE admins SET name = ?, email = ?, role = ?, permissions = ? WHERE id = ? AND role != 'sysadmin'")
        .bind(input.name, input.email, input.role, JSON.stringify(input.permissions), id),
      logStatement(db, actor, { action: "admin.update", target: `admin:${id}`, before: publicView(before), after: publicView(input) }, at),
    ]);
  } catch (err) {
    if (isConstraintError(err, "UNIQUE")) return { ok: false, error: "email_taken" };
    throw err;
  }
  return { ok: true };
}

/** Disable (also logs them out everywhere) or enable a member. */
export async function setTeamMemberActive(db: Database, actor: Admin, id: number, active: boolean): Promise<TeamResult> {
  const before = await getTeamMember(db, id);
  if (!before) return { ok: false, error: "not_found" };
  if (!canManageAdmin(actor, before)) return { ok: false, error: "forbidden" };
  const at = nowIso();
  await db.batch([
    db.prepare("UPDATE admins SET active = ? WHERE id = ? AND role != 'sysadmin'").bind(active ? 1 : 0, id),
    ...(active ? [] : [db.prepare("DELETE FROM sessions WHERE admin_id = ?").bind(id)]),
    logStatement(db, actor, { action: active ? "admin.enable" : "admin.disable", target: `admin:${id}`, before: { active: before.active }, after: { active } }, at),
  ]);
  return { ok: true };
}

/** New temporary password (shown once), must change at next login, logged out everywhere. */
export async function resetTeamMemberPassword(db: Database, actor: Admin, id: number): Promise<TeamResult<{ tempPassword: string }>> {
  const before = await getTeamMember(db, id);
  if (!before) return { ok: false, error: "not_found" };
  if (!canManageAdmin(actor, before)) return { ok: false, error: "forbidden" };
  const tempPassword = temporaryPassword();
  const at = nowIso();
  await db.batch([
    db.prepare("UPDATE admins SET password_hash = ?, must_change_password = 1 WHERE id = ? AND role != 'sysadmin'").bind(await hashPassword(tempPassword), id),
    db.prepare("DELETE FROM sessions WHERE admin_id = ?").bind(id),
    logStatement(db, actor, { action: "admin.password_reset", target: `admin:${id}` }, at),
  ]);
  return { ok: true, tempPassword };
}

// ---- My account (the logged-in admin, any role) ----

export async function updateOwnName(db: Database, me: Admin, name: string): Promise<void> {
  const at = nowIso();
  await db.batch([
    db.prepare("UPDATE admins SET name = ? WHERE id = ?").bind(name, me.id),
    logStatement(db, me, { action: "account.name", target: `admin:${me.id}`, before: { name: me.name }, after: { name } }, at),
  ]);
}

/**
 * Change own password (current one required). Clears must_change_password and
 * ends every session of this admin; the route starts a fresh one for this browser.
 */
export async function changeOwnPassword(db: Database, me: Admin, current: string, next: string): Promise<{ ok: boolean }> {
  const row = await db.prepare("SELECT password_hash FROM admins WHERE id = ?").bind(me.id).first<{ password_hash: string }>();
  if (!row || !(await verifyPassword(current, row.password_hash))) return { ok: false };
  const at = nowIso();
  await db.batch([
    // must_change_password is always 0 for the sysadmin (it can't be set on that row), so it is left alone there.
    db.prepare("UPDATE admins SET password_hash = ?, must_change_password = CASE WHEN role = 'sysadmin' THEN must_change_password ELSE 0 END WHERE id = ?").bind(await hashPassword(next), me.id),
    db.prepare("DELETE FROM sessions WHERE admin_id = ?").bind(me.id),
    logStatement(db, me, { action: "account.password", target: `admin:${me.id}` }, at),
  ]);
  return { ok: true };
}
