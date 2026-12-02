import { z } from "zod";
import { PERMISSIONS } from "../permissions.ts";

export const loginInput = z.object({
  email: z.email().trim().toLowerCase().max(120),
  password: z.string().min(1).max(200),
});
export type LoginInput = z.infer<typeof loginInput>;

export const password = z.string().min(10, "At least 10 characters").max(200);

/** Creating a team member. The sysadmin is never created here (only by scripts/seed-sysadmin). */
export const adminCreateInput = z
  .object({
    name: z.string().trim().min(2).max(60),
    email: z.email().trim().toLowerCase().max(120),
    password,
    role: z.enum(["admin", "mod"]),
    permissions: z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length).default([]),
  })
  .transform((a) => ({ ...a, permissions: a.role === "mod" ? [...new Set(a.permissions)] : [] }));
export type AdminCreateInput = z.infer<typeof adminCreateInput>;

export const adminUpdateInput = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  role: z.enum(["admin", "mod"]).optional(),
  permissions: z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length).optional(),
  active: z.boolean().optional(),
});
export type AdminUpdateInput = z.infer<typeof adminUpdateInput>;

/** Input for scripts/seed-sysadmin (the only way a sysadmin is created). */
export const sysadminSeedInput = z.object({
  name: z.string().trim().min(2).max(60),
  email: z.email().trim().toLowerCase().max(120),
  password,
});
