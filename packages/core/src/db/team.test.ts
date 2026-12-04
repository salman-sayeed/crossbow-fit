// Team + My account rules against a real local D1.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { teamMemberInput } from "../schema/index.ts";
import { hashPassword, verifyPassword } from "../utils/password.ts";
import { type Admin, createSession } from "./admins.ts";
import type { Database } from "./client.ts";
import {
  changeOwnPassword, createTeamMember, getTeamMember, listTeam, resetTeamMemberPassword,
  setTeamMemberActive, updateOwnName, updateTeamMember,
} from "./team.ts";
import { type TestDb, createTestDb, insertTestAdmin } from "./test-db.ts";

const SECRET = "test-secret-test-secret-test-secret-1234";
let t: TestDb;
let db: Database;
let sys: Admin;
let adm: Admin;
let mod: Admin;

const member = (o: Record<string, unknown>) => teamMemberInput.parse({ name: "Member", role: "mod", permissions: [], ...o });
const sessions = async (id: number) => (await db.prepare("SELECT count(*) AS n FROM sessions WHERE admin_id = ?").bind(id).first<{ n: number }>())!.n;

beforeAll(async () => {
  t = await createTestDb();
  db = t.db;
  await insertTestAdmin(db);
  sys = (await getTeamMember(db, 1))!;
  const a = await createTeamMember(db, sys, member({ name: "Ada", email: "ada@test.com", role: "admin" }));
  if (!a.ok) throw new Error(a.error);
  adm = (await getTeamMember(db, a.id))!;
  const m = await createTeamMember(db, adm, member({ name: "Mo", email: "mo@test.com", permissions: ["orders.view", "orders.update"] }));
  if (!m.ok) throw new Error(m.error);
  mod = (await getTeamMember(db, m.id))!;
}, 60_000);

afterAll(async () => {
  await t?.dispose();
});

describe("team", () => {
  it("new members get a temporary password and must change it", async () => {
    expect(adm.mustChangePassword).toBe(true);
    expect(mod.permissions).toEqual(["orders.view", "orders.update"]);
    const r = await createTeamMember(db, sys, member({ email: "tmp@test.com" }));
    if (!r.ok) throw new Error();
    const row = await db.prepare("SELECT password_hash FROM admins WHERE id = ?").bind(r.id).first<{ password_hash: string }>();
    expect(await verifyPassword(r.tempPassword, row!.password_hash)).toBe(true);
  });

  it("only the sysadmin adds or edits admins", async () => {
    expect(await createTeamMember(db, adm, member({ email: "x@test.com", role: "admin" }))).toEqual({ ok: false, error: "forbidden" });
    expect(await updateTeamMember(db, adm, mod.id, member({ email: "mo@test.com", role: "admin" }))).toEqual({ ok: false, error: "forbidden" });
    expect(await setTeamMemberActive(db, adm, adm.id, false)).toEqual({ ok: false, error: "forbidden" });
  });

  it("mods can't manage anyone, admins only see mods", async () => {
    expect(await createTeamMember(db, mod, member({ email: "y@test.com" }))).toEqual({ ok: false, error: "forbidden" });
    expect(await listTeam(db, mod)).toEqual([]);
    expect((await listTeam(db, adm)).every((a) => a.role === "mod")).toBe(true);
    expect((await listTeam(db, sys)).some((a) => a.role === "sysadmin")).toBe(true);
  });

  it("admin-only permissions can't be given to a mod (schema and code)", async () => {
    expect(teamMemberInput.safeParse({ name: "Z", email: "z@test.com", role: "mod", permissions: ["settings.edit"] }).success).toBe(false);
    expect(teamMemberInput.safeParse({ name: "Z", email: "z@test.com", role: "mod", permissions: ["data.export"] }).success).toBe(false);
  });

  it("nobody edits, disables or resets the sysadmin", async () => {
    for (const actor of [sys, adm, mod]) {
      expect(await updateTeamMember(db, actor, 1, member({ email: "sys@test.com", role: "admin" }))).toMatchObject({ ok: false, error: "forbidden" });
      expect(await setTeamMemberActive(db, actor, 1, false)).toMatchObject({ ok: false, error: "forbidden" });
      expect(await resetTeamMemberPassword(db, actor, 1)).toMatchObject({ ok: false, error: "forbidden" });
    }
    await expect(db.prepare("UPDATE admins SET email = 'x@test' WHERE id = 1").run()).rejects.toThrow(/sysadmin is protected/);
  });

  it("edit, email taken, disable ends sessions, reset password", async () => {
    expect(await updateTeamMember(db, adm, mod.id, member({ name: "Mo B", email: "ada@test.com" }))).toEqual({ ok: false, error: "email_taken" });
    expect(await updateTeamMember(db, adm, mod.id, member({ name: "Mo B", email: "mo@test.com", permissions: ["products.edit"] }))).toEqual({ ok: true });
    expect((await getTeamMember(db, mod.id))!.permissions).toEqual(["products.edit"]);
    await createSession(db, mod.id, SECRET);
    expect(await setTeamMemberActive(db, adm, mod.id, false)).toEqual({ ok: true });
    expect(await sessions(mod.id)).toBe(0);
    expect((await getTeamMember(db, mod.id))!.active).toBe(false);
    await setTeamMemberActive(db, adm, mod.id, true);
    await createSession(db, mod.id, SECRET);
    const r = await resetTeamMemberPassword(db, adm, mod.id);
    expect(r).toMatchObject({ ok: true, tempPassword: expect.any(String) });
    expect(await sessions(mod.id)).toBe(0);
    expect((await getTeamMember(db, mod.id))!.mustChangePassword).toBe(true);
    const log = await db.prepare("SELECT action FROM activity_logs WHERE target = ? ORDER BY id").bind(`admin:${mod.id}`).all<{ action: string }>();
    expect(log.results.map((l) => l.action)).toEqual(["admin.update", "admin.disable", "admin.enable", "admin.password_reset"]);
  });
});

describe("my account", () => {
  it("changes own password with the current one; clears must-change", async () => {
    const r = await resetTeamMemberPassword(db, sys, adm.id);
    if (!r.ok) throw new Error();
    expect(await changeOwnPassword(db, adm, "wrong", "new-password-123")).toEqual({ ok: false });
    expect(await changeOwnPassword(db, adm, r.tempPassword, "new-password-123")).toEqual({ ok: true });
    expect((await getTeamMember(db, adm.id))!.mustChangePassword).toBe(false);
  });

  it("the sysadmin can change their own name and password", async () => {
    await db.prepare("UPDATE admins SET password_hash = ? WHERE id = 1").bind(await hashPassword("old-password-1")).run();
    expect(await changeOwnPassword(db, sys, "old-password-1", "new-password-1")).toEqual({ ok: true });
    await updateOwnName(db, sys, "Root");
    expect((await getTeamMember(db, 1))!.name).toBe("Root");
  });
});
