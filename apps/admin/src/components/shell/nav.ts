// Sidebar items, grouped by job (daily work first). Cosmetic only: hides links the admin can't use.
// Every page and API checks permissions on the server.
import type { Permission } from "@crossbow/core/permissions";

export type NavItem = { href: string; label: string; icon: string; anyOf: Permission[]; soon?: boolean };
export type NavGroup = { label: string | null; items: NavItem[] };

export const NAV: NavGroup[] = [
  { label: null, items: [{ href: "/", label: "Dashboard", icon: "home", anyOf: [] }] },
  {
    label: "Sales",
    items: [
      { href: "/orders", label: "Orders", icon: "orders", anyOf: ["orders.view"] },
      { href: "/customers", label: "Customers", icon: "idcard", anyOf: ["customers.block", "customers.check"] },
      { href: "/messages", label: "Messages", icon: "inbox", anyOf: ["messages.view"] },
    ],
  },
  {
    label: "Catalog",
    items: [
      { href: "/products", label: "Products", icon: "tag", anyOf: ["products.edit", "stock.edit"] },
      { href: "/categories", label: "Categories", icon: "grid", anyOf: ["products.edit", "settings.edit"] },
      { href: "/size-charts", label: "Size charts", icon: "ruler", anyOf: ["products.edit"] },
    ],
  },
  {
    label: "Storefront",
    items: [
      { href: "/hero", label: "Homepage", icon: "image", anyOf: ["settings.edit"] },
      { href: "/collections", label: "Collections", icon: "layers", anyOf: ["collections.manage"] },
      { href: "/navigation", label: "Navigation", icon: "menu", anyOf: ["navigation.manage"] },
      { href: "/coupons", label: "Coupons", icon: "ticket", anyOf: ["coupons.manage"] },
    ],
  },
  {
    label: "Insights",
    items: [
      { href: "/reports", label: "Reports", icon: "chart", anyOf: ["reports.view"] },
      { href: "/expenses", label: "Expenses", icon: "wallet", anyOf: ["finance.view"] },
      { href: "/logs", label: "Activity log", icon: "list", anyOf: ["logs.view"] },
      { href: "/export", label: "Export", icon: "download", anyOf: ["data.export"] },
    ],
  },
  {
    label: "System",
    items: [
      { href: "/integrations", label: "Integrations", icon: "plug", anyOf: ["integrations.manage"] },
      { href: "/team", label: "Team", icon: "users", anyOf: ["mods.manage", "admins.manage"] },
      { href: "/settings", label: "Settings", icon: "cog", anyOf: ["settings.edit"] },
      { href: "/notifications", label: "Notifications", icon: "bell", anyOf: [] },
      { href: "/account", label: "My account", icon: "user", anyOf: [] },
    ],
  },
];

export const isActive = (path: string, href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`));
