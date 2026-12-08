import { describe, expect, it } from "vitest";
import { ADMIN_ONLY_PERMISSIONS, MOD_PERMISSIONS, MOD_PRESETS, PERMISSIONS, type PermissionSubject, SYSADMIN_ONLY_PERMISSIONS, can, canGrant, canManageAdmin } from "./permissions.ts";

const sysadmin: PermissionSubject = { role: "sysadmin", permissions: [], active: true };
const admin: PermissionSubject = { role: "admin", permissions: [], active: true };
const orderMod: PermissionSubject = { role: "mod", permissions: [...MOD_PRESETS.order_handler.permissions], active: true };
const modManager: PermissionSubject = { role: "mod", permissions: ["mods.manage", "orders.view"], active: true };

describe("can", () => {
  it("sysadmin can do everything", () => {
    for (const p of PERMISSIONS) expect(can(sysadmin, p)).toBe(true);
  });

  it("admin can do everything except sysadmin-only", () => {
    for (const p of PERMISSIONS) {
      expect(can(admin, p)).toBe(!(SYSADMIN_ONLY_PERMISSIONS as readonly string[]).includes(p));
    }
  });

  it("mod can only do what is in their list", () => {
    expect(can(orderMod, "orders.view")).toBe(true);
    expect(can(orderMod, "payments.verify")).toBe(true);
    expect(can(orderMod, "products.edit")).toBe(false);
    expect(can(orderMod, "settings.edit")).toBe(false);
  });

  it("mod can never use sysadmin-only, even if stored in their list", () => {
    const sneaky: PermissionSubject = { role: "mod", permissions: ["admins.manage", "data.export"], active: true };
    expect(can(sneaky, "admins.manage")).toBe(false);
    expect(can(sneaky, "data.export")).toBe(false);
  });

  it("mod can never use admin-only (team, settings, reports, logs, coupons), even if stored", () => {
    const sneaky: PermissionSubject = { role: "mod", permissions: [...PERMISSIONS], active: true };
    for (const p of ADMIN_ONLY_PERMISSIONS) expect(can(sneaky, p)).toBe(false);
    for (const p of MOD_PERMISSIONS) expect(can(sneaky, p)).toBe(true);
  });

  it("payment numbers and delivery zones are sysadmin only", () => {
    for (const p of ["settings.payments", "settings.delivery", "data.delete", "data.export", "admins.manage"] as const) {
      expect(can(sysadmin, p)).toBe(true);
      expect(can(admin, p)).toBe(false);
    }
  });

  it("admin has coupons, settings, reports, logs and mods", () => {
    for (const p of ADMIN_ONLY_PERMISSIONS) expect(can(admin, p)).toBe(true);
  });

  it("admin role ignores a stored permissions list", () => {
    expect(can({ role: "admin", permissions: ["admins.manage"], active: true }, "admins.manage")).toBe(false);
  });

  it("inactive or missing user can do nothing", () => {
    expect(can({ ...sysadmin, active: false }, "orders.view")).toBe(false);
    expect(can({ ...admin, active: false }, "orders.view")).toBe(false);
    expect(can(null, "orders.view")).toBe(false);
    expect(can(undefined, "orders.view")).toBe(false);
  });

  it("unknown role can do nothing", () => {
    expect(can({ role: "owner" as never, permissions: [], active: true }, "orders.view")).toBe(false);
  });
});

describe("canGrant", () => {
  it("admin can grant normal permissions", () => {
    expect(canGrant(admin, "orders.view")).toBe(true);
    expect(canGrant(admin, "products.edit")).toBe(true);
  });

  it("nobody can grant admin-only permissions to a mod", () => {
    for (const p of ADMIN_ONLY_PERMISSIONS) {
      expect(canGrant(sysadmin, p)).toBe(false);
      expect(canGrant(admin, p)).toBe(false);
    }
  });

  it("nobody can grant sysadmin-only permissions to a mod", () => {
    for (const p of SYSADMIN_ONLY_PERMISSIONS) {
      expect(canGrant(sysadmin, p)).toBe(false);
      expect(canGrant(admin, p)).toBe(false);
    }
  });

  it("a mod without mods.manage can't grant anything", () => {
    expect(canGrant(orderMod, "orders.view")).toBe(false);
  });

  it("a mod can't grant anything, even with mods.manage stored", () => {
    expect(canGrant(modManager, "orders.view")).toBe(false);
    expect(canGrant(modManager, "mods.manage")).toBe(false);
  });

  it("inactive granter can't grant", () => {
    expect(canGrant({ ...admin, active: false }, "orders.view")).toBe(false);
  });
});

describe("MOD_PRESETS", () => {
  it("match CLAUDE.md", () => {
    expect([...MOD_PRESETS.order_handler.permissions].sort()).toEqual(
      ["customers.block", "customers.check", "messages.view", "orders.create", "orders.update", "orders.view", "orders.view_contact", "payments.verify"].sort(),
    );
    expect([...MOD_PRESETS.catalog_manager.permissions].sort()).toEqual(["products.edit", "stock.edit"]);
  });
});

describe("canManageAdmin", () => {
  const sys = { ...sysadmin, id: 1 };
  const adm = { ...admin, id: 2 };
  const modMgr = { ...modManager, id: 3 };
  const plainMod = { ...orderMod, id: 4 };

  it("nobody can change the sysadmin, not even the sysadmin", () => {
    for (const actor of [sys, adm, modMgr, plainMod]) expect(canManageAdmin(actor, { id: 1, role: "sysadmin" })).toBe(false);
  });

  it("only the sysadmin can change admins", () => {
    expect(canManageAdmin(sys, { id: 9, role: "admin" })).toBe(true);
    expect(canManageAdmin(adm, { id: 9, role: "admin" })).toBe(false);
    expect(canManageAdmin(modMgr, { id: 9, role: "admin" })).toBe(false);
  });

  it("only sysadmin and admins change mods", () => {
    expect(canManageAdmin(sys, { id: 9, role: "mod" })).toBe(true);
    expect(canManageAdmin(adm, { id: 9, role: "mod" })).toBe(true);
    expect(canManageAdmin(modMgr, { id: 9, role: "mod" })).toBe(false);
    expect(canManageAdmin(plainMod, { id: 9, role: "mod" })).toBe(false);
  });

  it("nobody manages their own account here", () => {
    expect(canManageAdmin(adm, { id: 2, role: "admin" })).toBe(false);
  });

  it("inactive or missing actor can't", () => {
    expect(canManageAdmin({ ...adm, active: false }, { id: 9, role: "mod" })).toBe(false);
    expect(canManageAdmin(null, { id: 9, role: "mod" })).toBe(false);
  });
});
