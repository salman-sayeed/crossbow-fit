// Team page labels (server side and browser). No db or zod.
import type { Permission } from "@crossbow/core/permissions";
import { MOD_PRESETS } from "@crossbow/core/permissions";

export const PERMISSION_GROUPS: { label: string; items: [Permission, string][] }[] = [
  {
    label: "Orders",
    items: [
      ["orders.view", "See orders"],
      ["orders.create", "Create orders by hand (New order)"],
      ["orders.view_contact", "See phone numbers and email"],
      ["orders.update", "Change order status, call notes"],
      ["orders.edit", "Edit order items"],
      ["payments.verify", "Verify bKash / Nagad payments"],
      ["payments.cod_collect", "Mark COD collected"],
    ],
  },
  { label: "Catalog", items: [["products.edit", "Edit products, categories, size charts"], ["stock.edit", "Change stock"]] },
  { label: "Customers", items: [["customers.block", "Block phone numbers"], ["customers.check", "Customer history / courier check"]] },
  { label: "Messages", items: [["messages.view", "Read and answer contact messages"]] },
];

export const ROLE_CLASS = { sysadmin: "pill-violet", admin: "pill-blue", mod: "pill-gray" } as const;

/** "Salman Sayeed" → "SS" (avatars). */
export const initials = (name: string | null | undefined) =>
  (name ?? "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

/** "Order handler", "Catalog manager + 1 more", "3 permissions", "Everything". */
export function permissionSummary(role: string, permissions: readonly string[]): string {
  if (role === "sysadmin") return "Everything";
  if (role === "admin") return "All except sysadmin-only";
  if (!permissions.length) return "No permissions";
  const set = new Set(permissions);
  for (const p of Object.values(MOD_PRESETS)) {
    if (p.permissions.every((x) => set.has(x))) {
      const extra = permissions.length - p.permissions.length;
      return extra ? `${p.label} + ${extra} more` : p.label;
    }
  }
  return `${permissions.length} permission${permissions.length === 1 ? "" : "s"}`;
}
