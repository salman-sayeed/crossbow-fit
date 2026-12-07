// The four sections: the footer's "Shop by" column (the header menu comes from nav_items).
export const SHOP_LINKS = [
  { href: "/men", label: "Men" },
  { href: "/women", label: "Women" },
  { href: "/unisex", label: "Unisex" },
  { href: "/accessories", label: "Accessories" },
] as const;

export const isActive = (pathname: string, href: string) => pathname === href || pathname.startsWith(href + "/");

/** Pill after a menu label (badge_new / badge_sale). */
export const NAV_BADGE = { badge_new: "New", badge_sale: "Sale" } as const;
