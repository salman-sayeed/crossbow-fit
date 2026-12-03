// Shop links used by the header, mobile menu and footer.
export const SHOP_LINKS = [
  { href: "/men", label: "Men" },
  { href: "/women", label: "Women" },
  { href: "/unisex", label: "Unisex" },
  { href: "/accessories", label: "Accessories" },
] as const;

export const isActive = (pathname: string, href: string) => pathname === href || pathname.startsWith(href + "/");
