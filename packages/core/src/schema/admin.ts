import { z } from "zod";
import { MOD_PERMISSIONS, PERMISSIONS, type Permission } from "../permissions.ts";

export const loginInput = z.object({
  email: z.email().trim().toLowerCase().max(120),
  password: z.string().min(1).max(200),
});
export type LoginInput = z.infer<typeof loginInput>;

export const password = z.string().min(10, "At least 10 characters").max(200);

const memberFields = {
  name: z.string().trim().min(2).max(60),
  email: z.email().trim().toLowerCase().max(120),
  role: z.enum(["admin", "mod"]),
  /** Mods only (ignored for admins). Only MOD_PERMISSIONS; what the actor may grant is checked in the db function. */
  permissions: z.array(z.enum(MOD_PERMISSIONS as [Permission, ...Permission[]])).max(PERMISSIONS.length).default([]),
};
const tidy = <T extends { role: string; permissions: Permission[] }>(a: T) => ({ ...a, permissions: a.role === "mod" ? [...new Set(a.permissions)] : [] });

/**
 * Team page: add or edit a member. The sysadmin is never created or edited here
 * (only scripts/seed-sysadmin). New members get a temporary password from the server.
 */
export const teamMemberInput = z.object(memberFields).transform(tidy);
export type TeamMemberInput = z.infer<typeof teamMemberInput>;

/** My account: own name. */
export const accountNameInput = z.object({ name: memberFields.name });

/** My account: own password (current one required). */
export const passwordChangeInput = z
  .object({ current: z.string().min(1).max(200), next: password })
  .refine((v) => v.current !== v.next, { path: ["next"], message: "Choose a new password" });

/** Input for scripts/seed-sysadmin (the only way a sysadmin is created). */
export const sysadminSeedInput = z.object({
  name: z.string().trim().min(2).max(60),
  email: z.email().trim().toLowerCase().max(120),
  password,
});

/** Customers → block a phone number. Normalised + validated again in blockPhone(). */
export const blockPhoneInput = z.object({
  phone: z.string().trim().min(1).max(20),
  reason: z.string().trim().max(200).default(""),
});
export const unblockPhoneInput = z.object({ phone: z.string().trim().min(1).max(20) });
