import type { Role } from "./constants.ts";

export const PERMISSIONS = [
  "orders.view",
  "orders.create", // Admin → New order (manual orders)
  "orders.view_contact",
  "orders.update",
  "orders.edit",
  "payments.verify",
  "payments.cod_collect",
  "products.edit",
  "stock.edit",
  "customers.block",
  "customers.check",
  "messages.view", // contact form inbox
  "mods.manage",
  "settings.edit",
  "reports.view",
  "logs.view",
  "coupons.manage",
  "collections.manage", // /collections pages and their covers
  "navigation.manage", // header menu (nav_items)
  "finance.view", // cost prices, profit, expenses (never mods)
  // sysadmin-only
  "admins.manage",
  "data.delete",
  "data.export",
  "settings.payments", // bKash/Nagad numbers, payment method toggles
  "settings.delivery", // delivery zones, charges, delivery note
  "integrations.manage", // courier API switches, breaker, test connection
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const SYSADMIN_ONLY_PERMISSIONS = [
  "admins.manage",
  "data.delete",
  "data.export",
  "settings.payments",
  "settings.delivery",
  "integrations.manage",
] as const satisfies readonly Permission[];

/** Admins (and the sysadmin) only: a mod never has these, even if stored in their list. */
export const ADMIN_ONLY_PERMISSIONS = [
  "mods.manage",
  "settings.edit",
  "reports.view",
  "logs.view",
  "coupons.manage",
  "collections.manage",
  "navigation.manage",
  "finance.view",
] as const satisfies readonly Permission[];

/** What can be ticked for a mod. */
export const MOD_PERMISSIONS = PERMISSIONS.filter(
  (p) => !(SYSADMIN_ONLY_PERMISSIONS as readonly string[]).includes(p) && !(ADMIN_ONLY_PERMISSIONS as readonly string[]).includes(p),
);

export const MOD_PRESETS = {
  order_handler: {
    label: "Order handler",
    permissions: ["orders.view", "orders.create", "orders.view_contact", "orders.update", "payments.verify", "customers.block", "customers.check", "messages.view"],
  },
  catalog_manager: {
    label: "Catalog manager",
    permissions: ["products.edit", "stock.edit"],
  },
} as const satisfies Record<string, { label: string; permissions: readonly Permission[] }>;

/** The minimum an admin record needs for permission checks. */
export interface PermissionSubject {
  role: Role;
  permissions: readonly string[];
  active: boolean;
}

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}

export function isSysadminOnly(perm: Permission): boolean {
  return (SYSADMIN_ONLY_PERMISSIONS as readonly string[]).includes(perm);
}

export function isModPermission(perm: Permission): boolean {
  return (MOD_PERMISSIONS as readonly string[]).includes(perm);
}

/** Can this user do `perm`? Server-side check; hiding buttons is only cosmetic. */
export function can(user: PermissionSubject | null | undefined, perm: Permission): boolean {
  if (!user || !user.active) return false;
  switch (user.role) {
    case "sysadmin":
      return true;
    case "admin":
      return !isSysadminOnly(perm);
    case "mod":
      return isModPermission(perm) && user.permissions.includes(perm);
    default:
      return false;
  }
}

/**
 * Can `granter` give `perm` to a mod?
 * Needs mods.manage (admins only), must hold the permission themselves, and
 * only mod permissions (MOD_PERMISSIONS) can be given.
 */
export function canGrant(granter: PermissionSubject | null | undefined, perm: Permission): boolean {
  if (!isModPermission(perm)) return false;
  return can(granter, "mods.manage") && can(granter, perm);
}

/**
 * Can `actor` change (edit, disable, change role/permissions, delete) the account `target`?
 * - Nobody can change the sysadmin (the database enforces this too).
 * - Changing an admin needs admins.manage (sysadmin only).
 * - Changing a mod needs mods.manage (admins only; mods never manage the team).
 * - Nobody changes their own role/permissions/active state here.
 */
export function canManageAdmin(
  actor: (PermissionSubject & { id: number }) | null | undefined,
  target: { id: number; role: Role },
): boolean {
  if (!actor || target.role === "sysadmin" || actor.id === target.id) return false;
  if (target.role === "admin") return can(actor, "admins.manage");
  return can(actor, "mods.manage");
}
